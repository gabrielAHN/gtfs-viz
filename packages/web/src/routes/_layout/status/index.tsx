import { lazy } from "react"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { isCliSession } from "@/lib/cli/isCliSession"

const Status = lazy(() => import("@/client/Status"))

export const Route = createFileRoute("/_layout/status/")({
  component: StatusPage,
  beforeLoad: () => {
    if (isCliSession()) return

    const initialized = sessionStorage.getItem("gtfs_data_initialized") === "true"
    if (!initialized) {
      throw redirect({ to: "/" })
    }
  },
})

function StatusPage() {
  return <Status />
}
