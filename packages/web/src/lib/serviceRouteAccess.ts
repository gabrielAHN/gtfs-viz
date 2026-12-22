// Where /routes/service sends a visit before it loads. A feed with no trips has no route services
// to show, so the page goes to the route's Info, except for a service on its own
// (?selectedServiceId=<id> without a route): a calendar notice about a service of such a feed
// opens it there. Pure: the search and whether the feed has trips in, a redirect (or null) out.
export type ServiceRouteSearch = {
  selectedRouteId?: string
  selectedServiceId?: string
}

export type ServiceRouteRedirect = {
  to: "/routes/info"
  search: { selectedRouteId: string | undefined }
}

export const serviceRouteRedirect = (
  search: ServiceRouteSearch,
  hasTrips: boolean,
): ServiceRouteRedirect | null => {
  if (hasTrips) return null
  if (!search.selectedRouteId && search.selectedServiceId) return null
  return { to: "/routes/info", search: { selectedRouteId: search.selectedRouteId } }
}
