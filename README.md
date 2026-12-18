# LensIQ

**Self-hosted dashboards for Notion:** tables, boards, charts, calendars and timelines over your Notion databases, edited in place and written straight back to Notion. React, Node, Docker.

**[Try the live demo →](https://bobbyjoecool.github.io/LensIQ/)** (made-up sample data, runs entirely in your browser, resets on reload)

![Job Search dashboard: a pipeline board, applications per week, average salary, status donut and next steps](docs/media/dashboard.webp)

Notion's free plan allows one chart. LensIQ keeps Notion as the data store and adds the views a paid plan would: it reads each database's schema and builds every view from it, so connecting a new database means pasting its link, not writing code.

<table>
  <tr>
    <td width="50%"><img src="docs/media/board-drag.webp" alt="Dragging a card to another status on a board updates Notion"><br><sub>Drag a card to change its status. The edit goes to Notion.</sub></td>
    <td width="50%"><img src="docs/media/chart.webp" alt="Bar chart of applications per week, stacked by remote vs not remote, with each value written on its segment"><br><sub>Charts: bar, line, area, donut and number tiles, with values and totals.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/table.webp" alt="Table view with typed cells; next steps due this week highlighted yellow"><br><sub>Typed table with filters, sorts, highlight rules and inline editing.</sub></td>
    <td><img src="docs/media/calendar.webp" alt="Calendar view of bills by due date, each colored by its category"><br><sub>Calendar by any date column, colored by status; drag rows between days.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/chart-settings.webp" alt="Chart settings menu open over a bar chart: chart type, x-axis, date grouping, y-axis, split by, show values, total bar, stacked"><br><sub>Build and edit charts in the app, no code.</sub></td>
    <td><img src="docs/media/board.webp" alt="Board view of job applications grouped by status"><br><sub>Boards grouped by any select or status.</sub></td>
  </tr>
</table>

<p>
  <img src="docs/media/phone-dashboard.webp" alt="Dashboard on a phone, stacked to one column" width="260">
  <img src="docs/media/phone-row.webp" alt="Row panel on a phone with every property editable" width="260">
</p>

## Features

- **Edit Notion from LensIQ.** Change cells inline, or in a row panel (with Save and Cancel) on a phone, add rows, delete rows to Notion's trash, and create new select options as you type.
- **No silent overwrites.** Before every write, the API re-reads the page; if that cell changed in Notion meanwhile, you pick which value to keep.
- **Notion-style views.** Table, board, chart, calendar and timeline tabs on each database, each with its own filters (and/or), sorts and settings. Highlight table rows or cells by rule or color them by a status (with a legend, so the column can be hidden), color calendar events by status, and write values, percents and totals right on charts. **Break out** a chart category into separate bars by conditions, like Submitted into this week, last week and older, next to the other statuses. Choose how many bars a chart shows and whether the rest are combined into Other, and turn crowded category names to 45° or 90° so every name is listed.
- **Timelines.** Bars over time from any number or date columns, grouped into lanes by a relation or select, colored from a select or a hex-color property, with markers from other databases (games on each team's lane, milestones on each project's). Zoom in from 2× to 16× with + / − and scroll sideways.
- **Dashboards.** Any number of pages mixing views from any databases, with tiles of any width and height, in a grid that stacks to one column on a phone. The app opens on your first dashboard.
- **Folders.** Group databases in the sidebar into folders that open and close. Move a database with its ⋯ menu or, on desktop, by dragging it onto a folder.
- **Relations and files.** Linked pages show by title and edit with a searchable picker; file links always open a fresh download URL.
- **Installable.** Add it to the iPhone home screen as an app.
- **Backups.** Export and import every view, dashboard and sidebar folder as JSON.
- **Scripted access.** Scripts and AI agents can manage databases, views and dashboards through the API with a Cloudflare Access service token, using the included `scripts/lensiq-api.mjs`.

> **Status: v1.5.0, released 2026-12-18.** Everything above is built, tested and running. See the [changelog](CHANGELOG.md) and the [issues](https://github.com/BobbyJoeCool/LensIQ/issues).

## How it works

```mermaid
flowchart LR
  B["Browser<br/>React app"] --> CF["Cloudflare Access<br/>+ Tunnel"]
  S["Scripts and agents<br/>service token"] --> CF
  CF --> APP["lensiq-app<br/>Fastify API + React build"]
  APP <--> DB[("SQLite<br/>row cache")]
  APP <--> N["Notion API"]
```

- The browser only talks to the LensIQ API. The Notion token stays on the server.
- The API reads a data source's schema and rows from Notion, normalizes every property type into a small set of cell shapes, and caches them in SQLite.
- Formulas and rollups come from Notion already calculated; LensIQ never re-implements Notion's math.
- **Edits go straight to Notion.** Each edit shows on screen at once, then the API reads the page from Notion and compares the edited cell with the value you started from. If someone changed that cell in Notion meanwhile, you choose which value to keep instead of overwriting it silently. Changes to other columns don't count as conflicts.
- **Staying in sync.** Opening a database shows the cached rows instantly and does a full reload behind them. While it stays open, LensIQ asks Notion every 60 seconds for rows edited since the last sync.
- **Views, like Notion's.** Each database has view tabs (Table, Board, Chart, Calendar, Timeline) with their own filters, sorts and settings, saved in SQLite. Views store column IDs, never names, so renaming a column in Notion doesn't break them; a view that points at a deleted column says so instead of crashing. Filtering, sorting and chart math run in the browser on the cached rows, so changing a view costs no Notion requests.
- **Charts.** Bar (vertical, horizontal, stacked), line, area (with running totals), donut and number tiles; count, sum, average, min or max; dates grouped by day, week, month or year; split by a select. Colors come from an eight-slot palette checked for color-vision deficiency in light and dark mode, and each Notion option keeps its own color. Every chart has a "Show data" table. Values can be written on the chart (as values, percents of the whole, or both), and count and sum charts can add a total: a Total bar, the total in the middle of a donut, or above a line.
- **Relations and files.** Relation columns show linked page titles (read from the related database on each full sync, about one request per 100 pages) and edit with a searchable picker. Notion-hosted file links expire after an hour, so file links go through the API, which reads the page again and redirects to a fresh URL.
- **Calendar.** Rows on a month grid by any date column; drag a row to another day (ranges keep their length), or "+" to add a row on a day. Events can take the color of a status or select property. On a phone it's an agenda list.
- **Timeline.** One bar per row from a start to an end column, numbers or dates. Numbers can be whole years (the end year included, so 1960 to 1969 is ten years) or plain decimals; a blank end means ongoing. Bars group into lanes by a relation (one lane per linked page, titled from it), select or text, ordered by a number column such as a rollup, and stack when they overlap. Colors come from a select's option colors or a text property holding hex colors, with black or white labels picked for contrast. A text property can put a marker at a bar's start, and **overlays** add point markers from other databases, placed on lanes through their relation columns (filled for one relation, hollow for another) and filtered like a view. Markers at the same spot stack by default, or can sit side by side or be grouped into one marker that lists every event. Lane names stay on the left and the year axis on top while the chart scrolls; hover or tap shows details, and clicking a bar opens its row.
- **Dashboards.** Any number of named pages, each a grid of views from any databases (a third, half, two thirds or full width; short, standard or tall), stacking to one column on a phone. Dashboards come first in the menu, in an order you set, and `#/` opens the first one.
- **Rate limit.** Every Notion request goes through one limiter that spaces requests about 400 ms apart (≈2.5/s, under Notion's 3/s average). The Notion SDK retries 429 responses, honoring `Retry-After`.
- Every `/api` request must carry a valid Cloudflare Access JWT, so the app can't be reached by going around Cloudflare.
- **Scripts and agents** get that JWT with a Cloudflare Access service token instead of a browser sign-in. The token's secret stays with Cloudflare and the caller, never the container; it's revoked from the Zero Trust dashboard. Every write is logged with its caller (`user:<email>` or `service:<client id>`).
- **The public demo** is the same React app built with `VITE_DEMO=1`: a small in-browser server (`web/src/demo/`) answers its `/api` calls from fictional sample data, so it needs no Notion token or backend and is published to GitHub Pages by a workflow on every push to `main`. The demo code isn't in the normal build.

## Stack

| Layer | Choice |
| --- | --- |
| Front end | React 19, Vite, TypeScript, Tailwind CSS, TanStack Query |
| API | Node 22, Fastify 5, TypeScript, `@notionhq/client` (Notion API `2025-09-03`) |
| Charts and boards | Recharts (loaded only when a chart is on screen), dnd-kit |
| Storage | SQLite via `better-sqlite3` |
| Auth | Cloudflare Access (JWT verified with `jose`) |
| Tests | Vitest + Testing Library (unit), Playwright (end-to-end, desktop and mobile) |
| Deploy | One `node:22-alpine` image, Docker Compose, Cloudflare Tunnel; demo on GitHub Pages |

## Repository layout

```text
api/        Fastify API: Notion module, SQLite store, routes, Access check
  test/     Unit tests, plus the fixture Notion source and server used by E2E
web/        React app (Vite); web/src/demo/ is the in-browser server for the public demo
shared/     TypeScript types shared by api and web (type-only)
e2e/        Playwright end-to-end tests
deploy/     compose.yaml, deploy.sh and the deployment runbook
scripts/    API client for scripts and agents, smoke test for the compiled server, app icon renderer
docs/media/ README screenshots and animations (WebP)
.github/    Workflow that publishes the demo to GitHub Pages
```

## Running locally

Requires Node 22 or later.

```bash
npm install
cp .env.example .env        # then paste a Notion internal integration secret
npm run dev                 # API on :3000, web app on http://localhost:5173
```

`npm run dev` sets `NODE_ENV=development`, the only mode that skips the Cloudflare Access check. In any other mode the server refuses to start without `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD`.

To connect a database: in Notion, open it, choose **··· → Connections**, add your integration, then paste the database link into **Add database**.

## Tests

```bash
npm test             # unit tests (API and web)
npm run test:e2e     # builds, smoke-tests the compiled server, then runs Playwright
npm run typecheck
```

The E2E tests run the real API and built React app against a fixture Notion source with fictional data, so they need no Notion token or network. They run on desktop Chrome and a Pixel 7, plus a third project against the static demo build served under `/LensIQ/` the way GitHub Pages serves it.

```bash
npm run build:demo   # static demo in web/dist-demo
```

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check (no auth; used by Docker) |
| `GET` | `/api/databases` | Connected databases |
| `POST` | `/api/databases` | Connect a database: `{ "idOrUrl": "<Notion link, database ID or data source ID>" }` |
| `GET` | `/api/databases/:id` | One database with its schema |
| `PATCH` | `/api/databases/:id` | Put a database in a sidebar folder, or at the top level: `{ "folderId": "<id>" \| null }` |
| `GET` | `/api/databases/:id/rows?sync=none\|changes\|full` | Schema and rows. `none` serves the cache, `changes` first fetches rows edited since the last sync, `full` reloads everything. A never-loaded database always gets a full load. |
| `POST` | `/api/databases/:id/refresh` | Full reload from Notion |
| `POST` | `/api/databases/:id/rows` | Create a row: `{ "cells": { "<columnId>": <cell value> } }` |
| `PATCH` | `/api/databases/:id/rows/:pageId` | Set one cell: `{ columnId, value, expected, force? }`. Answers `409` with Notion's current value if that cell changed since `expected`. |
| `PATCH` | `/api/databases/:id/rows/:pageId/cells` | Save several cells at once (the row panel's Save): `{ changes: [{ columnId, value, expected }], force? }`. All or nothing: answers `409` with every conflicting property (`conflicts`) and writes nothing if any changed in Notion. |
| `DELETE` | `/api/databases/:id/rows/:pageId` | Move a row to Notion's trash |
| `GET` | `/api/databases/:id/relations/:columnId` | Titles of a relation column's related pages: `{ available, options: [{ id, title }] }` |
| `GET` | `/api/databases/:id/rows/:pageId/files/:columnId/:index` | Redirects to a freshly signed URL for a Notion-hosted file |
| `GET` | `/api/views?databaseId=` | Views of a database in tab order (a default Table view is created the first time), or every view |
| `POST` / `PATCH` / `DELETE` | `/api/views`, `/api/views/:id` | Create a view (`databaseId`, `name`, `type`: `table`, `board`, `chart`, `calendar` or `timeline`, optional `config`); change its name, settings or tab position; delete it (and its dashboard tiles) |
| `GET` / `POST` | `/api/dashboards` | List or create dashboards |
| `GET` / `PATCH` / `DELETE` | `/api/dashboards/:id` | One dashboard; rename it, replace its tiles (`{ viewId, size, height }` in order) or move it in the menu (`position`); delete it |
| `GET` / `POST` | `/api/folders` | List or create sidebar folders (`{ name }`) |
| `PATCH` / `DELETE` | `/api/folders/:id` | Rename a folder or move it (`position`); delete it (its databases move to the top level) |
| `GET` | `/api/export` | Every view, dashboard and sidebar folder as one JSON file |
| `POST` | `/api/import` | Add the views, dashboards and folders from an export (databases matched by Notion ID; others skipped; a database already in a folder stays there) |

## Scripted access

Scripts and AI agents can call the API through Cloudflare Access with a **service token** instead of a browser sign-in. Set it up once ([deploy/README.md](deploy/README.md), section 12), put the values in `.env.automation` (gitignored) or the environment, then:

```bash
node scripts/lensiq-api.mjs databases                      # connected databases
node scripts/lensiq-api.mjs database <id>                  # columns, to build a view
node scripts/lensiq-api.mjs create-view view.json          # { databaseId, name, type, config }
node scripts/lensiq-api.mjs create-dashboard '{"name":"League","tiles":[{"viewId":"<id>","size":"full"}]}'
node scripts/lensiq-api.mjs move-database <id> <folderId>   # or none for the top level
node scripts/lensiq-api.mjs help                           # every command
```

It needs only Node 22, prints the API's JSON, and exits with code 1 and the API's error message on any failure. The token has the same access as a signed-in browser.

## Deployment

See [deploy/README.md](deploy/README.md): one container behind a Cloudflare Tunnel with Cloudflare Access, a one-line deploy, and nightly backups of `data/`.
