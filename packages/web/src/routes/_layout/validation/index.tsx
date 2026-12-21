import { lazy } from "react"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { isCliSession } from "@/lib/cli/isCliSession"
import { validationSearch, type ValidationSearch } from "@/lib/gtfs-validation/links"

const Validation = lazy(() => import("@/client/Validation"))

export const Route = createFileRoute("/_layout/validation/")({
  component: ValidationPage,
  // `code`: a notice code to open; `subject`: `kind:id`, to list only the notices about it;
  // `notice`: the key of the notice of `code` to select. Unknown or malformed values are dropped.
  validateSearch: (search: Record<string, unknown>): ValidationSearch => validationSearch(search),
  beforeLoad: () => {
    if (isCliSession()) return

    const initialized = sessionStorage.getItem("gtfs_data_initialized") === "true"
    if (!initialized) {
      throw redirect({ to: "/" })
    }
  },
})

function ValidationPage() {
  const { code, subject, notice } = Route.useSearch()
  return <Validation code={code} subject={subject} notice={notice} />
}
