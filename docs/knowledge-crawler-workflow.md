# Knowledge Crawler Workflow

This document explains how Knowledge Crawler is intended to work, where the access checks happen, what gets written locally, and the current MVP limits.

## Primary Use Case

Knowledge Crawler turns scoped Numerator Insights Help Center content into source-linked files that can be uploaded as Custom GPT knowledge. The default scope is Verified Voices Survey.

```mermaid
flowchart LR
  user["Internal user"] --> app["Knowledge Crawler UI"]
  app --> gate{"Protected access check passed?"}
  gate -- "No" --> locked["Locked access page"]
  locked --> insights["Open Numerator Insights"]
  locked --> retry["Retry access check"]
  retry --> gate
  gate -- "Yes" --> dashboard["Crawler dashboard"]
  dashboard --> search["Validate local knowledge with keyword search"]
  dashboard --> refresh["Index again"]
  dashboard --> download["Download ZIP"]
  download --> customGpt["Upload package to Custom GPT knowledge"]
```

## System Components

```mermaid
flowchart TB
  subgraph Browser["Browser"]
    react["React + Vite UI"]
  end

  subgraph Api["Local Express API"]
    health["/api/health"]
    accessStatus["/api/access-status"]
    accessCheck["/api/access-check"]
    articles["/api/articles"]
    search["/api/search"]
    indexAgain["/api/index-again"]
    exportZip["/api/export.zip"]
  end

  subgraph Crawler["Crawler"]
    refreshScript["scripts/refresh-help-center.ts"]
    cheerio["Cheerio parses HTML"]
    nextData["script#__NEXT_DATA__"]
    turndown["Turndown converts blocks/HTML to Markdown"]
  end

  subgraph LocalData["Local data folder"]
    articleJson["data/articles/*.json"]
    indexJson["data/articles-index.json"]
  end

  subgraph External["External systems"]
    insights["Numerator Insights homepage"]
    helpCenter["Insights Help Center"]
    customGpt["Custom GPT knowledge upload"]
  end

  react --> Api
  accessCheck --> insights
  indexAgain --> refreshScript
  refreshScript --> helpCenter
  refreshScript --> cheerio
  cheerio --> nextData
  nextData --> turndown
  turndown --> articleJson
  articleJson --> indexJson
  indexJson --> exportZip
  exportZip --> customGpt
  insights -. "Access prerequisite" .-> react
```

## Access Flow

The app is intentionally locked before showing local article data. This is a precaution so local indexed content is not exposed unless the Numerator Insights homepage crawl succeeds.

```mermaid
sequenceDiagram
  participant U as User
  participant UI as React UI
  participant API as Express API
  participant NI as Numerator Insights

  U->>UI: Open localhost app
  UI->>API: GET /api/access-status
  API-->>UI: Locked unless access pass is active
  UI-->>U: Show access page
  U->>NI: Sign in and open dashboard homepage
  U->>UI: Click Retry access check
  UI->>API: GET /api/access-check
  API->>NI: Fetch /dashboard/homepage
  NI-->>API: HTML response
  API->>API: Check status, final URL, title, and body text
  alt Dashboard response without login signals
    API-->>UI: Access passed, expires in 30 minutes
    UI->>API: Load articles
    UI-->>U: Show dashboard
  else Login, sign-in, SSO, auth, or bad status
    API-->>UI: Access failed
    UI-->>U: Keep locked page visible
  end
```

## Indexing Flow

```mermaid
flowchart TD
  start["Run npm run refresh or Index again"] --> fetchCollection["Fetch collection URL"]
  fetchCollection --> nextDataFound{"script#__NEXT_DATA__ found?"}
  nextDataFound -- "No" --> failCollection["Stop with helpful error"]
  nextDataFound -- "Yes" --> parseCollection["Parse props.pageProps.collection"]
  parseCollection --> summaries["Collect articleSummaries from collection and subcollections"]
  summaries --> dedupe["Deduplicate by normalized URL"]
  dedupe --> articleLoop["For each article URL"]
  articleLoop --> fetchArticle["Fetch article page"]
  fetchArticle --> articleNextData["Parse article page __NEXT_DATA__"]
  articleNextData --> articleContent["Read props.pageProps.articleContent"]
  articleContent --> blocks{"articleContent.blocks present?"}
  blocks -- "Yes" --> blockMarkdown["Convert blocks to Markdown and text"]
  blocks -- "No" --> fallback["Fallback to article HTML or page text"]
  blockMarkdown --> saveArticle["Save data/articles/article-id.json"]
  fallback --> saveArticle
  saveArticle --> more{"More articles?"}
  more -- "Yes" --> articleLoop
  more -- "No" --> saveIndex["Save data/articles-index.json"]
  saveIndex --> compare["Compare fingerprint with previous index"]
  compare --> changed{"Content changed?"}
  changed -- "Yes" --> changedMsg["Report changes detected"]
  changed -- "No" --> unchangedMsg["Report no changes detected"]
  changedMsg --> download["Generate ZIP on demand"]
  unchangedMsg --> download
```

## Data Model

Each article JSON file stores metadata plus full article body content when available.

```mermaid
classDiagram
  class Article {
    string id
    string title
    string url
    string summary
    string authorName
    string lastUpdated
    string lastUpdatedDate
    string collectionName
    string subcollectionName
    string markdown
    string text
    string crawledAt
  }

  class ArticlesIndex {
    string collectionUrl
    string collectionName
    string crawledAt
    number count
    Article[] articles
  }

  class DownloadPackage {
    string articles-index.json
    string knowledge-base.md
    string article-sources.csv
    string articles/*.json
  }

  ArticlesIndex "1" --> "*" Article
  DownloadPackage --> ArticlesIndex
```

## Export Package

```mermaid
flowchart LR
  current["Current local index"] --> zip["Download ZIP"]
  zip --> index["articles-index.json"]
  zip --> markdown["knowledge-base.md"]
  zip --> csv["article-sources.csv"]
  zip --> articleFiles["articles/*.json"]
  markdown --> gpt["Custom GPT knowledge upload"]
  csv --> audit["Source URL audit trail"]
```

## Happy Path

```mermaid
journey
  title Verified Voices Knowledge Export Happy Path
  section Access
    Sign in to Numerator Insights: 4: User
    Open Knowledge Crawler: 4: User
    Retry access check: 4: User
  section Index
    Refresh selected scope: 3: User
    Crawler extracts article blocks: 5: System
    Local JSON index is updated: 5: System
  section Validate
    Search for known survey terms: 4: User
    Review snippets and source links: 4: User
  section Export
    Download ZIP: 5: User
    Upload Markdown and sources to Custom GPT: 4: User
```

## Current Limits

```mermaid
mindmap
  root((MVP Limits))
    Access
      Server fetch may not inherit browser cookies
      Insights access crawl may require an approved local session path
      Access pass expires after 30 minutes
      No enterprise SSO integration
    Search
      Keyword scoring only
      No embeddings
      No semantic ranking
      No synonym handling
    Storage
      Local JSON only
      No database
      No multi-user library
      No saved snapshot library
    Crawling
      Depends on Intercom Next.js data shape
      Protected pages can return limited public content
      Article block conversion covers common block types first
      Images are linked, not downloaded
    Operations
      No background scheduler
      No hosted auth
      No centralized audit log
      No automatic Custom GPT upload
```

## Guardrails

- Do not commit browser session data, cookies, or credentials.
- Generated protected article content is ignored by git through `.gitignore`.
- Keep source URLs in every downloaded package so Custom GPT answers can be traced back to Help Center articles.
- If the Insights homepage access check sees login or sign-in content, keep the app locked.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Express API port |
| `ACCESS_CHECK_TTL_MINUTES` | `30` | Minutes before protected access must be checked again |
| `INSIGHTS_ACCESS_CHECK_URL` | Numerator Insights dashboard homepage | URL crawled by `/api/access-check` |
| `INSIGHTS_COOKIE` | empty | Optional temporary local cookie header for the Insights access crawl |
| `NUMERATOR_INSIGHTS_COOKIE` | empty | Alternate name for the same temporary cookie header |
| `COLLECTION_URL` | Verified Voices Survey URL | Collection URL used by `npm run refresh` |

## Decision Summary

```mermaid
flowchart TD
  question{"Why this design?"}
  question --> local["Local-first: no database and no hosted secrets"]
  question --> protected["Protected check: avoid exposing local data when Insights access is not verified"]
  question --> sourceLinked["Source-linked downloads: preserve article URLs for auditability"]
  question --> simpleSearch["Keyword search: enough for validation before Custom GPT upload"]
  local --> future["Future: hosted auth, database, embeddings, scheduled crawls"]
  protected --> future
  sourceLinked --> future
  simpleSearch --> future
```
