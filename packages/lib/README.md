# GTFS Viz rendering library

`@gtfs-viz/lib` contains route-path adapters, fan-code encoding, shaders, and deck.gl layer factories. The root entry point and `@gtfs-viz/lib/deckgl` expose the same rendering API.

There are no runtime dependencies, SQL installers, or DuckDB imports. Applications inject their own deck.gl `PathLayer` and shader merger:

```typescript
import { PathLayer } from "@deck.gl/layers"
import { _mergeShaders as mergeShaders } from "@deck.gl/core"
import { createRouteShapeLayer } from "@gtfs-viz/lib"

const { RouteShapeLayer } = createRouteShapeLayer({ PathLayer, mergeShaders })
const layer = new RouteShapeLayer({
  id: "routes",
  data: [{ route_id: "A", lons: [0, 0.001], lats: [0, 0.001] }],
  zoom: 15,
  getColor: [30, 100, 220],
  getWidth: 3,
  widthUnits: "pixels",
})
```

Records carrying `slots` or `bandCounts` are drawn as lanes beside each other, best with both and with `turnRadii`; raw records remain ordinary paths. `slots` counts lanes from the middle of the street, above zero to the left of the route. Records with both `slots` and `bundles` (from GTFS DuckDB 1.3.0) share one line per street, so their lanes stay exactly parallel. Each of these arrays needs as many values as `lons` and `lats`; one with a different number is ignored. For records without `bundles`, the values are averaged along the street, so that lanes stay smooth at every zoom level, and points that make no visible difference are left out. Two lane points in a row at the same place become one corner: the lane before it and the lane after it.

The built `fanCodes` have `FAN_CODE_SIZE` floats per vertex; write your own with `writeFanCode`. Lanes are joined with round turns when the layer has `jointRounded` and a `fanZoom` above 0. Lanes need a flat map: with `billboard` the layer draws ordinary paths, and it does not support `GlobeView`.

`placeRouteLabels` chooses where names go on these lines: on the route's own lane, along a straight piece of it, clear of each other and repeated along the line. Give it the layer's `fanZoom` and any other `fan…` props that you set there, and the labels it returned last time as `previous`, so that they stay in place while the map moves. For a deck.gl `TextLayer`, use a label's `position` and `angle`, and `routeLabelOffset` for `getPixelOffset`.

Database algorithms live in the separate [GTFS DuckDB](https://github.com/gabrielAHN/gtfs-duckdb) extension; `@gtfs-viz/duckdb-client` only downloads and loads it. Rendering imports formerly taken from that package's root or `/deckgl` entry point must move here; there is no compatibility re-export.

From the repository root:

```bash
yarn install --ignore-engines
yarn build:lib
yarn workspace @gtfs-viz/lib run test
yarn test
yarn build
yarn run check
```

The boundary test compiles the library into an isolated temporary package, checks its module imports and dependency declarations, and imports both public entry points in a fresh Node process without the database wrapper or DuckDB installed. The web regression tests exercise shader behavior, path conversion, and deck.gl tessellation.
