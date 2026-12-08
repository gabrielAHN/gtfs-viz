import { createFileRoute, redirect } from "@tanstack/react-router"

// The station's parts are the station-wide parts page showing that station.
export const Route = createFileRoute("/_layout/stations/station/$stationId/parts/")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/stations/parts/map",
      search: { selectedStationId: params.stationId },
    })
  },
})
