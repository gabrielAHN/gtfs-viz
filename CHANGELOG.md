# Changelog

Notable changes to GTFS Viz: the web app, the docs site, `@gtfs-viz/duckdb-client` and `@gtfs-viz/lib`. GTFS Viz has no versions; it deploys from `main`, so each section is the date a change landed. Each section lists its changes under Added, Changed, Removed, Fixed and Security.

[GTFS Tools](https://github.com/gabrielAHN/gtfs-tools) has its own changelog.

## 2026-12-28

### Added

- Maps about one route, trip or shape have the other routes behind it, faint, with the same parallel lines and names as on the Routes map: the trip maps (also when you reroute a trip and in the trip form), the map of a Validation notice, the map where you draw or edit a route, and the shape comparison on the Export page. They have the switches of the Routes map in their legend, or above the maps on the Export page.
- **Route Labels** in the legend turns the names on the lines off. It is on by default.
- On the Routes map, with **Separate Route(s)** on, routes have their name on their line once you zoom in: a tag in the color of the line, turned along it and repeated every few hundred pixels. Where routes share a street, each name is on its own line and the names follow each other along the street. A click on a name selects the route; while a route is selected, only that one has its name. Names that the map cannot draw correctly, such as those in Arabic or Hebrew, are left out.
- `@gtfs-viz/lib`: `placeRouteLabels` chooses the places for such names, and `routeLabelOffset` moves one from the middle of the street to its route's lane.

### Changed

- **Separate Route(s)** is on by default. If the lanes of the feed are not laid out yet, which takes some seconds in a large one, the Routes map has the plain lines until all of the new ones are ready. The other maps have no other routes until then. The switches count for all maps until you reload the page.

### Fixed

- If the parallel lines of some routes could not be made, for example because memory was short, the Routes map tries again after a change of the filter or the switch. They stayed plain until you reloaded the page.
- With **Separate Route(s)** on, a route that was added after the parallel lines were made is on the Routes map too, with its plain line. It was missing.
- On the Routes and Trips maps, a line in a shared street keeps its lane up to its first and last point. It slid back to the middle of the street along its last segment.

## 2026-12-27

### Changed

- On the Routes and Trips maps, routes that share a street are evenly spaced parallel lines, in one order along the whole street, and turn corners together in round turns. Before, each route followed its own version of the street, so lines drifted apart, ran into each other and swapped sides in the middle of a block. Both directions of a wide avenue are one bundle. This needs GTFS DuckDB 1.3.0; with an older one the lines keep their old places.
- With GTFS DuckDB 1.3.0, the branches of a route have lines of their own while **Separate Route(s)** is on, as does the street of the other direction. Before, a route had one line then, along its longest variant: in Boston's feed, for example, the Red Line did not go to Ashmont, and Newburyport, Foxboro, Stoughton and New Bedford had no line.
- Where two routes have to cross, one line goes visibly over the other on the Routes map: each line is drawn with its own outline, instead of all outlines under all lines. In very large feeds, bus and ferry lines have no outline.
- `@gtfs-viz/lib`: a fan code is four floats per vertex (`FAN_CODE_SIZE`) instead of one, `encodeFanCode` returns them as an array, and `writeFanCode` writes them into one of yours. `FAN_CODE_RAW` is such an array too. The second argument of `encodeFanCode` is now how many meters a lane may be from the middle of the street, not a turn radius that merges lanes below 20. Records can carry `bundles`.

### Fixed

- Also with an older GTFS DuckDB, routes that share a street draw as smooth lines at every zoom level. At medium zooms their lanes jumped sideways every few dozen meters, wherever the number of routes on the street changed. The lines also have far fewer points, so the map has less to draw.

## 2026-12-22

### Changed

- The web app and the docs are static files on Railway's CDN, served from the location nearest to you instead of one server in the eastern US. The browser downloads DuckDB compressed and unpacks it.

## 2026-12-20

### Added

- Selecting a notice on the Validation page shows a preview under its row: the warning (its severity, title and a one-line description), an **Open** link to the page that shows the notice, and what the notice is about, one view at a time behind tabs: **Table**, the feed rows with the fields at fault marked; **Calendar**, a calendar notice's service with the field at fault marked; **Map**, when the notice has a place. A notice no page shows says why: what a notice about no row is about (such as an unknown column), a file left out of the import, or no page at all (such as a shape no trip uses). Each notice table shows one preview at a time, by mouse or keyboard.
- A selection's validation section (**Validation: N warnings**) is collapsed and lists its notices one line each: the severity icon, the title and a one-line description, with **See on the Validation page**. The page itself marks what a notice is about (its rows, its calendar, its place). The page an **Open** link opens keeps the section closed and lists that notice first; when an edit's save no longer finds it, it stays listed, marked fixed.

### Changed

- The header's **Menu** button is now a file button with the loaded feed's name (cut with an ellipsis when long, the whole name on hover) and a menu with **Import**, **Export** and **Validation** with its count. It shows **Edited** once the feed has edits. On phones it sits beside the ☰ button, whose sheet holds the pages (with **Edits** and **Export edited feed** once the feed has edits) and the GitHub, Docs and theme buttons.
- A notice's **See on the Validation page** opens the whole report on the Validation page, not only the notices about the selection, with that notice's preview open under its row, scrolled into view and focused. **See all on the Validation page** still lists only the notices about the selection.
- On the stops, stations and station parts maps, the selection's validation status scrolls with its fields, so a long status no longer squeezes them.

### Removed

- The **Open** column and the **Map** button of the Validation page's notice tables: the **Open** link is in the notice's preview, and the page it opens shows the notice on its own map or table.

### Fixed

- The first and last date of a service made only of `calendar_dates.txt` come from its valid dates. A value that is no GTFS date, such as 2026-13-01 or 2026-12-25, is never one of them; the list of dates shows it as written in the feed, marked.
- In the gtfs-tools dashboard the file button names the feed gtfs-tools imported, such as `bart-ok.zip`, not `feed.zip`, the name of the copy gtfs-tools serves it from.

## 2026-12-10

### Added

- The landing page has a three-way switch: **Import + validate** (the default), **Import** or **Validate**. It applies to the next feed you upload or open from the examples, and goes back to **Import + validate** when the page is opened again. **Validate** imports nothing: the report opens in a dialog and you stay on the landing page. **Import** imports the feed without a report; the Validation page can validate it later.
- Validation notices about a place (a section of a trip, two stops, a stop and its shape, or shape points) have a **Map** button next to **Open**. It opens a map under the row, like the Edits page's preview: for `fast_travel_between_far_stops`, for example, the trip with the section between the two stops highlighted. Without `stop_times.txt` the map joins the two stops with a straight line and says so. Each notice table shows one map at a time.
- A feed can be opened from a link: paste a link to a GTFS zip in the import field and press **Load URL**. The browser downloads it, and it goes through the same switch, memory prompt and validation as a chosen file. When the download fails the bar says why: the server does not allow downloads from other sites (download the zip and use **Choose file**), an http link from an https page, the HTTP status, a network error, or a file that is not a zip. A link with a user name or password, and an http link on the https site, are refused before anything is downloaded, and a download stops at 1 GB (a larger feed is for gtfs-tools). The name shown while it downloads comes from the link's path only, never its query string (where signed links keep their keys).
- The import field is larger (48 px, 16 px text) and grows downward to show the whole link you paste, up to six lines; the rows under it move down while the title stays put. Its button stays 48 px tall in the field's top-right corner as the field grows, one focus ring goes around the field and its button, and **Clear URL** is a 32 px target that the text never runs under.
- The route's **Service** tab shows the selected service's calendar under its banner: start and end date, the days it runs, and its added and removed exception dates (more than six fold behind **Show dates**). A service made only of `calendar_dates.txt` shows its first and last date and says so.
- A notice about two trips (`duplicate_trips`, `block_trips_with_overlapping_stop_times`) opens the trips view comparing both. When both name the same trip id, it opens that trip and says the id is duplicated; when `stop_times.txt` was not imported, it opens the first trip and says the trips cannot be compared.

### Changed

- The landing page is smaller and shorter: a compact title and one import field with one button: **Choose file** while the field is empty, **Load URL** once it holds a link (**Clear URL** empties it). The three-way switch and an **Examples** menu sit under it, and the GitHub, Docs and theme buttons sit under those, not in the corner. A zip can be dropped anywhere on the page, but not while a dialog is open. When storage is unavailable, a one-line note with **Retry storage** says so. The **Browser memory limit** prompt has one row per file with its size, the two estimates as short chips (such as "GTFS Viz 856 MB / 4.3 GB · fits"), and the files each one needs and the features a left-out file turns off under **Details**; with the Paris example it is about 40% shorter. The progress, done and error states are single compact cards, and an error's full message is under **Details**.
- The **Browser memory limit** prompt behaves like a dialog: focus moves into it when it opens, Tab stays inside it, Escape cancels like **Cancel**, and focus returns to the upload area afterwards.
- The import's own data check reads "Checking data…" rather than "Validating data…", so an **Import** run does not look like it validates.
- The docs site has a tab for each project (GTFS Viz, GTFS Tools, GTFS DuckDB) plus AI agents and Roadmap; a sidebar with only the current product's pages, all expanded; an "On this page" list that follows the scroll; and a search over page titles, sections and function names (press `/` or Cmd/Ctrl-K). Cards, menu items and the links in a validation status no longer change colour on hover, so their text stays readable in both themes. The sidebar lists only the latest three releases, plus the one you are reading, and **All releases (N)**; the releases page lists every release, newest first, grouped by minor version, and each release page links to the older and newer one.
- The prompt for a feed that may not fit the browser's memory is now **Browser memory limit**, with two columns of file checkboxes: **GTFS Viz** (the files imported) and **Validation** (the files validated). Each column gives an estimate of whether its files fit; the Validation column estimates whether there is enough memory to run the validation report. You can validate files the viewer leaves out, and an empty column means no import or no validation. It appears only when the work you chose does not fit. **Recommended** ticks the files that fit; in the Validation column it starts from every file and leaves out `stop_times.txt`, then `shapes.txt`, `trips.txt` and so on, until the estimate fits. The start button says **Import + validate**, **Import** or **Validate**. The Validation page lists files that were not validated as "Not validated (left out of the validation)", and the recheck on save uses the files that were both validated and imported. Notices that need a file that was validated but not imported cannot be rechecked: after an edit they stay in the report, which says they may be out of date.
- Whether the browser can validate a feed now comes from an estimate measured on real feeds (from the sizes of its files, with `stop_times.txt` and `shapes.txt` together counting most), in place of the 500 MB limit on `stop_times.txt`. A device that reports less memory lowers the estimate's budget. A feed over it is not validated in the browser, and the report names `gtfs-tools validate`. The estimate was measured with a development build of GTFS DuckDB and is to be measured again with the release.
- On the Validation page the **Open** link is the first column of each notice table, and the columns use the names GTFS Viz's tables use, such as Stop ID 1, Trip ID A, Departure 1 and Speed (km/h); the validator's field name shows on hover. The downloaded JSON and CSV keep the validator's names.
- The gtfs-tools dashboard has no import prompt and no browser memory limit.
- The docs' AI agents page has a **Validate** category: validating a feed with gtfs-tools, then the command that shows the data a notice is about.

### Fixed

- An **Open** link on the Validation page opens the view that shows the problem and outlines the data at fault: a trip's **Timetable** for its stop times (the rows), its **Map** for its shape (the stops or shape points), the trip summary or route **Info** for a field, and the **Service** tab's calendar for a calendar notice (for an expired calendar, its end date; for a gap in service, the gap and the removed dates inside it). A calendar notice about a service no trip uses opens that service on its own, even in a feed with no `trips.txt` (whose calendar files are now imported on their own), and a date the calendar cannot read is shown as written in the feed; a notice about a stop time at a station or entrance opens that stop time's trip, and a route field route **Info** does not list, such as **Continuous Pickup**, is shown with the value from `routes.txt`. Outlined rows keep their colours on hover. Before, an expired calendar opened the service with no dates on screen, and a stop too far from its shape opened the timetable with nothing marked.
- Every **Open** link on the Validation page lands on a view whose validation status lists that notice, opened on arrival with the notice first, even when the subject has more than ten. The services tab and the pathways flow view now have a validation status, a trip's status lists its shape's notices, and a platform's or parent stop's status lists the notices of the boarding areas and stops shown through it. A service link, for example, used to open the service with no notice shown.
- A stop whose parent is a stop rather than a station has no **Open** link, because no view lists it; the link used to open the stops map with nothing selected. A shape's link says it opens a trip that uses the shape.

## 2026-12-09

### Changed

- When a feed is too large for the browser, such as the Paris example, the **Browser import limit** prompt now comes before validation, and only the files you leave ticked are validated and then imported. Files you untick are treated as absent: notices that only say they are missing are left out, and the report and the Validation page list them as "Not validated (left out of the import)". **Validate again** and the recheck on save use the same files. The Paris example, with the recommended files (all but `stop_times.txt`), now validates in about 30 seconds and imports.
- A notice about a pathway location (`pathway_unreachable_location`, `pathway_dangling_generic_node`) opens the station's pathways view with that location selected, rather than the parts map. Without `pathways.txt` it still opens the parts map.
- **Export** leaves out the files that were left out of the import, and Edits & Export lists them.

### Fixed

- An import with files left out (any file but `stops.txt`) no longer fails: the left-out files' tables are created empty. Views whose data was left out are disabled or empty; without `stop_times.txt` the **Stops** tab is disabled, as it lists stops with stop times.
- When an import runs out of memory and you choose fewer files, those files are validated again and the report matches what was imported.
- `bidirectional_exit_gate` notices have an **Open** link to the pathway.
- A boarding area's notice selects its platform on the parts map, and the row says so. A pathway that ends at a station, which the pathways view does not draw, opens the station's pathways view, and the row says why the pathway is not selected.
- **Open** links no longer break or reset the app when a file was left out of the import; there is no link into a view whose data was not imported.
- **Validate again** passes a large feed to the validator as Blobs instead of copying it into DuckDB-WASM's memory. On the Paris example it can still run out of browser memory.

## 2026-12-08

### Added

- Every feed you upload or open from Example Datasets in the browser is validated before it is imported, behind one progress bar. GTFS DuckDB runs the MobilityData validator's rules for the eight files the app imports in a DuckDB-WASM database of its own, which is closed before the import starts: it never changes the imported dataset, and the memory it used is freed. **Skip validation** imports the feed without a report, and **Cancel** stops both.
- The **Validation** page shows the counts by severity and the notices by code. Each code opens to its rows, 25 at a time, and each row has an **Open** link to the view that best shows it: a station's page, the station's parts map with the platform or entrance selected, the stops map, the trips table, a route's page, the route's service view or the station's pathways. The page downloads the report as JSON (the shape gtfs-tools writes) and the notices as CSV, and keeps the report when the page is reloaded.
- A selected stop, station (with its parts and pathways), station part, trip or route shows its validation result: no issues, or its counts and notices, with links to them on the Validation page.
- Saving an edit rechecks the parts of the feed the edit can change, such as a moved stop's neighbours, its parent station and the trips that serve it, and updates the report; the save shows **Checking…** meanwhile. The recheck validates a small feed built from the edited data and gives the same notices as validating the whole edited feed. New or changed notices it finds are marked **Edited**; the ones it finds again unchanged stay as they were. Notices about a trip's stop times, a shape's points or a service's dates are matched by the row's stop sequence and stop, point sequence or date. The exception is notices that name their trip, shape or service in their own fields and differ only in their row numbers, such as two stop times of one trip with the same pickup and drop-off window: when an edit changes how many there are, all of them are marked **Edited**, and when an edit moves one of them, or a single such notice, to another row, that notice stays as it was, with its old row number. A recheck that cannot run never fails the save. The report then says it may be out of date, and **Validate again** on the Validation page validates the whole edited feed.
- When a zip fails to import (the import or table creation fails, the browser runs out of memory, it has no `stops.txt`, or it has no stations, stops or routes), the report of the validation that ran before the import opens by itself with the reason; **View validation report** opens it again.
- If the browser tab stops while validating (it ran out of memory), the page that opens next shows that in the validation report, with the `gtfs-tools validate` command.
- A feed whose `stop_times.txt` is over 500 MB is imported without validation when that file is imported; the report says so and names `gtfs-tools validate` instead, as it does when the browser runs out of memory. Validation needs GTFS DuckDB 1.1.0 or later. The gtfs-tools dashboard does not validate.
- Once the feed has edits, an **Edits** tab appears next to **Stops**. It opens Edits & Export, and its download button saves the whole edited feed as one zip, `gtfs-edited.zip`.
- **Menu** → **Export** saves the loaded feed as one zip, `gtfs.zip`, when it has no edits, and opens Edits & Export when it has. Both zips are rebuilt from the app's tables and hold the files it imports: `stops.txt`, `routes.txt`, `trips.txt` and `stop_times.txt`, plus `pathways.txt`, `calendar.txt`, `calendar_dates.txt` and `shapes.txt` when they have rows. The feed's other files, such as `agency.txt`, are not in them.
- The docs' Web app page explains validation (the Validation page, each selection's result and the recheck on save), the **Edits** tab and the two zips.
- The docs cover GTFS DuckDB's validation functions (`gtfs_validate`, `gtfs_validate_sql` and `gtfs_validation_rules`, in a Validation group) and gtfs-tools' `validate` command, and list the GTFS DuckDB 1.1.0 and gtfs-tools 1.6.0 releases.

### Changed

- The header is one slim row: the Routes, Trips, Stations and Stops tabs, the GitHub and Docs links, the theme switcher and a **Menu** with Import, Export and Validation. Only the Validation item shows the validation count; the Menu button (☰ below 768 px) shows **Edited** when the feed has edits. From 768 to 1023 px wide the tabs show only their icons, with tooltips, and below 768 px the side sheet lists the same items.

### Fixed

- The MBTA, Chicago CTA and Budapest example datasets import instead of running out of memory. The importer hands each file to DuckDB as a Blob that DuckDB reads in slices, rather than copying the whole file into DuckDB-WASM's memory first, and the app's DuckDB memory limit is 3000 MB instead of 1600 MB.
- The route service view selects the service named in its link.
- Exporting after editing a trip or a calendar no longer fails.
- An export no longer fails when the app runs another query while it writes a file: each file is now written in one step that other queries wait for.
- Edited trips keep their short name, block and accessibility columns. Edited stops keep `location_type`, `wheelchair_boarding` and their other columns in the export.
- Route colours are saved the GTFS way: six hex digits, without `#`.
- Deleting a trip, service, route, stop or station takes the rows that name it with it: a trip's stop times, a route's or service's trips with their stop times, a service's calendar and calendar dates, a stop's pathways, and a station's platforms and entrances with their pathways. Stop times that name a deleted stop or platform stay, as before, and validation reports them as `foreign_key_violation` errors.
- A station page's **Parts** tab opens that station's parts instead of Not Found, and its **Info** tab loads.

## 2026-11-06

### Changed

- The docs' GTFS Tools releases link only to gtfs-tools pull requests and releases, and their highlights are labelled with the gtfs-tools CHANGELOG categories.
- Old GTFS Viz release pages (`/docs/gtfs-viz/releases/…`) open the GTFS Viz page.
- Every section of this changelog uses the same categories.

## 2026-11-05

### Changed

- GTFS Viz has no versions: no `version` in the root, web or docs `package.json`, no release workflow and no tags. It deploys from `main`, and this changelog is dated.
- yarn 1 ignores a workspace without a version, so the web app and the docs are no longer yarn workspaces. Their dependencies move to the root `package.json`, and the root scripts run them. `@gtfs-viz/duckdb-client` and `@gtfs-viz/lib` stay workspaces at version `0.0.0`, which yarn needs to link them.
- `dashboard-manifest.json` is `{name, commit, cliApi: 1}`: the commit identifies the dashboard build, and there is no `version`. CI checks the new shape.
- The docs list the gtfs-tools releases under GTFS Tools. GTFS Viz has no releases page.
- The docs describe gtfs-tools only by its current name.

## 2026-11-04

### Added

- `yarn build:dashboard` builds the web app as the gtfs-tools dashboard into `packages/web/dist` and writes `dashboard-manifest.json` next to it. gtfs-tools runs this build in its submodule, so its dashboard works offline.

### Changed

- This repository keeps the web app, the docs and `@gtfs-viz/duckdb-client`. [gtfs-tools](https://github.com/gabrielAHN/gtfs-tools) has its own repository and builds its dashboard from this one as a git submodule.
- The docs gain GTFS Tools pages and an agent skill page; older links open the new pages.
- The browser import limit prompt and import errors point to gtfs-tools for full imports. The app links to the public docs site, so Docs links also work from the gtfs-tools dashboard.
- The extension integration job in CI runs on the DuckDB v2.0.0 command-line shell, which its native harness drives through `@gtfs-viz/duckdb-client`.
- CI runs `yarn build:dashboard` on every pull request and checks its manifest.

## 2026-09-29

### Added

- GTFS Tools docs with project pages, the function reference, agent skill categories, releases and upcoming features, each page also as markdown.
- A Docs button in the header, intro and footer.
- The light or dark theme is shared between the app and the docs.
- `yarn preview:deploy` runs the deploy build locally.

### Changed

- The app loads the separate [GTFS DuckDB](https://github.com/gabrielAHN/gtfs-duckdb) extension instead of bundling the SQL toolbox; `@gtfs-viz/duckdb-client` installs and loads it, and rendering lives in `@gtfs-viz/lib`.
- The web app imports feeds with the extension's `gtfs_import` pragma.
- One deployment serves the app, the docs at `/docs/` and the GTFS DuckDB browser build at `/extensions/`.
- An unconfigured extension repository shows an actionable error, with no silent fallback.
- GitHub Actions build, check and test every change and run the integration suite against the latest GTFS DuckDB build.

### Fixed

- Reopening a browser session loads the extension instead of rebuilding the dataset.
- Opening the stations table before selecting a row no longer crashes.
- The import page is centered on small screens.

## 2026-09-16

### Added

- Overlapping routes render as parallel bands, with stable lane assignment through shared corridors, and a **Separate Route(s)** map toggle.
- Compared trips render in lanes using their GTFS shape geometry, with a stop-to-stop fallback.
- Route bands are built on demand with the DuckDB corridor macros.
- The reusable deck.gl route-shape layer ships from `@gtfs-viz/lib/deckgl`.

### Changed

- Corridor processing is faster and uses less peak memory, persisted band data is smaller, route cleanup is deferred from import, and large feeds load with persistent storage and a controlled in-memory fallback.
- Builds need Node 22, and the native test harnesses need the DuckDB command-line shell with the `spatial` extension.

## 2026-08-24

### Added

- Trip rerouting: replace a section of a trip with another route's stop pattern between shared boundary stations, with replacement times fitted to the trip.
- Timetable and map previews that highlight possible and completed reroutes.
- Edits & Export review of reroutes, skipped stops, schedule changes, service changes and combined edits, in table and map comparison views, with per-category revert.
- Table pagination is kept in the URL.
- The selected trip and the reroute form state are kept in the URL.

### Changed

- Reroute candidates come from shared DuckDB macros with a five-minute query cache, instead of large web-side queries.
- Browser DuckDB sessions use one thread, a 2 GB memory cap and no insertion-order preservation.
- Applying a reroute uses the shared form-processing overlay and returns to the edited trip.

## 2026-07-22

### Added

- Compare up to 5 trips side by side in timetable, timeline and map views.
- Edit a trip's stop times: add, remove, reorder and retime stops, with undo and redo, in every view.
- Export stop times grouped by service, with a side-by-side diff for each trip.

### Fixed

- "Constructor Map requires 'new'" and react-map-gl `useImperativeHandle` crashes.
- A `useDuckDB` null crash on route pages.
- The edit timetable keeps showing every row after a reorder.

## 2026-06-15

### Added

- Route map and table with type and name filters, and editing from popups.
- Route shape editor: draw, drag, insert and delete points, with undo and reset.
- Trip comparison of up to 5 trips in a table or a service diagram.
- Route export with shape change detection and comparison mini-maps.
- Import file recommendations within the browser's memory budget.

### Changed

- All map zoom comes from the DuckDB `fit_zoom` macro.
- Large feeds load one shape per route, downsampled, and route shapes load per selected route.

## 2026-05-01

### Added

- Stop popups: stop info opens the map on the stop with its popup open.
- New platforms in Export open the pathway flow with the station selected.
- The stops section of Export turns on when a new platform is added.

### Changed

- Code-split web build: the flow editor and the export page load lazily, cutting the main bundle from 1,036 kB to 449 kB.
- The GTFS SQL becomes a DuckDB extension package shared by the web app.
- The Railway deploy builds only the SQL package and the web app, on Node 22.12.

### Security

- Web editing functions format SQL values instead of interpolating raw strings.

## 2026-04-03

### Added

- Pathways Flow with nested Column and Radial views.
- Rebuilt pathways editor with shared node, edge and orphan selection popups.
- Inline pathway connection forms, including orphan connection repair from the flow canvas.
- From Nodes and To Nodes filters across Pathways Flow, Map and Table.
- Export of pathway edits and new connections.

### Changed

- Stable canvas placement and viewport during flow edits.
- Pathways Table separates timed and untimed connections, filters by wheelchair access and deep-links to the flow.
- Pathways Map filtering follows the pathway graph through intermediate nodes.

## 2026-02-19

### Added

- Station and stop maps on DuckDB-WASM, pathway visualization and station editing.
- Export of edited GTFS files.
- Editing with form validation, and pathfinding between station parts.
- TanStack Router with file-based routing.
- Docker deployment with Caddy, configured for Railway.

## 2024-02-16

### Added

- Upgrade stops to stations and downgrade stations to stops, with type and coordinate validation, automatic detaching of child stops and navigation to the result.
- Export change indicators (new, deleted, downgraded, detached), inline comparison with original values, highlighted changed fields, a parent station column and links back to the edited item.

### Changed

- The stops view shows only stops and stops of unknown type, excluding stations, platforms and entrances, consistently across dropdowns and data views.
- Form inputs are disabled while a change is saving.
- Routing uses TanStack Router, the DuckDB hooks move to `src/lib/duckdb`, and the Vite and TypeScript configuration is updated.
- Comments are removed across the codebase, except IMPORTANT, WARNING and NOTE.
- The README describes the project, features and tech stack, and a short DEPLOYMENT.md explains the deploy.
- Railway deploys from one `railpack.json`, with a `/health` check (100 s timeout), restart on failure (up to 3 retries), long-term asset caching, security headers and gzip.

### Fixed

- GTFS imports handle CSV files missing optional columns (`parent_station`, `location_type`, `wheelchair_boarding`) and validate the CSV structure first.
- Edits validate coordinates first, so they no longer fail on NOT NULL constraints; a downgrade clears its children's parent station, and every edit records its status.

## 2024-01-15

### Added

- GitHub funding configuration and sponsorship options.

## 2023-12-01

### Added

- Browser-based GTFS processing with DuckDB-WASM.
- Interactive maps with deck.gl, and table and map views of stations and stops.
- Station parts (entrances, exits, platforms, pathways), pathway visualization and pathfinding.
- Station and stop editing with forms, and export of the edited data as GTFS.

### Changed

- The app is rewritten with React, TypeScript, DuckDB-WASM, deck.gl, TanStack Query and shadcn/ui.

## 2023-06-01

### Added

- First release of GTFS Viz, with basic GTFS visualization.
