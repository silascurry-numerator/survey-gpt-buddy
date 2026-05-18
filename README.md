# Knowledge Crawler

Internal MVP for crawling scoped Insights Help Center content and exporting source-linked knowledge packages for Custom GPT setup.

See [Knowledge Crawler Workflow](docs/knowledge-crawler-workflow.md) for Mermaid diagrams covering the use case, access flow, indexing flow, exports, and current limits.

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

Protected Insights Help Center pages require a successful access check before the dashboard and API data routes unlock. As a precaution, the check must find the protected Verified Voices collection, not just a limited public response; by default it expects at least 34 article summaries. The access pass expires after 30 minutes.

Before refreshing protected content, sign in at `https://insights.numerator.com/` in the same browser window and confirm the target Help Center collection opens normally. The app does not store Numerator credentials or browser session data. If server-side fetches cannot inherit the browser session, provide a temporary local `HELP_CENTER_COOKIE` environment variable for the current shell only; do not commit cookies or credentials.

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

Generated article files are saved under `data/articles`, and the combined index is saved at `data/articles-index.json`. These generated JSON files are ignored by git so local crawls do not commit exported help center content.

For protected collections, a plain server-side fetch may not inherit the browser login state. In that case, use an authenticated browser/session export or copied cookies only as permitted for internal use, then save the exported content locally under `data/articles`. The React app searches the local exported content.

## API

- `GET /api/health` returns `{ "ok": true }`.
- `GET /api/access-status` reports whether the protected access pass and local article index are available.
- `GET /api/access-check?collectionUrl=...` performs the protected collection access check for `script#__NEXT_DATA__` and `props.pageProps.collection` without saving files.
- `GET /api/articles` returns article metadata from the local index.
- `GET /api/search?q=launch` returns keyword search matches.
- `POST /api/refresh` runs the fetch-based crawler and preserves existing exports if the protected collection blocks server-side access.
- `GET /api/export.zip` downloads the saved article JSON files and combined index.

If `data/articles-index.json` is missing, run:

```bash
npm run refresh
```
