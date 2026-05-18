import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Archive,
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FileJson,
  Globe2,
  HelpCircle,
  Layers3,
  Library,
  Link,
  Loader2,
  RotateCw,
  PackageCheck,
  Search,
  SlidersHorizontal,
  Sparkles
} from "lucide-react";

type ArticleMetadata = {
  id: string;
  title: string;
  url: string;
  summary: string;
  authorName: string;
  lastUpdated: string;
  lastUpdatedDate: string;
  collectionName: string;
  subcollectionName: string;
  crawledAt: string;
};

type ArticlesResponse = {
  collectionUrl: string;
  collectionName: string;
  crawledAt: string;
  count: number;
  sourceAccess?: string;
  articles: ArticleMetadata[];
};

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

type SearchResult = {
  title: string;
  url: string;
  summary: string;
  snippet: string;
  lastUpdatedDate: string;
};

type SearchResponse = {
  query: string;
  count: number;
  results: SearchResult[];
};

type IndexAgainResponse = {
  ok?: boolean;
  changed?: boolean;
  message?: string;
  articleCount?: number;
  downloadUrl?: string;
};

type AccessStatus = {
  ok: boolean;
  canUseApp?: boolean;
  hasVerifiedAccess?: boolean;
  accessExpiresAt?: string;
  hasLocalIndex: boolean;
  collectionName?: string;
  articleCount: number;
  contentReadyCount?: number;
  missingContentCount?: number;
  sourceAccess?: string;
  message: string;
};

type AccessCheckResponse = {
  ok: boolean;
  authorized: boolean;
  canCrawl: boolean;
  collectionUrl: string;
  testedAt: string;
  status?: number;
  hasNextData?: boolean;
  hasCollection?: boolean;
  articleCount: number;
  collectionName?: string;
  accessExpiresAt?: string;
  expectedProtectedArticleCount?: number;
  message: string;
};

const defaultVerifiedVoicesUrl =
  "https://help.numerator.com/en/collections/3625626-verified-voices-survey";

const scopeOptions = [
  {
    label: "Verified Voices (Survey)",
    description: "Default working scope for In-Platform Research Solutions",
    url: defaultVerifiedVoicesUrl,
    count: "34 articles"
  },
  {
    label: "Insights Help Center home",
    description: "Top-level category index; useful for discovering other collections",
    url: "https://help.numerator.com/en/",
    count: "All categories"
  },
  {
    label: "Custom collection URL",
    description: "Paste any Insights Help Center collection URL when scope changes",
    url: "",
    count: "Manual"
  }
];

const validationQueries = [
  "how to launch",
  "question logic",
  "survey report"
];

function formatDate(value: string): string {
  if (!value) return "Not available";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(date);
}

function App() {
  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null);
  const [articlesInfo, setArticlesInfo] = useState<ArticlesResponse | null>(null);
  const [exports, setExports] = useState<ExportEntry[]>([]);
  const [scopeUrl, setScopeUrl] = useState(defaultVerifiedVoicesUrl);
  const [selectedScope, setSelectedScope] = useState(defaultVerifiedVoicesUrl);
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [isLoadingAccessStatus, setIsLoadingAccessStatus] = useState(true);
  const [isLoadingArticles, setIsLoadingArticles] = useState(true);
  const [isLoadingExports, setIsLoadingExports] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [accessCheck, setAccessCheck] = useState<AccessCheckResponse | null>(null);
  const [isTestingAccess, setIsTestingAccess] = useState(false);

  function lockApp(message: string) {
    setAccessStatus({
      ok: false,
      canUseApp: false,
      hasVerifiedAccess: false,
      hasLocalIndex: Boolean(articlesInfo),
      articleCount: articlesInfo?.count ?? 0,
      message
    });
    setArticlesInfo(null);
    setExports([]);
    setResults([]);
    setHasSearched(false);
  }

  async function loadAccessStatus(): Promise<AccessStatus> {
    setIsLoadingAccessStatus(true);
    try {
      const response = await fetch("/api/access-status");
      const payload = (await response.json()) as AccessStatus;
      setAccessStatus(payload);
      return payload;
    } catch {
      const fallback = {
        ok: false,
        canUseApp: false,
        hasLocalIndex: false,
        articleCount: 0,
        message: "Unable to reach the local crawler API. Confirm the Express server is running."
      };
      setAccessStatus(fallback);
      return fallback;
    } finally {
      setIsLoadingAccessStatus(false);
    }
  }

  async function loadArticles() {
    setIsLoadingArticles(true);
    try {
      const response = await fetch("/api/articles");
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to load articles.");
      setArticlesInfo(payload);
      setScopeUrl(payload.collectionUrl || defaultVerifiedVoicesUrl);
      setSelectedScope(payload.collectionUrl || defaultVerifiedVoicesUrl);
      setError("");
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Unable to load articles.";
      if (message.toLowerCase().includes("access check")) lockApp(message);
      else setError(message);
    } finally {
      setIsLoadingArticles(false);
    }
  }

  async function loadExports() {
    setIsLoadingExports(true);
    try {
      const response = await fetch("/api/exports");
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to load export library.");
      setExports(payload.exports || []);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Unable to load export library.";
      if (message.toLowerCase().includes("access check")) lockApp(message);
      else setError(message);
    } finally {
      setIsLoadingExports(false);
    }
  }

  async function runAccessCheck(targetUrl = scopeUrl): Promise<AccessCheckResponse | null> {
    setIsTestingAccess(true);
    setActionMessage("");
    setAccessCheck(null);

    try {
      const response = await fetch(`/api/access-check?collectionUrl=${encodeURIComponent(targetUrl.trim() || defaultVerifiedVoicesUrl)}`);
      const payload = (await response.json()) as AccessCheckResponse;
      setAccessCheck(payload);
      if (payload.ok) {
        setActionMessage(payload.message);
        setAccessStatus({
          ok: true,
          canUseApp: true,
          hasVerifiedAccess: true,
          accessExpiresAt: payload.accessExpiresAt,
          hasLocalIndex: true,
          articleCount: payload.articleCount,
          collectionName: payload.collectionName,
          message: payload.message
        });
      } else {
        lockApp(payload.message);
      }
      return payload;
    } catch (checkError) {
      const fallback = {
        ok: false,
        authorized: false,
        canCrawl: false,
        collectionUrl: targetUrl,
        testedAt: new Date().toISOString(),
        articleCount: 0,
        message: checkError instanceof Error ? checkError.message : "Access check failed."
      };
      setAccessCheck(fallback);
      lockApp(fallback.message);
      return fallback;
    } finally {
      setIsTestingAccess(false);
    }
  }

  async function unlockWithAccessCheck() {
    const result = await runAccessCheck(defaultVerifiedVoicesUrl);
    if (result?.ok) {
      await Promise.all([loadArticles(), loadExports()]);
    }
  }

  useEffect(() => {
    async function bootstrap() {
      const status = await loadAccessStatus();
      const canUseApp = Boolean(status.canUseApp && status.hasVerifiedAccess);

      if (!canUseApp) {
        setIsLoadingArticles(false);
        setIsLoadingExports(false);
        return;
      }

      await Promise.all([loadArticles(), loadExports()]);
    }

    void bootstrap();
  }, []);

  useEffect(() => {
    if (!articlesInfo) return;
    setAccessStatus({
      ok: true,
      canUseApp: true,
      hasVerifiedAccess: accessStatus?.hasVerifiedAccess ?? true,
      accessExpiresAt: accessStatus?.accessExpiresAt,
      hasLocalIndex: true,
      collectionName: articlesInfo.collectionName,
      articleCount: articlesInfo.count,
      sourceAccess: articlesInfo.sourceAccess ?? "local-json",
      message:
        articlesInfo.sourceAccess === "authenticated-browser"
          ? "Authenticated browser export is loaded locally."
          : "Local article index is available."
    });
  }, [articlesInfo]);

  useEffect(() => {
    if (!accessStatus?.canUseApp) return;

    const interval = window.setInterval(() => {
      void runAccessCheck(scopeUrl);
    }, 30 * 60 * 1000);

    return () => window.clearInterval(interval);
  }, [accessStatus?.canUseApp, scopeUrl]);

  const lastCrawlDate = useMemo(() => formatDate(articlesInfo?.crawledAt ?? ""), [articlesInfo]);
  function handleScopeChange(nextUrl: string) {
    setSelectedScope(nextUrl);
    if (nextUrl) setScopeUrl(nextUrl);
  }

  async function runSearch(nextQuery = query) {
    const cleanQuery = nextQuery.trim();
    if (!cleanQuery) return;
    setQuery(cleanQuery);
    setLastQuery(cleanQuery);
    setHasSearched(true);
    setIsSearching(true);
    setError("");
    setActionMessage("");

    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(cleanQuery)}`);
      const payload = (await response.json()) as SearchResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Search failed.");
      setResults(payload.results);
    } catch (searchError) {
      setResults([]);
      setError(searchError instanceof Error ? searchError.message : "Search failed.");
    } finally {
      setIsSearching(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runSearch();
  }

  async function handleIndexAgain() {
    setIsIndexing(true);
    setActionMessage("");
    setError("");

    try {
      const response = await fetch("/api/index-again", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ collectionUrl: scopeUrl.trim() })
      });
      const payload = (await response.json()) as IndexAgainResponse & { error?: string };
      if (!response.ok) throw new Error(payload.message || payload.error || "Indexing failed.");
      setActionMessage(payload.message || "Indexing completed.");
      const status = await loadAccessStatus();
      if (!status.canUseApp) {
        lockApp(status.message);
        return;
      }
      await loadArticles();
      await loadExports();
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Indexing failed.");
    } finally {
      setIsIndexing(false);
    }
  }

  async function handleDownload(path: string, fileName: string) {
    setIsDownloading(true);
    setActionMessage("");
    setError("");

    try {
      const response = await fetch(path);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({ error: "Download failed." }));
        throw new Error(payload.error || "Download failed.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Download failed.");
    } finally {
      setIsDownloading(false);
    }
  }

  const canUseApp = Boolean(accessStatus?.canUseApp && accessStatus?.hasVerifiedAccess);
  const blockedMessage =
    accessCheck?.message ||
    accessStatus?.message ||
    "Retry the access check after signing in to Numerator Insights. Protected access expires after 30 minutes.";

  if (isLoadingAccessStatus) {
    return (
      <main className="app-shell blocked-shell">
        <section className="blocked-card">
          <img
            className="numerator-logo"
            src="https://downloads.intercomcdn.com/i/o/u4afd916/748014/2f70a637ade43ce0faa074216378/43278c1af1a9fd38efc2fa13e645479b.png"
            alt="Numerator"
          />
          <Loader2 className="spin" size={26} />
          <h1>Checking local access</h1>
          <p>Knowledge Crawler is checking for a usable local Insights Help Center export before loading the app.</p>
        </section>
      </main>
    );
  }

  if (!canUseApp) {
    return (
      <main className="app-shell blocked-shell">
        <section className="blocked-card">
          <img
            className="numerator-logo"
            src="https://downloads.intercomcdn.com/i/o/u4afd916/748014/2f70a637ade43ce0faa074216378/43278c1af1a9fd38efc2fa13e645479b.png"
            alt="Numerator"
          />
          <div className="blocked-heading">
            <AlertTriangle size={22} />
            <span>Access required</span>
          </div>
          <h1>Knowledge Crawler is locked</h1>
          <p>
            The dashboard and API data routes stay blocked until a usable local Insights Help Center export exists.
            Sign in to Numerator Insights in this same browser window, then refresh the local knowledge files.
          </p>
          <p className="precaution-copy">
            As a precaution, Knowledge Crawler checks that the protected Verified Voices collection is visible before
            showing saved article content or enabling downloads.
          </p>
          <div className="blocked-steps">
            <article>
              <strong>1. Sign in</strong>
              <span>Visit insights.numerator.com and complete Numerator login in this same browser window.</span>
            </article>
            <article>
              <strong>2. Confirm Help Center access</strong>
              <span>Open the Verified Voices collection and make sure article content loads instead of a permissions page.</span>
            </article>
            <article>
              <strong>3. Refresh local data</strong>
              <span>Run npm run refresh locally, then reload this page. No credentials are committed or stored by the app.</span>
            </article>
          </div>
          <div className="error-state compact">
            <AlertTriangle size={18} />
            {blockedMessage}
          </div>
          {accessCheck ? (
            <div className={accessCheck.ok ? "success-state compact" : "error-state compact"}>
              {accessCheck.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
              {accessCheck.message}
            </div>
          ) : null}
          <div className="blocked-actions">
            <a className="primary-action" href="https://insights.numerator.com/" target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              Open Numerator Insights
            </a>
            <button
              type="button"
              className="secondary-action"
              onClick={unlockWithAccessCheck}
              disabled={isTestingAccess}
            >
              {isTestingAccess ? <Loader2 className="spin" size={18} /> : <RotateCw size={18} />}
              {isTestingAccess ? "Checking" : "Retry access check"}
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="hero">
        <div className="hero-content">
          <div>
            <div className="brand-row">
              <img
                className="numerator-logo"
                src="https://downloads.intercomcdn.com/i/o/u4afd916/748014/2f70a637ade43ce0faa074216378/43278c1af1a9fd38efc2fa13e645479b.png"
                alt="Numerator"
              />
              <p className="eyebrow">Knowledge indexer</p>
            </div>
            <h1>Knowledge Crawler</h1>
            <p className="subtitle">
              Crawl scoped Insights Help Center content, store versioned knowledge exports, and package source-linked
              files for Custom GPT knowledge.
            </p>
          </div>
        </div>
      </section>

      <section className="dashboard">
        <section className="current-index-row" aria-label="Current index">
          <div className="current-index-main">
            <p className="section-kicker">
              <PackageCheck size={15} />
              Current index
            </p>
            <h2>{isLoadingArticles ? "Loading active knowledge base..." : articlesInfo?.collectionName ?? "No index loaded"}</h2>
            <span>{articlesInfo ? "Ready to save, validate, or export for Custom GPT knowledge." : "Choose a scope and refresh to create a local index."}</span>
          </div>
          <div className="current-index-stats">
            <div>
              <strong>{articlesInfo?.count ?? 0}</strong>
              <span>articles</span>
            </div>
            <div>
              <strong>{lastCrawlDate}</strong>
              <span>last indexed</span>
            </div>
          </div>
          <div className="current-index-actions">
            <button type="button" className="secondary-action" onClick={handleIndexAgain} disabled={isIndexing}>
              {isIndexing ? <Loader2 className="spin" size={18} /> : <RotateCw size={18} />}
              {isIndexing ? "Indexing" : "Index again"}
            </button>
            <button
              type="button"
              className="primary-action"
              onClick={() => handleDownload("/api/export.zip", "knowledge-crawler-current.zip")}
              disabled={isDownloading}
            >
              {isDownloading ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
              Download ZIP
            </button>
          </div>
        </section>

        <details className="permission-card">
          <summary>
            <HelpCircle size={18} />
            Having trouble accessing protected Help Center pages?
          </summary>
          <div className="permission-body" aria-label="Permissions help">
            <div>
              <p className="section-kicker">
                <HelpCircle size={15} />
                Permissions help
              </p>
              <h2>Sign in to Numerator Insights in this same browser window</h2>
              <p>
                Some Help Center collections, including Verified Voices Survey, are protected by Numerator
                authentication. The crawler can only see those pages when this in-app browser profile has an active
                Numerator Insights session.
              </p>
            </div>
            <a className="primary-action" href="https://insights.numerator.com/" target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              Open Numerator Insights
            </a>
            <div className="tips-grid">
              <article>
                <strong>1. Log in first</strong>
                <span>Visit insights.numerator.com and complete sign-in before refreshing protected help content.</span>
              </article>
              <article>
                <strong>2. Use the same window</strong>
                <span>The help center checks browser session cookies. Shell fetches and separate browsers do not inherit them.</span>
              </article>
              <article>
                <strong>3. Reopen the collection</strong>
                <span>After login, open the Verified Voices collection and confirm it shows 34 articles, not a sign-in message.</span>
              </article>
            </div>
          </div>
        </details>

        <section className="workflow-grid">
          <article className="workflow-card">
            <span className="step-number">1</span>
            <SlidersHorizontal size={20} />
            <strong>Set crawl scope</strong>
            <p>Default to Verified Voices Survey, or paste another Insights Help Center collection URL when needed.</p>
          </article>
          <article className="workflow-card">
            <span className="step-number">2</span>
            <RotateCw size={20} />
            <strong>Index again</strong>
            <p>Re-crawl the selected scope and compare it against the current index.</p>
          </article>
          <article className="workflow-card">
            <span className="step-number">3</span>
            <Archive size={20} />
            <strong>Save only changes</strong>
            <p>Create a new library snapshot only when the indexed content changes.</p>
          </article>
          <article className="workflow-card">
            <span className="step-number">4</span>
            <Download size={20} />
            <strong>Export ZIP</strong>
            <p>Download the current or saved knowledge package for Custom GPT setup.</p>
          </article>
        </section>

        <section className="control-grid">
          <article className="control-card scope-card">
            <div className="card-heading">
              <div>
                <p className="section-kicker">
                  <Globe2 size={15} />
                  Scope control
                </p>
                <h2>Crawl target</h2>
              </div>
            </div>
            <div className="scope-options">
              {scopeOptions.map((scope) => (
                <button
                  className={selectedScope === scope.url ? "scope-option selected" : "scope-option"}
                  key={scope.label}
                  type="button"
                  onClick={() => handleScopeChange(scope.url)}
                >
                  <strong>{scope.label}</strong>
                  <span>{scope.description}</span>
                  <em>{scope.count}</em>
                </button>
              ))}
            </div>
            <label className="url-field" htmlFor="scope-url">
              <span>
                <Link size={16} />
                Collection URL
              </span>
              <input
                id="scope-url"
                value={scopeUrl}
                onChange={(event) => {
                  setScopeUrl(event.target.value);
                  setSelectedScope("");
                }}
              />
            </label>
          </article>

          <article className="control-card actions-card">
            <div className="card-heading">
              <div>
                <p className="section-kicker">
                  <Archive size={15} />
                  Knowledge package
                </p>
                <h2>Index actions</h2>
              </div>
            </div>
            <div className="source-status inline" aria-label="Knowledge package contents">
              <div className="source-copy">
                <strong>
                  <FileArchive size={20} />
                  GPT-ready export files
                </strong>
                <span>
                  Exports include article JSON, a combined Markdown knowledge file, and a CSV of source article links.
                </span>
              </div>
            </div>
            <div className="source-actions stacked">
              <button type="button" className="secondary-action" onClick={handleIndexAgain} disabled={isIndexing}>
                {isIndexing ? <Loader2 className="spin" size={18} /> : <RotateCw size={18} />}
                {isIndexing ? "Indexing selected scope" : "Index again"}
              </button>
              <button
                type="button"
                className="primary-action"
                onClick={() => handleDownload("/api/export.zip", "knowledge-crawler-current.zip")}
                disabled={isDownloading}
              >
                {isDownloading ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
                Download existing ZIP
              </button>
            </div>
          </article>
        </section>

        {actionMessage ? (
          <div className="success-state">
            <CheckCircle2 size={18} />
            {actionMessage}
          </div>
        ) : null}
        {accessCheck && !accessCheck.ok ? (
          <div className="error-state">
            <AlertTriangle size={18} />
            {accessCheck.message}
          </div>
        ) : null}
        {error ? (
          <div className="error-state">
            <AlertTriangle size={18} />
            {error}
          </div>
        ) : null}

        <section className="library-section">
          <div className="results-heading">
            <div>
              <p className="section-kicker">
                <Library size={15} />
                Export library
              </p>
              <h2>Saved knowledge snapshots</h2>
            </div>
            <span>{isLoadingExports ? "Loading..." : `${exports.length} exports`}</span>
          </div>
          {exports.length === 0 ? (
            <div className="empty-state">
              Save the current index to create a reusable ZIP snapshot for Custom GPT knowledge uploads.
            </div>
          ) : (
            <div className="export-list">
              {exports.map((entry) => (
                <article className="export-card" key={entry.id}>
                  <div>
                    <strong>{entry.label}</strong>
                    <span>{entry.collectionName}</span>
                    <small>
                      {entry.articleCount} articles • {formatDate(entry.createdAt)}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => handleDownload(entry.downloadUrl, `${entry.id}.zip`)}
                    disabled={isDownloading}
                  >
                    {isDownloading ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
                    ZIP
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="search-validation">
          <div className="results-heading">
            <div>
              <p className="section-kicker">
                <Search size={15} />
                Validate current knowledge
              </p>
              <h2>{hasSearched ? `Results for "${lastQuery}"` : "Search the active index"}</h2>
            </div>
            {hasSearched ? <span>{results.length} matches</span> : null}
          </div>
          <form className="search-panel embedded" onSubmit={handleSubmit}>
            <label htmlFor="search">Keyword search</label>
            <div className="search-row">
              <input
                id="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Try launch, question logic, survey report..."
              />
              <button type="submit" disabled={isSearching || !query.trim()}>
                {isSearching ? <Loader2 className="spin" size={18} /> : <Search size={18} />}
                {isSearching ? "Searching" : "Search"}
              </button>
            </div>
          </form>
          <div className="query-shortcuts">
            {validationQueries.map((item) => (
              <button key={item} type="button" onClick={() => runSearch(item)}>
                <Sparkles size={16} />
                {item}
              </button>
            ))}
          </div>
          {!hasSearched && !error ? (
            <div className="empty-state">Run a quick query to confirm the active knowledge base contains the expected content.</div>
          ) : null}
          <div className="results-list">
            {results.map((result) => (
              <article className="result-card" key={result.url}>
                <div className="result-card-header">
                  <h3>
                    <FileJson size={18} />
                    {result.title}
                  </h3>
                  <span>{formatDate(result.lastUpdatedDate)}</span>
                </div>
                {result.summary ? <p className="summary">{result.summary}</p> : null}
                <p className="snippet">{result.snippet}</p>
                <a href={result.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={16} />
                  Source article
                </a>
              </article>
            ))}
          </div>
        </section>
      </section>

      <footer>
        <Layers3 size={16} />
        Knowledge exports preserve source article links for Custom GPT upload prep.
      </footer>
    </main>
  );
}

export default App;
