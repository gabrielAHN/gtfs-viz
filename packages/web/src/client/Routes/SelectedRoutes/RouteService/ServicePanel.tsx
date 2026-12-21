// A service on its own, with no route: /routes/service?selectedServiceId=<id>. A calendar notice
// about a service no trip uses has no route to open under, so its link lands here: the service's
// title, its calendar (with the field at fault marked), its validation status (closed, listing the
// linked notice first) and a note that no trip uses it. A service some trips use says how many and where.
import { useQuery } from "@tanstack/react-query"
import { Skeleton } from "@/components/ui/skeleton"
import { useDuckDB } from "@/context/duckdb.client"
import { fetchServiceByIdData } from "@/lib/duckdb/DataFetching/fetchRouteData"
import SubjectStatus from "@/client/ValidationReport/SubjectStatus"
import ServiceCalendarStrip from "./ServiceCalendarStrip"

export default function ServicePanel({ serviceId }: { serviceId: string }) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const initialized = duckDB?.initialized ?? false
  const {
    data: service,
    error,
    isLoading,
  } = useQuery({
    queryKey: ["fetchServiceByIdData", serviceId],
    queryFn: async () => fetchServiceByIdData(conn, serviceId),
    enabled: !!conn && initialized,
    retry: false,
  })

  if (!conn || !initialized || isLoading) {
    return (
      <div className="p-4">
        <Skeleton className="mb-4 h-10 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  if (error) return <div className="p-4">Error loading service.</div>
  if (!service) {
    return (
      <div className="p-4 text-sm text-muted-foreground" data-service-missing>
        Service {serviceId} is not in this feed.
      </div>
    )
  }

  const trips = Number(service.trip_count ?? 0)
  const routes = Number(service.route_count ?? 0)
  return (
    <div className="space-y-4 p-4" data-service-panel={serviceId}>
      <h2 className="text-2xl font-bold break-words">Service {serviceId}</h2>
      <p className="text-sm text-muted-foreground" data-service-note>
        {trips === 0
          ? "No trip uses this service"
          : `${trips} ${trips === 1 ? "trip uses" : "trips use"} this service, on ${routes} ${routes === 1 ? "route" : "routes"}`}
      </p>
      <ServiceCalendarStrip service={service} />
      <SubjectStatus subjects={[{ kind: "service", id: serviceId }]} />
    </div>
  )
}
