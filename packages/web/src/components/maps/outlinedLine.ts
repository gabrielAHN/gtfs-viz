import { PathLayer } from "@deck.gl/layers"
import { readableOn } from "@/client/Routes/AllRoutes/RoutesMap/Components/routeLabelLayer"

const OUTLINE_PX = 1.5

/**
 * The line of a route in its own color. A feed can have any color there, also one as dark as the map
 * or as pale as the routes behind it, so the line has an outline that is easy to see on that color.
 */
export const outlinedLine = ({
  id,
  path,
  color,
  width,
}: {
  id: string
  path: number[][]
  color: number[]
  width: number
}) => {
  const line = {
    data: [{ path }],
    getPath: (row: any) => row.path,
    widthUnits: "pixels" as const,
    capRounded: true,
    jointRounded: true,
    pickable: false,
  }
  const [r, g, b] = color
  const [outlineR, outlineG, outlineB] = readableOn([r, g, b])
  return [
    new PathLayer({
      ...line,
      id: `${id}-outline`,
      getColor: [outlineR, outlineG, outlineB],
      getWidth: width + 2 * OUTLINE_PX,
    }),
    new PathLayer({ ...line, id, getColor: [r, g, b], getWidth: width }),
  ]
}
