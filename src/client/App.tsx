import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  FileJson,
  Globe2,
  HelpCircle,
  Layers3,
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
  articles: ArticleMetadata[];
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
  message: string;
};

type AccessCheckResponse = {
  ok: boolean;
  authorized: boolean;
  canCrawl: boolean;
  insightsUrl?: string;
  finalUrl?: string;
  testedAt: string;
  status?: number;
  loginPage?: boolean;
  title?: string;
  articleCount: number;
  collectionName?: string;
  accessExpiresAt?: string;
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

async function readApiJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();

  if (!contentType.includes("application/json")) {
    throw new Error(raw.trim() ? `${fallbackMessage}: ${raw.slice(0, 180)}` : fallbackMessage);
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(fallbackMessage);
  }
}

function App() {
  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null);
  const [articlesInfo, setArticlesInfo] = useState<ArticlesResponse | null>(null);
  const [scopeUrl, setScopeUrl] = useState(defaultVerifiedVoicesUrl);
  const [selectedScope, setSelectedScope] = useState(defaultVerifiedVoicesUrl);
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [isLoadingAccessStatus, setIsLoadingAccessStatus] = useState(true);
  const [isLoadingArticles, setIsLoadingArticles] = useState(true);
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
    setResults([]);
    setHasSearched(false);
  }

  async function loadAccessStatus(): Promise<AccessStatus> {
    setIsLoadingAccessStatus(true);
    try {
      const response = await fetch("/api/access-status");
      const payload = await readApiJson<AccessStatus>(response, "Unable to read access status.");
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
      const payload = await readApiJson<ArticlesResponse & { error?: string }>(response, "Unable to load articles.");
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

  async function runAccessCheck(): Promise<AccessCheckResponse | null> {
    setIsTestingAccess(true);
    setActionMessage("");
    setAccessCheck(null);

    try {
      const response = await fetch("/api/access-check");
      const payload = await readApiJson<AccessCheckResponse>(response, "Access check failed.");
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
        insightsUrl: "https://insights.numerator.com/dashboard/homepage",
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
    const result = await runAccessCheck();
    if (result?.ok) {
      await loadArticles();
    }
  }

  useEffect(() => {
    async function bootstrap() {
      const status = await loadAccessStatus();
      const canUseApp = Boolean(status.canUseApp && status.hasVerifiedAccess);

      if (!canUseApp) {
        setIsLoadingArticles(false);
        return;
      }

      await loadArticles();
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
      message: "Local article index is available."
    });
  }, [articlesInfo]);

  useEffect(() => {
    if (!accessStatus?.canUseApp) return;

    const interval = window.setInterval(() => {
      void runAccessCheck();
    }, 30 * 60 * 1000);

    return () => window.clearInterval(interval);
  }, [accessStatus?.canUseApp]);

  const lastCrawlDate = useMemo(() => formatDate(articlesInfo?.crawledAt ?? ""), [articlesInfo]);
  const articleCountDisplay = articlesInfo ? String(articlesInfo.count) : "";
  const lastIndexedDisplay = articlesInfo ? lastCrawlDate : "";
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
      const payload = await readApiJson<SearchResponse & { error?: string }>(response, "Search failed.");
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
      const payload = await readApiJson<IndexAgainResponse & { error?: string }>(response, "Indexing failed.");
      if (!response.ok) throw new Error(payload.message || payload.error || "Indexing failed.");
      setActionMessage(payload.message || "Indexing completed.");
      const status = await loadAccessStatus();
      if (!status.canUseApp) {
        lockApp(status.message);
        return;
      }
      await loadArticles();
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
        const payload = await readApiJson<{ error?: string }>(response, "Download failed.").catch(() => ({ error: "Download failed." }));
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
  const hasActiveIndex = Boolean(articlesInfo && articlesInfo.count > 0);
  const blockedMessage =
    accessCheck?.message ||
    accessStatus?.message ||
    "Retry the Insights crawl after signing in to Numerator Insights. Protected access expires after 30 minutes.";
  const showBlockedMessage = Boolean(accessCheck || accessStatus?.message?.startsWith("Unable"));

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
          <p>Knowledge Crawler is crawling the Numerator Insights homepage before loading the app.</p>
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
          <h1>Sign in to Numerator Insights</h1>
          <p>
            In order for Knowledge Crawler to work, you need to be signed into Numerator Insights in this same
            browser window.
          </p>
          {showBlockedMessage ? (
            <div className={accessCheck?.ok ? "success-state compact" : "error-state compact"}>
              {accessCheck?.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
              {blockedMessage}
            </div>
          ) : null}
          <div className="blocked-actions">
            <a className="primary-action" href="https://insights.numerator.com/dashboard/homepage" target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              Sign in to Insights
            </a>
            <button
              type="button"
              className="secondary-action"
              onClick={unlockWithAccessCheck}
              disabled={isTestingAccess}
            >
              {isTestingAccess ? <Loader2 className="spin" size={18} /> : <RotateCw size={18} />}
              {isTestingAccess ? "Checking" : "Recheck access"}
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
            </div>
            <h1>Knowledge Crawler</h1>
            <p className="subtitle">
              Crawl scoped Insights Help Center content and package source-linked files for Custom GPT knowledge.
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
            <span>{articlesInfo ? "Ready to validate or download for Custom GPT knowledge." : "Choose a scope and refresh to create a local index."}</span>
          </div>
          <div className="current-index-stats">
            <div>
              <strong>{articleCountDisplay}</strong>
              <span>articles</span>
            </div>
            <div>
              <strong>{lastIndexedDisplay}</strong>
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
              <h2>Sign in to Numerator Insights, then retry the homepage crawl</h2>
              <p>
                The lock checks whether a crawl of the Numerator Insights homepage returns the real dashboard or a
                login page. If the crawl sees login or sign-in text, Knowledge Crawler keeps local article data and
                downloads blocked.
              </p>
            </div>
            <a className="primary-action" href="https://insights.numerator.com/dashboard/homepage" target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              Open Numerator Insights
            </a>
            <div className="tips-grid">
              <article>
                <strong>1. Log in first</strong>
                <span>Open the Insights homepage and complete sign-in before retrying the access check.</span>
              </article>
              <article>
                <strong>2. Check the page</strong>
                <span>The access check fails closed when the homepage crawl returns login, sign-in, SSO, or auth text.</span>
              </article>
              <article>
                <strong>3. Retry here</strong>
                <span>Return to Knowledge Crawler and use Recheck access to run the Insights crawl again.</span>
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
            <CheckCircle2 size={20} />
            <strong>Review changes</strong>
            <p>Compare the latest crawl against the current index without creating a snapshot library.</p>
          </article>
          <article className="workflow-card">
            <span className="step-number">4</span>
            <Download size={20} />
            <strong>Export ZIP</strong>
            <p>Download the current knowledge package for Custom GPT setup.</p>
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
                  <FileArchive size={15} />
                  Knowledge package
                </p>
                <h2>Index actions</h2>
              </div>
            </div>
            <div className="source-status inline" aria-label="Knowledge package contents">
              <div className="source-copy">
                <strong>
                  <FileArchive size={20} />
                  GPT-ready download files
                </strong>
                <span>
                  The ZIP includes article JSON, a combined Markdown knowledge file, and a CSV of source article links.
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
                Download ZIP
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

        <section className="search-validation">
          <div className="results-heading">
            <div>
              <p className="section-kicker">
                <Search size={15} />
                Validate current knowledge
              </p>
              <h2>{!hasActiveIndex ? "Index required before search" : hasSearched ? `Results for "${lastQuery}"` : "Search the active index"}</h2>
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
                disabled={!hasActiveIndex}
                placeholder="Try launch, question logic, survey report..."
              />
              <button type="submit" disabled={!hasActiveIndex || isSearching || !query.trim()}>
                {isSearching ? <Loader2 className="spin" size={18} /> : <Search size={18} />}
                {isSearching ? "Searching" : "Search"}
              </button>
            </div>
          </form>
          <div className="query-shortcuts">
            {validationQueries.map((item) => (
              <button key={item} type="button" onClick={() => runSearch(item)} disabled={!hasActiveIndex}>
                <Sparkles size={16} />
                {item}
              </button>
            ))}
          </div>
          {!hasActiveIndex ? (
            <div className="empty-state">You need to index again before searching the active index.</div>
          ) : !hasSearched && !error ? (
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
        Downloaded knowledge packages preserve source article links for Custom GPT upload prep.
      </footer>
    </main>
  );
}

export default App;
