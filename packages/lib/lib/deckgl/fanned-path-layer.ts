import { FAN_CODE_GAP_STEP, FAN_CODE_RAW, FAN_CODE_SIZE } from "./fan-code.js"

/** Pieces in each half of a round turn. */
export const TURN_STEPS = 4

/** deck.gl's own shape of a path segment: a quad and two corners. */
const SHARP_SEGMENT = {
  indices: [0, 1, 2, 1, 4, 2, 1, 3, 4, 3, 5, 4],
  positions: [0, 0, 0, -1, 0, 1, 1, -1, 1, 1, 1, 0],
}

/**
 * A segment with half a turn at either end. `x` is the end, and `y` is the side of the line (its
 * sign) and the step in the turn: 2 in the middle of the turn, up to 2 + TURN_STEPS on the segment.
 */
const ROUND_SEGMENT = (() => {
  const indices: number[] = []
  const positions: number[] = []
  for (let i = 0; i < 2 * (TURN_STEPS + 1); i++) {
    const step = 2 + Math.min(i, 2 * TURN_STEPS + 1 - i)
    const end = i > TURN_STEPS ? 1 : 0
    positions.push(end, -step, end, step)
    if (i > 0) indices.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i)
  }
  return { indices, positions }
})()

const segmentGeometry = ({ indices, positions }: { indices: number[]; positions: number[] }) => ({
  drawMode: 4,
  attributes: {
    indices: new Uint16Array(indices),
    positions: { value: new Float32Array(positions), size: 2 },
  },
  getVertexCount: () => indices.length,
})

// The parts between marks use plain numbers only, so that the tests can run them as JavaScript.
// Lengths are in units of the whole map at zoom 0, where a pixel can be under a millionth: never
// compare one with a fixed small number.
export const FAN_SHADER_INJECT = {
  "vs:#decl": `
attribute vec4 instanceFanStart;
attribute vec4 instanceFanEnd;
uniform float fanZoom;
uniform float fanZoomBase;
uniform float fanZoomSpread;
uniform float fanGapSpread;
uniform float fanBundleRef;
uniform float fanMaxPx;
uniform float trunkGain;
`,
  "vs:#main-end": `
if (!billboard) {
  vec4 fanCode = isEnd > 0.5 ? instanceFanEnd : instanceFanStart;
  // <lane>
  float gap = floor(fanCode.z / ${FAN_CODE_GAP_STEP.toFixed(1)});
  float routes = fanCode.z - gap * ${FAN_CODE_GAP_STEP.toFixed(1)};
  float halfLanes = (routes - 1.0) * 0.5;

  // How far the bundle is open at this zoom. Wide bundles open later.
  float crowd = clamp((log2(max(routes, 2.0)) - 1.0) / 4.0, 0.0, 1.0);
  float fanStart = fanZoomBase + fanZoomSpread * fanBundleRef * crowd;
  float fanOpen = fanStart + 0.75;
  float opened = smoothstep(fanStart, fanOpen, fanZoom);
  // Pairs open straight to the full gap, wider bundles stop at the compact gap first.
  float widenFrom = mix(fanStart, fanOpen, min(1.0, crowd * 4.0));
  float widened = smoothstep(widenFrom, fanOpen + fanGapSpread * crowd, fanZoom);
  float compact = 3.0;
  float fit = min(1.0, fanMaxPx / max(halfLanes * gap, 0.001));
  float laneGap = max(compact, mix(compact, gap, widened) * fit);

  // A bundle opens from the middle: lanes past the reach wait at its edge, so the open ones keep a
  // full gap. The edge is soft, or a lane would bend where it comes free. Spreading every lane at
  // once would draw wide bundles as solid bars on the way.
  float openLanes = max(halfLanes, 0.5) * opened / sqrt(max(1.0 - opened * opened, 0.000001));
  float open4 = openLanes * openLanes * openLanes * openLanes;
  float before4 = fanCode.x * fanCode.x * fanCode.x * fanCode.x;
  float after4 = fanCode.y * fanCode.y * fanCode.y * fanCode.y;
  float laneSize = project_pixel_size(laneGap);
  float before = fanCode.x * laneSize * openLanes / max(sqrt(sqrt(open4 + before4)), 0.0001);
  float after = fanCode.y * laneSize * openLanes / max(sqrt(sqrt(open4 + after4)), 0.0001);

  // A lane also ends where it would fold over itself in a tight turn.
  float reach = min(openLanes * laneSize, project_size(fanCode.w));
  before = clamp(before, -reach, reach);
  after = clamp(after, -reach, reach);

  // The directions into and out of this vertex. At the ends of a path there is only one.
  bool pathStart = isEnd < 0.5 && (instanceTypes == 1.0 || instanceTypes == 3.0);
  bool pathEnd = isEnd > 0.5 && (instanceTypes == 2.0 || instanceTypes == 3.0);
  float inX = currPosition.x - prevPosition.x;
  float inY = currPosition.y - prevPosition.y;
  float outX = nextPosition.x - currPosition.x;
  float outY = nextPosition.y - currPosition.y;
  float inLength = pathStart ? 0.0 : sqrt(inX * inX + inY * inY);
  float outLength = pathEnd ? 0.0 : sqrt(outX * outX + outY * outY);
  if (inLength > 0.0) { inX /= inLength; inY /= inLength; }
  if (outLength > 0.0) { outX /= outLength; outY /= outLength; }
  if (inLength <= 0.0) { inX = outX; inY = outY; before = after; }
  if (outLength <= 0.0) { outX = inX; outY = inY; after = before; }

  // Where the lane before the vertex meets the lane after it. If the route turns back they do not
  // meet nearby, and the vertex is halfway between their ends.
  // At the ends there is no turn. Its sine would be a rounding error there, and take the lane away.
  bool noTurn = inLength <= 0.0 || outLength <= 0.0;
  float turnCos = noTurn ? 1.0 : inX * outX + inY * outY;
  float turnSin = noTurn ? 0.0 : inX * outY - inY * outX;
  float sumPart = turnCos > -0.75 ? 0.5 * (before + after) / (1.0 + turnCos) : 0.25 * (before + after);
  float differencePart = 0.25 * (after - before);
  if (turnCos > -0.75) {
    differencePart = abs(turnSin) > 0.3 ? 0.5 * (after - before) / (1.0 - turnCos) : 0.0;
  }
  // That point lies along the segments too, the farther the flatter the turn. A lane that changes sides
  // there may use half of each segment, or it would run back past the next vertex.
  float sumAlong = sumPart * turnSin;
  float sumMost = min(inLength, outLength);
  if (sumAlong > sumMost) { sumPart *= sumMost / sumAlong; sumAlong = sumMost; }
  float differenceAlong = differencePart * turnSin;
  float differenceKept = clamp(
    differenceAlong,
    -max(0.5 * outLength - sumAlong, 0.0),
    max(0.5 * inLength - sumAlong, 0.0)
  );
  if (differenceKept != differenceAlong) { differencePart *= differenceKept / differenceAlong; }
  float lateralX = -sumPart * (inY + outY) - differencePart * (outY - inY);
  float lateralY = sumPart * (inX + outX) + differencePart * (outX - inX);

  // Merged bundles are drawn as one thicker line, and lanes get thinner where their gap is small.
  float trunkScale = 1.0 + trunkGain * min(routes - 1.0, 5.0);
  float laneScale = mix(0.6, 1.0, clamp((laneGap - compact) / max(gap - compact, 0.001), 0.0, 1.0));
  laneScale = mix(1.0, laneScale, min(1.0, routes - 1.0));
  float widthScale = mix(trunkScale, laneScale, smoothstep(0.1, 0.7, openLanes));
  // </lane>
  vec2 lateral = vec2(lateralX, lateralY);
  if (abs(positions.y) < 1.5) {
    lateral += (geometry.position.xy - currPosition.xy) * widthScale;
  } else {
    float halfWidth = width.x * widthScale * step(instanceTypes, 3.5);
    float edge = positions.y < 0.0 ? -1.0 : 1.0;
    float turned = 1.0 - (abs(positions.y) - 2.0) / ${TURN_STEPS.toFixed(1)};
    // The point beyond the other end of the segment.
    vec3 beyondPosition = project_position(
      mix(instanceRightPositions, instanceLeftPositions, isEnd),
      mix(instanceRightPositions64Low, instanceLeftPositions64Low, isEnd)
    );
    // <turn>
    // Lanes that turn together share the centre of the turn, so that the gap between them stays the
    // same. Each of the two segments that meet at a vertex draws the half of the turn on its side.
    float leftwards = turnSin < 0.0 ? -1.0 : 1.0;
    float tanHalf = turnCos > 0.0
      ? abs(turnSin) / (1.0 + turnCos)
      : (1.0 - turnCos) / max(abs(turnSin), 0.001);
    float nest = turnCos > -0.75 ? min(reach, min(halfLanes, 3.0) * laneSize) : 0.0;
    float radius = max(project_pixel_size(8.0), halfWidth)
      + clamp(nest - 0.5 * leftwards * (before + after), 0.0, 2.0 * nest);

    // What the turn takes of each segment: up to half of it, and little where the route turns back.
    float spaceBefore = 0.5 * inLength + lateralX * inX + lateralY * inY;
    float spaceAfter = 0.5 * outLength - lateralX * outX - lateralY * outY;
    float taken = min(
      radius * min(tanHalf, 3.5 / max(tanHalf, 0.001)),
      max(min(spaceBefore, spaceAfter), 0.0)
    );
    radius = taken / max(tanHalf, 0.001);

    // Past the middle of the segment, the lane at its other end leaves less of it than that. Then this
    // half of the turn is shorter, but still meets the other one.
    float onwards = isEnd > 0.5 ? 1.0 : -1.0;
    float segment = isEnd > 0.5 ? inLength : outLength;
    float alongX = isEnd > 0.5 ? inX : outX;
    float alongY = isEnd > 0.5 ? inY : outY;
    float farX = onwards * ((isEnd > 0.5 ? prevPosition.x : nextPosition.x) - beyondPosition.x);
    float farY = onwards * ((isEnd > 0.5 ? prevPosition.y : nextPosition.y) - beyondPosition.y);
    float farLength = sqrt(farX * farX + farY * farY);
    if (farLength > 0.0) { farX /= farLength; farY /= farLength; }
    float farCos = farX * alongX + farY * alongY;
    float farSin = onwards * (farX * alongY - farY * alongX);
    float farAlong = (isEnd > 0.5 ? before : after) * farSin / (farCos > -0.75 ? 1.0 + farCos : 2.0);
    bool farIsEnd = instanceTypes == 3.0 || instanceTypes == (isEnd > 0.5 ? 1.0 : 2.0);
    float farPast = farIsEnd ? 0.0 : max(min(farAlong, min(segment, farLength)) - 0.5 * segment, 0.0);
    float left = (isEnd > 0.5 ? spaceBefore : spaceAfter) - farPast;

    // From the point where the segment ends and the turn starts, along the segment and across it.
    float halfTurn = 0.5 * atan(abs(turnSin), turnCos);
    float angle = halfTurn * turned;
    float curve = radius * sin(halfTurn);
    float middle = taken - curve;
    float squeezed = curve > 0.0 ? clamp((left - middle) / curve, 0.0, 1.0) : 1.0;
    float along = -onwards * (middle + (curve - radius * sin(angle)) * squeezed
      + leftwards * edge * halfWidth * sin(angle));
    float across = leftwards * radius * (1.0 - cos(angle)) + edge * halfWidth * cos(angle);
    if (pathStart || pathEnd) {
      float cap = 1.5708 * turned * capType;
      along = onwards * halfWidth * sin(cap);
      across = edge * halfWidth * cos(cap);
    }
    float turnX = alongX * along - alongY * across;
    float turnY = alongY * along + alongX * across;
    // </turn>
    lateral += vec2(turnX, turnY);
    float widthUnit = width.x > 0.0 ? width.x : 1.0;
    vPathLength = segment / widthUnit;
    vPathPosition = vec2(
      edge,
      dot(lateral, vec2(alongX, alongY)) / widthUnit + vPathLength * isEnd
    );
    vCornerOffset = vec2(0.0);
    geometry.uv = vPathPosition;
  }
  geometry.position = vec4(currPosition.xy + lateral, 0.0, 1.0);
  gl_Position = project_common_position_to_clipspace(geometry.position);
}
`,
}

export type FanLayerProps<DataT = unknown> = {
  fanZoom?: number
  fanZoomBase?: number
  fanZoomSpread?: number
  fanGapSpread?: number
  fanBundleRef?: number
  fanMaxPx?: number
  trunkGain?: number
  getFanCodes?: ((row: DataT) => Float32Array | null | undefined) | null
}

export const FAN_LAYER_DEFAULT_PROPS = {
  fanZoom: { type: "number", value: 0, min: 0 },
  fanZoomBase: { type: "number", value: 12.5, min: 0 },
  fanZoomSpread: { type: "number", value: 3.5, min: 0 },
  fanGapSpread: { type: "number", value: 4, min: 0 },
  fanBundleRef: { type: "number", value: 1, min: 0, max: 1 },
  fanMaxPx: { type: "number", value: 24, min: 0 },
  trunkGain: { type: "number", value: 0.08, min: 0 },
  getFanCodes: { type: "accessor", value: null },
} as const

export const FAN_UNIFORM_NAMES = [
  "fanZoom",
  "fanZoomBase",
  "fanZoomSpread",
  "fanGapSpread",
  "fanBundleRef",
  "fanMaxPx",
  "trunkGain",
] as const

export const fanUniformsFromProps = (props: Record<string, unknown>): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const name of FAN_UNIFORM_NAMES) {
    const v = props[name]
    out[name] =
      typeof v === "number" && Number.isFinite(v)
        ? v
        : (FAN_LAYER_DEFAULT_PROPS[name] as { value: number }).value
  }
  return out
}

export const FAN_CODES_ATTRIBUTE = {
  size: FAN_CODE_SIZE,
  vertexOffset: 1,
  accessor: "getFanCodes",
  noAlloc: true,
  shaderAttributes: {
    instanceFanStart: { vertexOffset: 1 },
    instanceFanEnd: { vertexOffset: 2 },
  },
} as const

type PathTesselatorLike = { vertexStarts: number[]; instanceCount: number }

export const fillFanCodes = <DataT>(
  tesselator: PathTesselatorLike,
  data: ReadonlyArray<DataT>,
  getFanCodes: ((row: DataT) => Float32Array | null | undefined) | null | undefined,
): { value: Float32Array; startIndices: number[] } => {
  const starts = tesselator.vertexStarts
  const total = tesselator.instanceCount
  const codes = new Float32Array((total + 4) * FAN_CODE_SIZE)
  for (let i = 0; i < data.length; i++) {
    const start = starts[i]
    const end = starts[i + 1] ?? total
    const src = getFanCodes ? getFanCodes(data[i]) : null
    const n = (end - start) * FAN_CODE_SIZE
    if (src && src.length >= n) codes.set(src.subarray(0, n), start * FAN_CODE_SIZE)
    else for (let v = start; v < end; v++) codes.set(FAN_CODE_RAW, v * FAN_CODE_SIZE)
  }
  return { value: codes, startIndices: starts }
}

type PathLayerCtor = {
  new (...props: any[]): any
  defaultProps?: Record<string, unknown>
  layerName?: string
}

export type FannedPathLayerDeps = {
  PathLayer: PathLayerCtor
  mergeShaders: (base: any, extra: any) => any
}

export type FannedPathLayerClass<PathLayerT extends PathLayerCtor> = PathLayerT & {
  layerName: string
  defaultProps: Record<string, unknown>
}

export function createFannedPathLayer<PathLayerT extends PathLayerCtor>({
  PathLayer,
  mergeShaders,
}: FannedPathLayerDeps & { PathLayer: PathLayerT }): FannedPathLayerClass<PathLayerT> {
  class FannedPathLayer extends (PathLayer as PathLayerCtor) {
    static layerName = "FannedPathLayer"
    static defaultProps = { ...(PathLayer.defaultProps ?? {}), ...FAN_LAYER_DEFAULT_PROPS }

    getShaders() {
      return mergeShaders(super.getShaders(), { inject: FAN_SHADER_INJECT })
    }

    initializeState(...args: unknown[]) {
      super.initializeState(...args)
      this.getAttributeManager().addInstanced({
        fanCodes: { ...FAN_CODES_ATTRIBUTE, update: this.calculateFanCodes },
      })
    }

    /**
     * Separated lanes get round turns. Raw shapes have far more vertices and keep deck.gl's joints,
     * and so do billboards, whose shader does not know the round shape.
     */
    updateState(params: unknown) {
      super.updateState(params)
      const { model, turnsModel, turnsRound } = this.state
      const { billboard, fanZoom, jointRounded } = this.props
      const round = Boolean(jointRounded) && !billboard && fanZoom > 0
      if (!model || (model === turnsModel && round === turnsRound)) return
      model.setGeometry(segmentGeometry(round ? ROUND_SEGMENT : SHARP_SEGMENT))
      this.state.turnsModel = model
      this.state.turnsRound = round
    }

    calculateFanCodes(attribute: { value: Float32Array; startIndices: number[] }) {
      const filled = fillFanCodes(this.state.pathTesselator, this.props.data, this.props.getFanCodes)
      attribute.startIndices = filled.startIndices
      attribute.value = filled.value
    }

    draw(opts: { uniforms?: Record<string, unknown> } = {}) {
      super.draw({ ...opts, uniforms: { ...opts.uniforms, ...fanUniformsFromProps(this.props) } })
    }
  }
  return FannedPathLayer as unknown as FannedPathLayerClass<PathLayerT>
}
