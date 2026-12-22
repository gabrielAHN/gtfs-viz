import { createFileRoute, redirect } from "@tanstack/react-router"
import { noticeFocusParams } from "@/lib/gtfs-validation/noticeFocus"

export const Route = createFileRoute("/_layout/routes/route/$routeId/info")({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/routes/info",
      search: { selectedRouteId: params.routeId, ...noticeFocusParams(search) },
    })
  },
})
