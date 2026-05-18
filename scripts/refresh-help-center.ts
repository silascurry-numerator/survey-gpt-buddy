import "dotenv/config";
import * as cheerio from "cheerio";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import TurndownService from "turndown";

const COLLECTION_URL =
  process.env.COLLECTION_URL ?? "https://help.numerator.com/en/collections/3625626-verified-voices-survey";
const BASE_URL = "https://help.numerator.com";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const articlesDir = path.join(rootDir, "data", "articles");
const indexPath = path.join(rootDir, "data", "articles-index.json");
const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
const execFileAsync = promisify(execFile);
const browserHeaders = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
};

type UnknownRecord = Record<string, unknown>;

type ArticleSummary = {
  id: string;
  title: string;
  url: string;
  summary: string;
  authorName: string;
  lastUpdated: string;
  lastUpdatedDate: string;
  collectionName: string;
  subcollectionName: string;
};

type CrawledArticle = ArticleSummary & {
  markdown: string;
  text: string;
  crawledAt: string;
};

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

function normalizeUrl(url: string): string {
  if (!url) return "";
  return new URL(url, BASE_URL).toString();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

async function fetchHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: browserHeaders
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      console.warn(`Fetch returned ${response.status} for ${url}. Retrying with curl fallback.`);
      const { stdout } = await execFileAsync(
        "curl",
        [
          "-L",
          "-A",
          browserHeaders["user-agent"],
          "-H",
          `accept: ${browserHeaders.accept}`,
          "-H",
          `accept-language: ${browserHeaders["accept-language"]}`,
          url
        ],
        { maxBuffer: 25 * 1024 * 1024 }
      );
      if (stdout.trim()) return stdout;
    }
    throw new Error(`Fetch failed for ${url}: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

function parseNextData(html: string, url: string): UnknownRecord | null {
  const $ = cheerio.load(html);
  const raw = $("script#__NEXT_DATA__").text();

  if (!raw) {
    console.warn(`Missing script#__NEXT_DATA__ for ${url}. Falling back to page text where possible.`);
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch (error) {
    console.warn(`Could not parse __NEXT_DATA__ for ${url}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

function pagePropsFrom(nextData: UnknownRecord | null): UnknownRecord | undefined {
  const props = isRecord(nextData?.props) ? nextData.props : undefined;
  return isRecord(props?.pageProps) ? props.pageProps : undefined;
}

function collectionFrom(nextData: UnknownRecord | null): UnknownRecord {
  const pageProps = pagePropsFrom(nextData);
  const page = getString(nextData ?? undefined, ["page"]);

  if (page === "/not-authorized") {
    throw new Error(
      "The Insights Help Center returned a not-authorized page for this collection. Sign in access appears required before collection metadata can be crawled."
    );
  }

  const collection = isRecord(pageProps?.collection) ? pageProps.collection : undefined;

  if (!collection) {
    throw new Error("Collection metadata was not found at props.pageProps.collection.");
  }

  return collection;
}

function articleFromPageProps(nextData: UnknownRecord | null): UnknownRecord | undefined {
  const pageProps = pagePropsFrom(nextData);
  if (isRecord(pageProps?.article)) return pageProps.article;
  if (isRecord(pageProps?.articleContent)) return pageProps.articleContent;
  return undefined;
}

function recordToSummary(
  record: UnknownRecord,
  collectionName: string,
  subcollectionName = ""
): ArticleSummary | null {
  const url = normalizeUrl(getString(record, ["url", "href", "articleUrl", "article_url"]));
  const title = getString(record, ["title", "name"]);
  const id = getString(record, ["id", "articleId", "article_id"]) || slugify(url || title);

  if (!url || !title) {
    return null;
  }

  const author = isRecord(record.author) ? record.author : undefined;

  return {
    id,
    title,
    url,
    summary: getString(record, ["summary", "description", "subtitle"]),
    authorName:
      getString(record, ["authorName", "author_name"]) ||
      getString(author, ["name", "fullName", "full_name"]),
    lastUpdated: getString(record, ["lastUpdated", "last_updated", "updatedAt", "updated_at"]),
    lastUpdatedDate: getString(record, [
      "lastUpdatedDate",
      "last_updated_date",
      "updatedAtDate",
      "updated_at_date"
    ]),
    collectionName,
    subcollectionName
  };
}

function gatherArticleSummaries(collection: UnknownRecord): ArticleSummary[] {
  const collectionName = getString(collection, ["name", "title"]) || "Verified Voices Survey";
  const summaries: ArticleSummary[] = [];

  for (const item of getArray(collection, ["articleSummaries", "article_summaries", "articles"])) {
    if (isRecord(item)) {
      const summary = recordToSummary(item, collectionName);
      if (summary) summaries.push(summary);
    }
  }

  for (const subcollection of getArray(collection, ["subcollections", "sections"])) {
    if (!isRecord(subcollection)) continue;
    const subcollectionName = getString(subcollection, ["name", "title"]);
    for (const item of getArray(subcollection, ["articleSummaries", "article_summaries", "articles"])) {
      if (isRecord(item)) {
        const summary = recordToSummary(item, collectionName, subcollectionName);
        if (summary) summaries.push(summary);
      }
    }
  }

  const uniqueByUrl = new Map<string, ArticleSummary>();
  for (const summary of summaries) {
    uniqueByUrl.set(summary.url, summary);
  }

  return [...uniqueByUrl.values()];
}

function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

function htmlFragmentToMarkdown(value: string): string {
  if (!value.trim()) return "";
  return turndown.turndown(value).replace(/\n{3,}/g, "\n\n").trim();
}

function htmlFragmentToText(value: string): string {
  if (!value.trim()) return "";
  const $ = cheerio.load(value);
  return $.root().text().replace(/\s+/g, " ").trim();
}

function normalizeMarkdown(value: string): string {
  return value
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findHtmlBody(value: unknown, depth = 0): string {
  if (depth > 8) return "";
  if (typeof value === "string") {
    return looksLikeHtml(value) && value.length > 80 ? value : "";
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findHtmlBody(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (!isRecord(value)) return "";

  const priorityKeys = [
    "body",
    "bodyHtml",
    "body_html",
    "content",
    "contentHtml",
    "content_html",
    "html",
    "description"
  ];
  for (const key of priorityKeys) {
    const found = findHtmlBody(value[key], depth + 1);
    if (found) return found;
  }
  for (const nestedValue of Object.values(value)) {
    const found = findHtmlBody(nestedValue, depth + 1);
    if (found) return found;
  }

  return "";
}

function markdownToText(markdown: string): string {
  if (!markdown.trim()) return "";
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_>#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function inlineBlockText(value: unknown): string {
  if (typeof value === "string") return htmlFragmentToMarkdown(value);
  if (typeof value === "number") return String(value);
  return "";
}

function blockToMarkdown(block: unknown, depth = 0): string {
  if (depth > 8) return "";
  if (typeof block === "string") return htmlFragmentToMarkdown(block);
  if (Array.isArray(block)) {
    return normalizeMarkdown(block.map((item) => blockToMarkdown(item, depth + 1)).filter(Boolean).join("\n\n"));
  }
  if (!isRecord(block)) return "";

  const type = getString(block, ["type"]).toLowerCase();
  const text = inlineBlockText(block.text);
  const linkUrl = getString(block, ["linkUrl", "url", "href"]);

  switch (type) {
    case "heading":
      return text ? `## ${text.replace(/^#+\s*/, "")}` : "";
    case "subheading":
      return text ? `### ${text.replace(/^#+\s*/, "")}` : "";
    case "paragraph":
      return text;
    case "button":
      return text && linkUrl ? `[${text}](${linkUrl})` : text;
    case "image": {
      const alt = getString(block, ["alt", "caption", "title"]) || "Article image";
      return linkUrl ? `![${alt}](${linkUrl})` : "";
    }
    case "video":
    case "attachment":
    case "file": {
      const label = text || getString(block, ["name", "title"]) || "Attachment";
      return linkUrl ? `[${label}](${linkUrl})` : label;
    }
    case "callout": {
      const content = blockToMarkdown(block.content, depth + 1);
      return content
        ? content
            .split("\n")
            .map((line) => (line.trim() ? `> ${line}` : ">"))
            .join("\n")
        : "";
    }
    case "orderedlist":
    case "orderednestedlist": {
      const items = getArray(block, ["items"]);
      if (items.length > 0) {
        return items
          .map((item, index) => `${index + 1}. ${blockToMarkdown(item, depth + 1).replace(/\n/g, "\n   ")}`)
          .join("\n");
      }
      return text;
    }
    case "unorderedlist":
    case "unorderednestedlist": {
      const items = getArray(block, ["items"]);
      if (items.length > 0) {
        return items
          .map((item) => {
            const itemMarkdown = blockToMarkdown(item, depth + 1);
            return itemMarkdown ? `- ${itemMarkdown.replace(/\n/g, "\n  ")}` : "";
          })
          .filter(Boolean)
          .join("\n");
      }
      return text;
    }
    case "table": {
      const tableHtml = findHtmlBody(block);
      if (tableHtml) return htmlFragmentToMarkdown(tableHtml);
      return blockToMarkdown(Object.values(block), depth + 1);
    }
    default: {
      const priority = [text, blockToMarkdown(block.content, depth + 1), blockToMarkdown(block.items, depth + 1)];
      const found = priority.find((value) => value.trim());
      if (found) return found;
      return "";
    }
  }
}

function blocksToMarkdown(blocks: unknown): string {
  return normalizeMarkdown(blockToMarkdown(blocks));
}

function htmlToText(html: string): string {
  return htmlFragmentToText(html);
}

function fallbackArticleText(html: string): { markdown: string; text: string } {
  const $ = cheerio.load(html);
  const mainHtml = $("main").html() || $("article").html() || $("body").html() || "";
  const text = $("main").text() || $("article").text() || $("body").text() || "";

  return {
    markdown: mainHtml ? turndown.turndown(mainHtml) : "",
    text: text.replace(/\s+/g, " ").trim()
  };
}

async function crawlArticle(summary: ArticleSummary): Promise<CrawledArticle> {
  const html = await fetchHtml(summary.url);
  const nextData = parseNextData(html, summary.url);
  const article = articleFromPageProps(nextData);
  const bodyHtml = findHtmlBody(article);
  const articleMeta = isRecord(article) ? article : undefined;
  const markdownFromJson = getString(articleMeta, ["markdown"]);
  const markdownFromBlocks = blocksToMarkdown(articleMeta?.blocks);
  const markdown = normalizeMarkdown(
    markdownFromJson || markdownFromBlocks || (bodyHtml ? htmlFragmentToMarkdown(bodyHtml) : "")
  );
  const text = markdown
    ? markdownToText(markdown)
    : bodyHtml
      ? htmlToText(bodyHtml)
      : "";
  const fallback = !markdown && !bodyHtml ? fallbackArticleText(html) : { markdown: "", text: "" };

  if (!markdown && !bodyHtml && !markdownFromJson) {
    console.warn(`Article body content was not obvious for ${summary.url}. Saved metadata with fallback page text.`);
  }

  return {
    ...summary,
    title: getString(articleMeta, ["title", "name"]) || summary.title,
    summary: getString(articleMeta, ["summary", "description", "subtitle"]) || summary.summary,
    authorName:
      getString(articleMeta, ["authorName", "author_name"]) ||
      getString(isRecord(articleMeta?.author) ? articleMeta.author : undefined, ["name", "fullName", "full_name"]) ||
      summary.authorName,
    lastUpdated:
      getString(articleMeta, ["lastUpdated", "last_updated", "updatedAt", "updated_at"]) ||
      summary.lastUpdated,
    lastUpdatedDate:
      getString(articleMeta, ["lastUpdatedDate", "last_updated_date", "updatedAtDate", "updated_at_date"]) ||
      summary.lastUpdatedDate,
    markdown: markdown || fallback.markdown,
    text: text || fallback.text,
    crawledAt: new Date().toISOString()
  };
}

async function main() {
  await fs.mkdir(articlesDir, { recursive: true });

  console.log(`Fetching collection: ${COLLECTION_URL}`);
  const collectionHtml = await fetchHtml(COLLECTION_URL);
  const nextData = parseNextData(collectionHtml, COLLECTION_URL);
  const collection = collectionFrom(nextData);
  const summaries = gatherArticleSummaries(collection);
  const collectionName = getString(collection, ["name", "title"]) || "Verified Voices Survey";

  console.log(`Found ${summaries.length} unique article summaries in ${collectionName}.`);

  const crawledArticles: CrawledArticle[] = [];
  let failed = 0;

  for (const [index, summary] of summaries.entries()) {
    try {
      console.log(`[${index + 1}/${summaries.length}] ${summary.title}`);
      const article = await crawlArticle(summary);
      crawledArticles.push(article);
      const fileName = `${slugify(article.id || article.title)}.json`;
      await fs.writeFile(path.join(articlesDir, fileName), `${JSON.stringify(article, null, 2)}\n`);
    } catch (error) {
      failed += 1;
      console.warn(
        `Failed to crawl ${summary.url}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  const crawledAt = new Date().toISOString();
  await fs.writeFile(
    indexPath,
    `${JSON.stringify(
      {
        collectionUrl: COLLECTION_URL,
        collectionName,
        crawledAt,
        sourceAccess: "fetch",
        count: crawledArticles.length,
        articles: crawledArticles
      },
      null,
      2
    )}\n`
  );

  console.log(`Saved ${crawledArticles.length} articles to ${path.relative(rootDir, articlesDir)}.`);
  console.log(`Saved index to ${path.relative(rootDir, indexPath)}.`);
  console.log(`Final counts: ${crawledArticles.length} succeeded, ${failed} failed.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
