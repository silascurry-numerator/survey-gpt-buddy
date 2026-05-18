# Knowledge Crawler

Internal MVP for crawling scoped Insights Help Center content and downloading source-linked knowledge packages for Custom GPT setup.

See [Knowledge Crawler Workflow](docs/knowledge-crawler-workflow.md) for Mermaid diagrams covering the use case, access flow, indexing flow, ZIP downloads, and current limits.

## Stack

- React, Vite, TypeScript
- Node.js, Express, TypeScript
- Cheerio and Turndown crawler
- Local JSON article storage
- Keyword search only; no database and no embeddings yet

## Setup

```bash
npm install
npm run refresh
npm run dev
```

The React app runs through Vite and proxies `/api` requests to Express on port `3001`.

Protected local content requires a successful access check before the dashboard and API data routes unlock. As a precaution, the check crawls `https://insights.numerator.com/dashboard/homepage` and fails closed if the fetched page looks like a login, sign-in, SSO, or auth screen. The access pass expires after 30 minutes.

Before refreshing protected content, sign in at `https://insights.numerator.com/dashboard/homepage` and confirm the dashboard opens normally. The app does not store Numerator credentials or browser session data.

## Commands

- `npm run refresh` crawls the Insights Help Center collection using `script#__NEXT_DATA__`.
- `npm run server` starts the Express API on `PORT` or `3001`.
- `npm run client` starts the Vite client.
- `npm run dev` starts both the API and client.
- `npm run build` builds the React client into `dist`.

## Data

The crawler reads collection metadata from:

`https://help.numerator.com/en/collections/3625626-verified-voices-survey`

It expects the collection at:

`props.pageProps.collection`

Generated article files are written under `data/articles`, and the combined index is written at `data/articles-index.json`. These generated JSON files are ignored by git so local crawls do not commit exported help center content.

For protected collections, the React app searches the current local index only after the Numerator Insights homepage access crawl passes.

## API

- `GET /api/health` returns `{ "ok": true }`.
- `GET /api/access-status` reports whether the protected access pass and local article index are available.
- `GET /api/access-check` crawls the Numerator Insights homepage and rejects login-like responses without saving files.
- `GET /api/articles` returns article metadata from the local index.
- `GET /api/search?q=launch` returns keyword search matches.
- `POST /api/refresh` runs the fetch-based crawler and preserves the current local index if the protected collection blocks server-side access.
- `GET /api/export.zip` generates an on-demand ZIP from the current local article JSON files and combined index.

If `data/articles-index.json` is missing, run:

```bash
npm run refresh
```
