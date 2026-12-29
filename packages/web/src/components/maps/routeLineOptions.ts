import { useSyncExternalStore } from "react"

type RouteLineOptions = {
  /** Routes on one street are drawn side by side. */
  separate: boolean
  /** The lines have their names on them when zoomed in. */
  labels: boolean
}

// The same on every map with route lines, until the app is loaded again.
let options: RouteLineOptions = { separate: true, labels: true }
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const setRouteLineOptions = (change: Partial<RouteLineOptions>) => {
  options = { ...options, ...change }
  listeners.forEach((listener) => listener())
}

export const useRouteLineOptions = () => useSyncExternalStore(subscribe, () => options)
