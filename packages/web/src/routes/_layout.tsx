import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import Header from "@/client/Header"
import { isCliSession } from "@/lib/cli/isCliSession"
import { noticeFocusParams } from "@/lib/gtfs-validation/noticeFocus"

export const Route = createFileRoute("/_layout")({
  // Every view keeps the notice an Open link on the Validation page came from (noticeCode,
  // noticeSubject), so its own navigation does not drop it; SubjectStatus reads it.
  validateSearch: noticeFocusParams,
  beforeLoad: () => {
    if (isCliSession()) return

    const isInitialized = sessionStorage.getItem("gtfs_data_initialized") === "true"
    if (!isInitialized) {
      throw redirect({ to: "/" })
    }
  },
  component: LayoutComponent,
})

function LayoutComponent() {
  return (
    <>
      <Header />
      <Outlet />
    </>
  )
}
