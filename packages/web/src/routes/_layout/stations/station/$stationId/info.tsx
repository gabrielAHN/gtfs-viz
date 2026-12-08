import { createFileRoute } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import StationInfo from "@/client/Stations/SelectedStations/StationInfo"

export const Route = createFileRoute("/_layout/stations/station/$stationId/info")({
  component: StationInfoPage,
})

function StationInfoPage() {
  const { stationId } = Route.useParams()
  const queryClient = useQueryClient()
  // The station layout (../$stationId.tsx) loads this and renders this page only once it is there.
  // (A TanStack Router <Outlet> has no context to read it from: the page used to wait for a route
  // context nothing sets, and showed "Loading station information..." for good.)
  const stationData = queryClient.getQueryData(["fetchStationInfoData", stationId])

  if (!stationData) {
    return <div>Loading station information...</div>
  }

  return <StationInfo Data={stationData as any} />
}
