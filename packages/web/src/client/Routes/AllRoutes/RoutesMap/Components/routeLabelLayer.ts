import { WebMercatorViewport } from "@deck.gl/core"
import { TextLayer, _TextBackgroundLayer as TextBackgroundLayer } from "@deck.gl/layers"
import {
  placeRouteLabels,
  routeLabelOffset,
  type LaneView,
  type RouteLabel,
} from "@gtfs-viz/lib/deckgl"

/** Zoomed out further, names would cover most of the lines in a busy city center. */
export const ROUTE_LABEL_MIN_ZOOM = 14

const FONT_FAMILY = "system-ui, sans-serif"
const FONT_WEIGHT = 700
const TEXT_PX = 11
const PADDING_X = 5
const PADDING_Y = 2
const RADIUS_PX = 4
const LONGEST_NAME = 20
const DARK = [15, 23, 42]
const LIGHT = [255, 255, 255]

// Labels are chosen again when the zoom or the middle of the map has changed by this much. In between
// they move with the map.
const ZOOM_STEP = 0.25
const MOVE_PX = 128

/** deck.gl's background of a text, with round corners. */
class RoundedTextBackground extends (TextBackgroundLayer as any) {
  static layerName = "RoundedTextBackground"

  getShaders() {
    return {
      ...super.getShaders(),
      fs: `\
#define SHADER_NAME rounded-text-background-fragment-shader

precision highp float;

varying vec4 vFillColor;
varying vec4 vLineColor;
varying float vLineWidth;
varying vec2 uv;
varying vec2 dimensions;

void main(void) {
  geometry.uv = uv;
  vec2 corner = abs(uv - 0.5) * dimensions - 0.5 * dimensions + ${RADIUS_PX.toFixed(1)};
  float inside = ${RADIUS_PX.toFixed(1)} - length(max(corner, 0.0)) - min(max(corner.x, corner.y), 0.0);
  gl_FragColor = mix(vFillColor, vLineColor, smoothedge(inside, vLineWidth));
  gl_FragColor.a *= smoothedge(0.5, inside);
  DECKGL_FILTER_COLOR(gl_FragColor, geometry);
}
`,
    }
  }
}

// deck.gl draws one character after another, from left to right. Names would come out wrong in scripts
// that are written from right to left or join their letters, with characters that combine, and with
// emoji that are made of several ones. They have no label.
const NEEDS_SHAPING =
  /[\p{M}\p{Join_Control}\p{Regional_Indicator}\p{Emoji_Modifier}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Mongolian}]/u

const labelText = (row: any): string => {
  const text = String(row.route_name ?? "").trim() || String(row.route_id ?? "").trim()
  // A variation selector only asks for another form of the character before it, such as a color emoji.
  const name = Array.from(text.replace(/\p{Variation_Selector}/gu, "").normalize("NFC"))
  if (NEEDS_SHAPING.test(name.join(""))) return ""
  return name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1).join("")}…` : name.join("")
}

const widths = new Map<string, number>()
let measure: CanvasRenderingContext2D | null | undefined

const labelWidth = (text: string): number => {
  let width = widths.get(text)
  if (width === undefined) {
    measure ??= document.createElement("canvas").getContext("2d")
    if (measure) measure.font = `${FONT_WEIGHT} ${TEXT_PX}px ${FONT_FAMILY}`
    width = (measure?.measureText(text).width ?? text.length * TEXT_PX * 0.65) + 2 * PADDING_X
    widths.set(text, width)
  }
  return width
}

/** The view that labels are chosen for. It stays the same until the map has moved some way. */
export const routeLabelView = (viewState: any) => {
  // Never closer than the map is: zooming in moves labels apart, zooming out would push them together.
  const zoom = Math.floor(Number(viewState?.zoom) / ZOOM_STEP) * ZOOM_STEP
  if (!(zoom >= ROUTE_LABEL_MIN_ZOOM)) return null
  const step = (MOVE_PX * 360) / (512 * 2 ** zoom)
  // The same pixels are fewer degrees of latitude, the farther from the equator.
  const latitude = Number(viewState.latitude)
  const latitudeStep = step * Math.cos((Math.round(latitude) * Math.PI) / 180)
  return {
    zoom,
    longitude: Math.round(Number(viewState.longitude) / step) * step,
    latitude: Math.round(latitude / latitudeStep) * latitudeStep,
    // The map is never larger than the window. In steps, for while the window is being resized.
    width: Math.ceil(window.innerWidth / MOVE_PX) * MOVE_PX,
    height: Math.ceil(window.innerHeight / MOVE_PX) * MOVE_PX,
  }
}

export type PlacedRouteLabel = RouteLabel<any> & { route_id: unknown }

/** Chooses the labels of the routes in view. `previous` are the ones on the map now. */
export const chooseRouteLabels = ({
  rows,
  zoom,
  longitude,
  latitude,
  width,
  height,
  lanesAt,
  previous,
}: {
  rows: any[]
  zoom: number
  longitude: number
  latitude: number
  width: number
  height: number
  lanesAt: (zoom: number) => LaneView
  previous: PlacedRouteLabel[]
}): PlacedRouteLabel[] => {
  // The margin covers moves up to the next choice.
  const viewport = new WebMercatorViewport({
    width: width + 2 * MOVE_PX,
    height: height + 2 * MOVE_PX,
    zoom,
    longitude,
    latitude,
  })
  return placeRouteLabels<any>({
    rows,
    getKey: (row) => String(row.route_id),
    getText: labelText,
    getWidth: labelWidth,
    height: TEXT_PX + 2 * PADDING_Y,
    zoom,
    bounds: viewport.getBounds() as [number, number, number, number],
    lanes: lanesAt(zoom),
    closest: { zoom: zoom + ZOOM_STEP, lanes: lanesAt(zoom + ZOOM_STEP) },
    previous,
  }).map((label) => ({ ...label, route_id: label.row.route_id }))
}

// WCAG's relative luminance.
const luminance = (rgb: number[]): number => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Dark or white, whichever is easier to read on the color. */
export const readableOn = (rgb: number[]): number[] => {
  const on = luminance(rgb) + 0.05
  return on / (luminance(DARK) + 0.05) >= 1.05 / on ? DARK : LIGHT
}

/** Tags with the names of routes, in the color of the line and turned along it. */
export const createRouteLabelLayer = ({
  id,
  labels,
  zoom,
  lanes,
  getLineColor,
  pickable,
}: {
  id: string
  labels: PlacedRouteLabel[]
  zoom: number
  lanes: LaneView
  getLineColor: (row: any) => number[]
  pickable: boolean
}) =>
  new TextLayer<PlacedRouteLabel>({
    id,
    data: labels,
    characterSet: "auto",
    fontFamily: FONT_FAMILY,
    fontWeight: FONT_WEIGHT,
    getText: (label) => label.text,
    getPosition: (label) => label.position,
    getPixelOffset: (label) => routeLabelOffset(label, zoom, lanes),
    getAngle: (label) => label.angle,
    getSize: TEXT_PX,
    getColor: (label) => readableOn(getLineColor(label.row)) as [number, number, number],
    background: true,
    backgroundPadding: [PADDING_X, PADDING_Y],
    getBackgroundColor: (label) => getLineColor(label.row) as [number, number, number],
    getBorderColor: DARK as [number, number, number],
    getBorderWidth: 1,
    _subLayerProps: { background: { type: RoundedTextBackground } },
    updateTriggers: {
      getPixelOffset: [zoom, lanes.fanZoom, lanes.fanBundleRef, lanes.fanMaxPx],
      getColor: [getLineColor],
      getBackgroundColor: [getLineColor],
    },
    pickable,
  })
