import { createFileRoute, redirect } from "@tanstack/react-router"
import { noticeFocusParams } from "@/lib/gtfs-validation/noticeFocus"

export const Route = createFileRoute("/_layout/stations/station/$stationId/")({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: `/stations/station/${params.stationId}/info`,
      search: noticeFocusParams(search) as never,
    })
  },
})
