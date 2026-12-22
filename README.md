# GTFS Viz

[![Deploy on Railway](https://railway.app/button.svg)](https://railway.app/template/nJ-5yD?referralCode=r6T2Zn)

Lightweight GTFS data visualizer and editor. Import, browse, edit, and export transit feeds — runs entirely client-side with DuckDB.

This repository holds the web app, the docs site and `@gtfs-viz/duckdb-client`. The CLI lives in [gabrielAHN/gtfs-tools](https://github.com/gabrielAHN/gtfs-tools) (`npm install -g @gabrielahn/gtfs-tools`) and opens this web app as its dashboard.

**Docs:** [gtfs-viz-production-f1a4.up.railway.app/docs](https://gtfs-viz-production-f1a4.up.railway.app/docs/) — web app, the [gtfs-tools CLI](https://gtfs-viz-production-f1a4.up.railway.app/docs/gtfs-tools/cli/), the [agent skill](https://gtfs-viz-production-f1a4.up.railway.app/docs/agents/), the GTFS DuckDB function reference and [upcoming features](https://gtfs-viz-production-f1a4.up.railway.app/docs/upcoming/). Every page is also available as markdown ([llms.txt](https://gtfs-viz-production-f1a4.up.railway.app/docs/llms.txt)).

![GTFS Viz Demo](images/gtfs-viz.gif)

## Features

- Import GTFS zips or load example datasets — no backend, no uploads
- Browse stations, stops, routes, and pathways on interactive maps and tables
- Edit stations, stops, routes, and pathway connections with live preview
- Draw and edit route shapes with drag-to-move points
- Compare trip schedules side-by-side across services
- Pathfinding between station parts with traversal times
- Export edited data back to GTFS CSV format
- Dashboard for the [gtfs-tools](https://github.com/gabrielAHN/gtfs-tools) CLI, which builds it from this repository as a git submodule

## Quick Start

### Web App

Visit [gtfs-viz-production-f1a4.up.railway.app](https://gtfs-viz-production-f1a4.up.railway.app) or run locally:

```bash
yarn install --ignore-engines && yarn dev
```

### CLI

The CLI moved to [gabrielAHN/gtfs-tools](https://github.com/gabrielAHN/gtfs-tools). It imports a feed into native DuckDB, queries, edits and exports it, and opens this web app on it as a dashboard. See the [CLI docs](https://gtfs-viz-production-f1a4.up.railway.app/docs/gtfs-tools/cli/).

```bash
npm install -g @gabrielahn/gtfs-tools
gtfs-tools import /path/to/feed.zip
gtfs-tools stations --name "Park"
```

### CLI dashboard

gtfs-tools includes this repository as a git submodule and builds its dashboard from it, so the dashboard ships in the gtfs-tools npm package and works offline. The build gtfs-tools runs is:

```bash
yarn build:dashboard     # CLI-mode web app in packages/web/dist, with dashboard-manifest.json
```

[scripts/dashboard-manifest.mjs](scripts/dashboard-manifest.mjs) writes `dashboard-manifest.json` (`name`, `commit`, `cliApi: 1`); the commit is `GTFS_VIZ_COMMIT` or `git rev-parse HEAD`.

### DuckDB Extension

Database functions come from the separate [GTFS DuckDB](https://github.com/gabrielAHN/gtfs-duckdb) extension, which the web app downloads and loads (`INSTALL gtfs FROM <repository>; LOAD gtfs;`). The web app installs from `VITE_GTFS_EXTENSION_REPOSITORY`; without it, the browser needs an already-loaded compatible extension. In CLI mode the dashboard takes the repository from the CLI's `/dataset` response (`community` or an HTTP(S) URL). The web app links to the public docs site (override with `VITE_GTFS_DOCS_URL`), so the links also work in the CLI dashboard, which the gtfs-tools daemon serves on its own port; `yarn build:deploy` and `yarn dev` serve the docs next to the app and link to `/docs/`. The CLI dashboard never shows the Docs button. See [configuration](packages/duckdb-client/README.md).

## Project Structure

```
packages/
  duckdb-client/     Thin extension client and raw-file transport
  lib/              Rendering layers and visual adapters (no DuckDB dependency)
  web/              React web application (DuckDB WASM, Deck.gl, TanStack); also the CLI dashboard
  docs/             Documentation site served at /docs/ (see packages/docs/README.md)
scripts/
  dashboard-manifest.mjs  Writes the CLI dashboard manifest into packages/web/dist
```

## Development

```bash
yarn install --ignore-engines
yarn build                 # Build all (client -> lib -> web -> docs)
yarn dev                   # Web app at localhost:5173, docs at localhost:5173/docs/
yarn dev:docs              # Docs alone at localhost:4391/docs/
yarn build:duckdb-client   # Build the thin extension client
yarn build:lib             # Build standalone rendering library
yarn build:dashboard       # CLI-mode web build + dashboard-manifest.json (what gtfs-tools bundles)
yarn run check             # Check all packages
yarn test                  # Consumer, rendering, and source/bundle boundary regressions
```

GTFS Viz has no versions and makes no releases: `main` deploys, and [CHANGELOG.md](CHANGELOG.md) is dated. The web app and the docs are apps of the root package, which holds their dependencies; run them through the root scripts above. Only `@gtfs-viz/duckdb-client` and `@gtfs-viz/lib` are yarn workspaces, at version `0.0.0` because yarn 1 ignores a workspace without one.

## Deploy

Railway runs `yarn build:deploy` ([railpack.json](railpack.json)) and serves `dist/` from its CDN as a static [Website](https://docs.railway.com/websites), with no server:

| Path | Content |
| --- | --- |
| `/` | Web app |
| `/docs/` | Docs |
| `/extensions/` | GTFS DuckDB browser build from the extension repo's `main` |

`build:deploy` downloads the `main-latest` release of [gtfs-duckdb](https://github.com/gabrielAHN/gtfs-duckdb/releases/tag/main-latest), which its CI republishes on every push to `main`, verifies the checksums and copies the WASM files into `dist/extensions/`. That build is unsigned, so the deploy build enables unsigned extension loading in the browser. Set `GTFS_EXTENSION_SOURCE` to a URL, an archive or an extension checkout to use another build. Redeploy after the extension's `main` changes.

Routes and headers come from [deploy/_redirects](deploy/_redirects) and [deploy/_headers](deploy/_headers). A start command in `railway.json` would turn the site back into a billed server. Railway refuses files over 25 MiB, so `build:deploy` gzips the two DuckDB `.wasm` files (33 and 38 MiB) and the app unpacks them (`VITE_GTFS_GZIPPED_WASM`).

Run the same build locally, served by Caddy with the [Caddyfile](Caddyfile); keep its routes and headers in step with `deploy/`:

```bash
yarn preview:deploy                                   # app, docs and ../gtfs-duckdb at localhost:4000
yarn preview:deploy --port 4391                       # same build on another port
yarn preview:deploy --extension <url|archive|repo>    # another extension build
yarn preview:deploy --skip-build                      # only refresh the extension files after rebuilding it
```

Requires `caddy`. With a local checkout, build the extension's WASM first (`scripts/build-wasm.sh`).

## Links

- [Docs](https://gtfs-viz-production-f1a4.up.railway.app/docs/)
- [gtfs-tools CLI](https://github.com/gabrielAHN/gtfs-tools) ([npm](https://www.npmjs.com/package/@gabrielahn/gtfs-tools), [docs](https://gtfs-viz-production-f1a4.up.railway.app/docs/gtfs-tools/cli/))
- [Agent skill](https://gtfs-viz-production-f1a4.up.railway.app/docs/agents/) (`npx skills add gabrielAHN/gtfs-tools`)
- [DuckDB extension client](packages/duckdb-client#readme)
