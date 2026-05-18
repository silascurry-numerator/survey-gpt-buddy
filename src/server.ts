import "dotenv/config";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const { ZipArchive } = (await import("archiver")) as unknown as {
  ZipArchive: new (options: { zlib: { level: number } }) => NodeJS.ReadWriteStream & {
    append(source: string, data: { name: string }): unknown;
    directory(sourceDir: string, destDir: string): unknown;
    file(sourcePath: string, data: { name: string }): unknown;
    finalize(): Promise<void>;
    on(event: "error", listener: (error: Error) => void): unknown;
  };
};
const rootDir = path.resolve(__dirname, "..");
const dataIndexPath = path.join(rootDir, "data", "articles-index.json");
const articlesDir = path.join(rootDir, "data", "articles");
const exportsDir = path.join(rootDir, "data", "exports");
const exportsManifestPath = path.join(exportsDir, "manifest.json");
const distDir = path.join(rootDir, "dist");
const defaultCollectionUrl = "https://help.numerator.com/en/collections/3625626-verified-voices-survey";
const expectedProtectedArticleCount = Number(process.env.EXPECTED_PROTECTED_ARTICLE_COUNT ?? 34);
const accessCheckTtlMs = Number(process.env.ACCESS_CHECK_TTL_MINUTES ?? 30) * 60 * 1000;
const crawlTestHeaders = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
};
let refreshInProgress = false;
let verifiedAccessUntil = 0;
let lastAccessCheck:
  | {
      ok: boolean;
      checkedAt: string;
      expiresAt: string;
      articleCount: number;
      message: string;
    }
  | null = null;

type UnknownRecord = Record<string, unknown>;

type Article = {
  id: string;
  title: string;
  url: string;
  summary: string;
  authorName: string;
  lastUpdated: string;
  lastUpdatedDate: string;
  collectionName: string;
  subcollectionName: string;
  markdown: string;
  text: string;
  crawledAt: string;
};

type ArticlesIndex = {
  collectionUrl: string;
  collectionName: string;
  crawledAt: string;
  count: number;
  sourceAccess?: string;
  articles: Article[];
};

type ArticleMetadata = Omit<Article, "markdown" | "text">;

type ExportEntry = {
  id: string;
  label: string;
  collectionName: string;
  collectionUrl: string;
  sourceAccess: string;
  articleCount: number;
  createdAt: string;
  downloadUrl: string;
};

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.use(express.json());

function hasArticleBody(article: Article): boolean {
  const markdown = article.markdown?.trim() ?? "";
  const text = article.text?.trim() ?? "";
  const summary = article.summary?.trim() ?? "";
  const body = markdown || text;

  if (!body) return false;
  if (markdown.length >= 120) return true;
  return text.length >= Math.max(120, summary.length + 40);
}

function contentStats(index: ArticlesIndex) {
  const contentReadyCount = index.articles.filter(hasArticleBody).length;
  return {
    contentReadyCount,
    missingContentCount: Math.max(0, index.articles.length - contentReadyCount)
  };
}

function isUsableLocalIndex(index: ArticlesIndex): boolean {
  if (index.count <= 0 || !Array.isArray(index.articles) || index.articles.length === 0) return false;
  return contentStats(index).contentReadyCount > 0;
}

function hasActiveVerifiedAccess(): boolean {
  return Date.now() < verifiedAccessUntil;
}

function verifiedAccessExpiresAt(): string {
  return verifiedAccessUntil > 0 ? new Date(verifiedAccessUntil).toISOString() : "";
}

function setVerifiedAccess(result: { ok: boolean; articleCount: number; message: string }) {
  const now = Date.now();
  verifiedAccessUntil = result.ok ? now + accessCheckTtlMs : 0;
  lastAccessCheck = {
    ok: result.ok,
    checkedAt: new Date(now).toISOString(),
    expiresAt: verifiedAccessExpiresAt(),
    articleCount: result.articleCount,
    message: result.message
  };
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(record: UnknownRecord | undefined, keys: string[]): string {
  if (!record) return "";
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function getArray(record: UnknownRecord | undefined, keys: string[]): unknown[] {
  if (!record) return [];
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

async function readArticlesIndex(): Promise<ArticlesIndex> {
  try {
    const raw = await fs.readFile(dataIndexPath, "utf8");
    return JSON.parse(raw) as ArticlesIndex;
  } catch (error) {
    const message =
      error instanceof Error && "code" in error && error.code === "ENOENT"
      ? "Article index is missing. Run npm run refresh in Shell to crawl the help center first. If the help center requires sign-in, export from an authenticated browser session; API fetches do not inherit browser login state."
        : "Article index could not be read. Run npm run refresh to regenerate it.";
    throw Object.assign(new Error(message), { statusCode: 503 });
  }
}

async function testCollectionAccess(collectionUrl: string) {
  const helpCenterCookie = process.env.HELP_CENTER_COOKIE ?? process.env.INTERCOM_COOKIE ?? "";
  const response = await fetch(collectionUrl, {
    headers: {
      ...crawlTestHeaders,
      ...(helpCenterCookie ? { cookie: helpCenterCookie } : {})
    }
  });
  const html = await response.text();
  const $ = cheerio.load(html);
  const rawNextData = $("script#__NEXT_DATA__").text();

  if (!rawNextData) {
    return {
      ok: false,
      authorized: false,
      canCrawl: false,
      status: response.status,
      hasNextData: false,
      hasCollection: false,
      articleCount: 0,
      message:
        "The access check could not find script#__NEXT_DATA__. This usually means the Help Center returned a sign-in, permissions, or unexpected page."
    };
  }

  let nextData: UnknownRecord;
  try {
    const parsed = JSON.parse(rawNextData);
    if (!isRecord(parsed)) throw new Error("Next data was not an object.");
    nextData = parsed;
  } catch (error) {
    return {
      ok: false,
      authorized: false,
      canCrawl: false,
      status: response.status,
      hasNextData: true,
      hasCollection: false,
      articleCount: 0,
      message: `The access check found __NEXT_DATA__, but could not parse it: ${
        error instanceof Error ? error.message : String(error)
      }`
    };
  }

  const props = isRecord(nextData.props) ? nextData.props : undefined;
  const pageProps = isRecord(props?.pageProps) ? props.pageProps : undefined;
  const page = getString(nextData, ["page"]);
  const collection = isRecord(pageProps?.collection) ? pageProps.collection : undefined;

  if (page === "/not-authorized" || !collection) {
    return {
      ok: false,
      authorized: false,
      canCrawl: false,
      status: response.status,
      hasNextData: true,
      hasCollection: false,
      articleCount: 0,
      page,
      message:
        "The access check reached the Help Center, but collection metadata was not available. Sign in to Numerator Insights in this same browser window, then use the authenticated browser/session export flow."
    };
  }

  let articleCount = getArray(collection, ["articleSummaries", "article_summaries", "articles"]).length;
  for (const subcollection of getArray(collection, ["subcollections", "sections"])) {
    if (isRecord(subcollection)) {
      articleCount += getArray(subcollection, ["articleSummaries", "article_summaries", "articles"]).length;
    }
  }

  const collectionName = getString(collection, ["name", "title"]) || "Insights Help Center collection";

  const hasProtectedScope = articleCount >= expectedProtectedArticleCount;

  return {
    ok: hasProtectedScope,
    authorized: hasProtectedScope,
    canCrawl: hasProtectedScope,
    status: response.status,
    hasNextData: true,
    hasCollection: true,
    articleCount,
    collectionName,
    message:
      hasProtectedScope
        ? `Access check passed. Found ${articleCount} article summaries in ${collectionName}.`
        : `The access check found ${articleCount} article summaries, but expected at least ${expectedProtectedArticleCount}. This can happen when the Help Center returns limited public content instead of the protected collection.`
  };
}

async function requireLocalKnowledge(_req: express.Request, _res: express.Response, next: express.NextFunction) {
  try {
    if (!hasActiveVerifiedAccess()) {
      throw Object.assign(
        new Error(
          "Access check is required before loading local knowledge. Retry after signing in to Numerator Insights."
        ),
        { statusCode: 401 }
      );
    }

    const index = await readArticlesIndex();
    if (!isUsableLocalIndex(index)) {
      const stats = contentStats(index);
      throw Object.assign(
        new Error(
          stats.contentReadyCount === 0
            ? "Knowledge Crawler found article metadata, but no full article bodies. Sign in to Numerator Insights in this same browser window, then refresh from an authenticated Help Center session."
            : "Knowledge Crawler is blocked until a local authenticated Help Center export exists. Sign in to Numerator Insights in this same browser window, then run npm run refresh locally."
        ),
        { statusCode: 403 }
      );
    }
    next();
  } catch (error) {
    next(error);
  }
}

function toMetadata(article: Article): ArticleMetadata {
  const { markdown: _markdown, text: _text, ...metadata } = article;
  return metadata;
}

function normalizeSearchText(value: string): string {
  return value.toLowerCase();
}

function makeSnippet(article: Article, query: string): string {
  const text = article.text || article.summary || article.markdown || "";
  if (!text.trim()) {
    return article.summary || "No article body text was available in the exported help center content.";
  }

  const haystack = normalizeSearchText(text);
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean);
  const firstMatch = terms
    .map((term) => haystack.indexOf(term))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];
  const center = firstMatch ?? 0;
  const start = Math.max(0, center - 90);
  const end = Math.min(text.length, center + 220);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < text.length ? "..." : "";

  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

function scoreArticle(article: Article, query: string): number {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean);

  if (terms.length === 0) {
    return 0;
  }

  const title = normalizeSearchText(article.title);
  const summary = normalizeSearchText(article.summary);
  const body = normalizeSearchText(`${article.markdown} ${article.text}`);

  return terms.reduce((score, term) => {
    let nextScore = score;
    if (title.includes(term)) nextScore += 10;
    if (summary.includes(term)) nextScore += 5;
    if (body.includes(term)) nextScore += 1;
    return nextScore;
  }, 0);
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function csvEscape(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function makeKnowledgeMarkdown(index: ArticlesIndex): string {
  const sections = index.articles.map((article) => {
    const body = article.markdown || article.text || article.summary || "No article body text was exported.";
    return [
      `# ${article.title}`,
      "",
      `Source URL: ${article.url}`,
      article.summary ? `Summary: ${article.summary}` : "",
      article.lastUpdatedDate ? `Last updated: ${article.lastUpdatedDate}` : "",
      article.subcollectionName ? `Subcollection: ${article.subcollectionName}` : "",
      "",
      body
    ]
      .filter(Boolean)
      .join("\n");
  });

  return [
    `# ${index.collectionName} Knowledge Export`,
    "",
    `Collection URL: ${index.collectionUrl}`,
    `Article count: ${index.count}`,
    `Crawled at: ${index.crawledAt}`,
    "",
    ...sections
  ].join("\n\n---\n\n");
}

function makeSourcesCsv(index: ArticlesIndex): string {
  const rows = [
    ["title", "url", "summary", "lastUpdatedDate", "collectionName", "subcollectionName"].map(csvEscape).join(",")
  ];

  for (const article of index.articles) {
    rows.push(
      [
        article.title,
        article.url,
        article.summary,
        article.lastUpdatedDate,
        article.collectionName,
        article.subcollectionName
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  return `${rows.join("\n")}\n`;
}

async function readExportsManifest(): Promise<ExportEntry[]> {
  try {
    const raw = await fs.readFile(exportsManifestPath, "utf8");
    return JSON.parse(raw) as ExportEntry[];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function writeExportsManifest(entries: ExportEntry[]) {
  await fs.mkdir(exportsDir, { recursive: true });
  await fs.writeFile(exportsManifestPath, `${JSON.stringify(entries, null, 2)}\n`);
}

async function writeKnowledgeArtifacts(targetDir: string, index: ArticlesIndex) {
  await fs.writeFile(path.join(targetDir, "articles-index.json"), `${JSON.stringify(index, null, 2)}\n`);
  await fs.writeFile(path.join(targetDir, "knowledge-base.md"), makeKnowledgeMarkdown(index));
  await fs.writeFile(path.join(targetDir, "article-sources.csv"), makeSourcesCsv(index));
}

function indexFingerprint(index: ArticlesIndex): string {
  const stableArticles = [...index.articles]
    .sort((a, b) => a.url.localeCompare(b.url))
    .map((article) => ({
      id: article.id,
      title: article.title,
      url: article.url,
      summary: article.summary,
      lastUpdatedDate: article.lastUpdatedDate,
      markdown: article.markdown,
      text: article.text
    }));

  return createHash("sha256")
    .update(JSON.stringify({ collectionUrl: index.collectionUrl, articles: stableArticles }))
    .digest("hex");
}

async function createExportSnapshot(index: ArticlesIndex, label?: string): Promise<ExportEntry> {
  const createdAt = new Date().toISOString();
  const exportLabel = label?.trim() || `${index.collectionName} export`;
  const id = `${createdAt.replace(/[:.]/g, "-")}-${slugify(exportLabel || index.collectionName)}`;
  const targetDir = path.join(exportsDir, id);
  const targetArticlesDir = path.join(targetDir, "articles");
  await fs.mkdir(targetArticlesDir, { recursive: true });

  for (const article of index.articles) {
    await fs.writeFile(
      path.join(targetArticlesDir, `${slugify(article.id || article.title)}.json`),
      `${JSON.stringify(article, null, 2)}\n`
    );
  }
  await writeKnowledgeArtifacts(targetDir, index);

  const entry: ExportEntry = {
    id,
    label: exportLabel,
    collectionName: index.collectionName,
    collectionUrl: index.collectionUrl,
    sourceAccess: index.sourceAccess ?? "local-json",
    articleCount: index.count,
    createdAt,
    downloadUrl: `/api/exports/${id}.zip`
  };
  const entries = [entry, ...(await readExportsManifest()).filter((item) => item.id !== id)];
  await writeExportsManifest(entries);
  return entry;
}

async function runRefreshCommand(collectionUrl?: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "refresh"], {
      cwd: rootDir,
      env: {
        ...process.env,
        ...(collectionUrl?.trim() ? { COLLECTION_URL: collectionUrl.trim() } : {})
      },
      shell: false
    });
    let output = "";

    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("close", (code) => {
      resolve({ code, output: output.trim().slice(-6000) });
    });
  });
}

async function streamZip(res: express.Response, fileName: string, configure: (archive: InstanceType<typeof ZipArchive>) => void) {
  res.attachment(fileName);
  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on("error", (error) => {
    throw error;
  });
  archive.pipe(res);
  configure(archive);
  await archive.finalize();
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/access-status", async (_req, res) => {
  try {
    const index = await readArticlesIndex();
    const stats = contentStats(index);
    const hasVerifiedAccess = hasActiveVerifiedAccess();
    const hasUsableIndex = isUsableLocalIndex(index);
    const canUseApp = hasVerifiedAccess && hasUsableIndex;
    res.json({
      ok: canUseApp,
      canUseApp,
      hasVerifiedAccess,
      accessExpiresAt: verifiedAccessExpiresAt(),
      lastAccessCheck,
      hasLocalIndex: hasUsableIndex,
      collectionName: index.collectionName,
      articleCount: index.count,
      ...stats,
      sourceAccess: index.sourceAccess ?? "local-json",
      message:
        !hasVerifiedAccess
          ? "Retry the access check after signing in to Numerator Insights. Access expires after 30 minutes."
          : !hasUsableIndex
          ? stats.contentReadyCount === 0
            ? "A local article index exists, but it only has metadata or summaries. Refresh from an authenticated Help Center session to export full article bodies."
            : "A local article index exists, but it does not contain usable articles. Sign in to Numerator Insights and run npm run refresh again."
          : index.sourceAccess === "authenticated-browser"
            ? `Authenticated browser export is loaded locally with ${stats.contentReadyCount} article bodies.`
            : `Local article index is available with ${stats.contentReadyCount} article bodies.`
    });
  } catch {
    res.json({
      ok: false,
      canUseApp: false,
      hasVerifiedAccess: false,
      accessExpiresAt: "",
      lastAccessCheck,
      hasLocalIndex: false,
      articleCount: 0,
      contentReadyCount: 0,
      missingContentCount: 0,
      message:
        "No local article index found. Sign in to Numerator Insights / Insights Help Center in this same browser window, then run npm run refresh or export from the authenticated browser session."
    });
  }
});

app.get("/api/access-check", async (req, res) => {
  const collectionUrl =
    typeof req.query.collectionUrl === "string" && req.query.collectionUrl.trim()
      ? req.query.collectionUrl.trim()
      : defaultCollectionUrl;

  try {
    const result = await testCollectionAccess(collectionUrl);
    setVerifiedAccess({ ok: result.ok, articleCount: result.articleCount, message: result.message });
    res.status(result.ok ? 200 : 403).json({
      ...result,
      collectionUrl,
      accessExpiresAt: verifiedAccessExpiresAt(),
      expectedProtectedArticleCount,
      testedAt: new Date().toISOString()
    });
  } catch (error) {
    setVerifiedAccess({ ok: false, articleCount: 0, message: "Access check failed before collection metadata could be checked." });
    res.status(502).json({
      ok: false,
      authorized: false,
      canCrawl: false,
      collectionUrl,
      accessExpiresAt: "",
      expectedProtectedArticleCount,
      testedAt: new Date().toISOString(),
      articleCount: 0,
      message: `Access check failed before collection metadata could be checked: ${
        error instanceof Error ? error.message : String(error)
      }`
    });
  }
});

app.post("/api/logout", (_req, res) => {
  verifiedAccessUntil = 0;
  lastAccessCheck = null;
  res.json({ ok: true });
});

app.use("/api", requireLocalKnowledge);

app.get("/api/articles", async (_req, res, next) => {
  try {
    const index = await readArticlesIndex();
    res.json({
      collectionUrl: index.collectionUrl,
      collectionName: index.collectionName,
      crawledAt: index.crawledAt,
      count: index.count,
      sourceAccess: index.sourceAccess ?? "local-json",
      articles: index.articles.map(toMetadata)
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/export.zip", async (_req, res, next) => {
  try {
    const index = await readArticlesIndex();
    const fileName = `knowledge-crawler-export-${new Date().toISOString().slice(0, 10)}.zip`;
    await streamZip(res, fileName, (archive) => {
      archive.file(dataIndexPath, { name: "articles-index.json" });
      archive.directory(articlesDir, "articles");
      archive.append(makeKnowledgeMarkdown(index), { name: "knowledge-base.md" });
      archive.append(makeSourcesCsv(index), { name: "article-sources.csv" });
    });
  } catch (error) {
    next(
      Object.assign(
        new Error("No saved article export is available yet. Refresh or export articles before downloading ZIP."),
        { statusCode: 503 }
      )
    );
  }
});

app.get("/api/exports", async (_req, res, next) => {
  try {
    const entries = await readExportsManifest();
    res.json({ count: entries.length, exports: entries });
  } catch (error) {
    next(error);
  }
});

app.post("/api/exports", async (req, res, next) => {
  try {
    const index = await readArticlesIndex();
    const label =
      typeof req.body?.label === "string" && req.body.label.trim()
        ? req.body.label.trim()
        : `${index.collectionName} export`;
    const entry = await createExportSnapshot(index, label);
    res.status(201).json(entry);
  } catch (error) {
    next(error);
  }
});

app.get("/api/exports/:id.zip", async (req, res, next) => {
  try {
    const entries = await readExportsManifest();
    const entry = entries.find((item) => item.id === req.params.id);
    if (!entry) {
      throw Object.assign(new Error("Export snapshot was not found."), { statusCode: 404 });
    }

    const snapshotDir = path.join(exportsDir, entry.id);
    await streamZip(res, `${entry.id}.zip`, (archive) => {
      archive.directory(snapshotDir, "");
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/search", async (req, res, next) => {
  try {
    const query = String(req.query.q ?? "").trim();
    if (!query) {
      res.json({ query, count: 0, results: [] });
      return;
    }

    const index = await readArticlesIndex();
    const results = index.articles
      .map((article) => ({ article, score: scoreArticle(article, query) }))
      .filter((result) => result.score > 0)
      .sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title))
      .slice(0, 12)
      .map(({ article }) => ({
        title: article.title,
        url: article.url,
        summary: article.summary,
        snippet: makeSnippet(article, query),
        lastUpdatedDate: article.lastUpdatedDate
      }));

    res.json({ query, count: results.length, results });
  } catch (error) {
    next(error);
  }
});

app.post("/api/index-again", async (req, res, next) => {
  if (refreshInProgress) {
    res.status(409).json({ message: "An indexing run is already in progress." });
    return;
  }

  refreshInProgress = true;

  try {
    const startedAt = new Date().toISOString();
    let previousIndex: ArticlesIndex | null = null;
    try {
      previousIndex = await readArticlesIndex();
    } catch {
      previousIndex = null;
    }

    const result = await runRefreshCommand(
      typeof req.body?.collectionUrl === "string" ? req.body.collectionUrl : undefined
    );
    const ok = result.code === 0;

    let currentIndex: ArticlesIndex | null = null;
    try {
      currentIndex = await readArticlesIndex();
    } catch {
      currentIndex = null;
    }

    const changed =
      Boolean(ok && currentIndex) &&
      (!previousIndex || indexFingerprint(previousIndex) !== indexFingerprint(currentIndex as ArticlesIndex));
    let snapshot: ExportEntry | null = null;

    if (changed && currentIndex) {
      snapshot = await createExportSnapshot(
        currentIndex,
        `${currentIndex.collectionName} - ${new Date().toISOString().slice(0, 10)}`
      );
    }

    const hasExistingIndex = Boolean(currentIndex || previousIndex);
    res.status(ok || hasExistingIndex ? 200 : 500).json({
      ok,
      changed,
      snapshot,
      articleCount: currentIndex?.count ?? previousIndex?.count ?? 0,
      downloadUrl: snapshot?.downloadUrl ?? "/api/export.zip",
      startedAt,
      finishedAt: new Date().toISOString(),
      message: ok
        ? changed
          ? "Changes detected. A new export snapshot was saved."
          : "No changes detected. Download the existing knowledge package."
        : hasExistingIndex
          ? "Indexing could not access the protected Help Center from the server. Existing knowledge package is unchanged and ready to download."
          : "Indexing did not complete. No saved article index is available yet.",
      detail: result.output
    });
  } catch (error) {
    next(error);
  } finally {
    refreshInProgress = false;
  }
});

app.post("/api/refresh", async (req, res, next) => {
  if (refreshInProgress) {
    res.status(409).json({ message: "A refresh is already running." });
    return;
  }

  refreshInProgress = true;

  try {
    const startedAt = new Date().toISOString();
    const result = await runRefreshCommand(
      typeof req.body?.collectionUrl === "string" ? req.body.collectionUrl : undefined
    );

    let articleCount = 0;
    try {
      articleCount = (await readArticlesIndex()).count;
    } catch {
      articleCount = 0;
    }

    const ok = result.code === 0;
    const preservedExistingExport = !ok && articleCount > 0;
    res.status(ok || preservedExistingExport ? 200 : 500).json({
      ok,
      preservedExistingExport,
      startedAt,
      finishedAt: new Date().toISOString(),
      articleCount,
      message: ok
        ? "Refresh completed and saved the local article index."
        : preservedExistingExport
          ? "Server refresh could not access the protected help center. Existing authenticated export is still loaded."
          : "Refresh did not complete. No saved article index is available yet.",
      detail: result.output
    });
  } catch (error) {
    next(error);
  } finally {
    refreshInProgress = false;
  }
});

try {
  await fs.access(distDir);
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
} catch {
  // Vite serves the React client in development.
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const statusCode =
    typeof error === "object" && error !== null && "statusCode" in error
      ? Number(error.statusCode)
      : 500;
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  res.status(Number.isFinite(statusCode) ? statusCode : 500).json({ error: message });
});

app.listen(port, () => {
  console.log(`Knowledge Crawler API listening on http://localhost:${port}`);
});
