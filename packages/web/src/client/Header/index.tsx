import { Link, useRouter, useRouterState } from "@tanstack/react-router"
import { useDuckDB } from "@/context/duckdb.client"
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { logger } from "@/lib/logger"
import { BiDownload, BiImport, BiMap, BiTable, BiMenu } from "react-icons/bi"
import { Button } from "@/components/ui/button"
import ThemeSwitcher from "@/components/ui/ThemeSwitcher"
import { DocsButton, GithubButton } from "@/components/contact"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  setValidationStatus,
  statusBadge,
  useValidationStatus,
  type StatusBadge,
} from "@/lib/gtfs-validation/status"
import { useRecheckState } from "@/lib/gtfs-validation/recheckState"
import { stopRechecks } from "@/lib/gtfs-validation/recheck"
import { downloadFeedZip } from "@/lib/duckdb/DataExporting/feedZip"
import { useHasEdits } from "@/client/Export/hooks/useHasEdits"
import { menuName } from "./menuState"

// The Validation count's colours. The theme's badge foregrounds are too light on its amber and red
// (about 2:1 and 3.4:1), so the count uses the page's text colour: at least 4.5:1 in both themes
// (dark red: 6.2:1 for white text, on a darker shade of the theme's destructive red).
const STATUS_BADGE_COLORS: Record<NonNullable<StatusBadge["variant"]>, string> = {
  destructive:
    "border-transparent bg-destructive text-foreground dark:bg-[hsl(350_70%_42%)] dark:text-destructive-foreground",
  secondary: "border-transparent bg-secondary text-foreground",
  outline: "border-border bg-background text-foreground",
}

// The count (or OK) on the Validation item. The link's accessible name already says it.
function StatusCount({ badge, className }: { badge: StatusBadge; className?: string }) {
  if (!badge.variant || !badge.text) return null
  return (
    <span
      aria-hidden="true"
      data-testid="status-badge"
      className={cn(
        "ml-2 inline-flex items-center rounded-full border px-1.5 py-0 text-xs font-semibold leading-5 tabular-nums",
        STATUS_BADGE_COLORS[badge.variant],
        className,
      )}
    >
      {badge.text}
    </span>
  )
}

// The Edited badge of the Menu buttons. Amber with the page's dark amber text (about 9:1) and the
// reverse in the dark theme: at least 4.5:1 in both. The button's own name says "edited".
function EditedBadge({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="edited-badge"
      className={cn(
        "inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0 text-xs font-semibold leading-5 text-amber-900 dark:border-amber-700 dark:bg-amber-900 dark:text-amber-100",
        className,
      )}
    >
      Edited
    </span>
  )
}

// The header's icon buttons (GitHub, Docs, theme) at the slim row's size.
const COMPACT_ICONS = "flex items-center gap-2 [&_a]:h-8 [&_a]:w-8 [&_button]:h-8 [&_button]:w-8"

const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm font-medium outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"

const MENU_ITEM_ACTIVE =
  "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground focus-visible:bg-primary/90 focus-visible:text-primary-foreground"

// The tab row. The tab's label is always in the DOM (its accessible name) and shows from 1024 px
// (lg); between 768 and 1023 px a tab is its icon, named by a tooltip.
const TAB =
  "inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-sm font-medium transition-colors lg:px-3"
const TAB_LABEL = "sr-only lg:not-sr-only"
const TAB_ACTIVE = "bg-primary font-semibold text-primary-foreground hover:bg-primary/90"
const TAB_IDLE =
  "bg-muted/50 text-muted-foreground hover:bg-primary/80 hover:text-primary-foreground"

type HeaderMenuProps = {
  badge: StatusBadge
  rechecking: boolean
  hasEdits: boolean
  isCliLaunch: boolean
  isResetting: boolean
  isExportActive: boolean
  isValidationActive: boolean
  onImport: () => void
  onExport: () => void
}

// The Menu button of the header (768 px and up): Import, Export and Validation in a popover menu.
// The button says only whether the feed was edited (the Edited badge); the Validation count and
// "Checking…" are on the Validation item. Export downloads the loaded feed as gtfs.zip, or opens the
// Edits & Export page when there are edits. Opening focuses the first item; the arrow keys, Home and
// End move between items, Escape closes the menu and returns focus to the button, and choosing an
// item closes it.
function HeaderMenu({
  badge,
  rechecking,
  hasEdits,
  isCliLaunch,
  isResetting,
  isExportActive,
  isValidationActive,
  onImport,
  onExport,
}: HeaderMenuProps) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const close = () => setOpen(false)

  const items = () =>
    Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = items()
    if (all.length === 0) return
    const at = all.indexOf(document.activeElement as HTMLElement)
    let next: number | null = null
    if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % all.length
    else if (event.key === "ArrowUp") next = at <= 0 ? all.length - 1 : at - 1
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = all.length - 1
    if (next === null) return
    event.preventDefault()
    all[next]?.focus()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="hidden h-8 gap-1.5 rounded-md px-3 text-sm md:inline-flex"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={menuName(hasEdits)}
        >
          <BiMenu className="h-4 w-4" aria-hidden="true" />
          <span>Menu</span>
          {hasEdits && <EditedBadge />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={menuRef}
        role="menu"
        aria-label="Menu"
        align="end"
        sideOffset={6}
        className="w-56 p-1"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          items()[0]?.focus()
        }}
      >
        {!isCliLaunch && (
          <button
            type="button"
            role="menuitem"
            className={MENU_ITEM}
            disabled={isResetting}
            onClick={() => {
              close()
              onImport()
            }}
          >
            <BiImport className="h-4 w-4" aria-hidden="true" />
            {isResetting ? "Resetting..." : "Import"}
          </button>
        )}
        {hasEdits ? (
          <Link
            to="/export"
            role="menuitem"
            onClick={close}
            className={cn(MENU_ITEM, isExportActive && MENU_ITEM_ACTIVE)}
          >
            <span aria-hidden="true">📁</span>
            Export
          </Link>
        ) : (
          <button
            type="button"
            role="menuitem"
            className={MENU_ITEM}
            disabled={isResetting}
            onClick={() => {
              close()
              onExport()
            }}
          >
            <span aria-hidden="true">📁</span>
            Export
          </button>
        )}
        {!isCliLaunch && (
          <Link
            to="/validation"
            role="menuitem"
            onClick={close}
            aria-label={badge.label}
            className={cn(MENU_ITEM, isValidationActive && MENU_ITEM_ACTIVE)}
          >
            <span aria-hidden="true">📋</span>
            <span>Validation</span>
            {rechecking ? (
              <span className="ml-auto text-xs">Checking…</span>
            ) : (
              <StatusCount badge={badge} className="ml-auto" />
            )}
          </Link>
        )}
      </PopoverContent>
    </Popover>
  )
}

function Header() {
  const router = useRouter()
  const routerState = useRouterState()
  const duckDB = useDuckDB()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const exporting = useRef(false)

  const currentPath = routerState.location.pathname
  const currentSearch = routerState.location.search as any

  const hasStations = duckDB?.hasStations ?? false
  const hasStops = duckDB?.hasStops ?? false
  const hasRoutes = duckDB?.hasRoutes ?? false
  const hasShapes = duckDB?.hasShapes ?? false
  const hasTrips = duckDB?.hasTrips ?? false
  const hasStopTimes = duckDB?.hasStopTimes ?? false
  const isResetting = duckDB?.isResetting ?? false
  const isCliLaunch = duckDB?.isCliLaunch ?? false

  const isRoutesActive = currentPath.startsWith("/routes")
  const isTripsActive = currentPath.startsWith("/trips")
  const isStationsActive = currentPath.startsWith("/stations")
  const isStopsActive = currentPath.startsWith("/stops")
  const isExportActive = currentPath.startsWith("/export")
  const isValidationActive = currentPath.startsWith("/validation")
  const validation = useValidationStatus()
  const badge = statusBadge(validation)
  const rechecking = useRecheckState().running > 0
  const hasEdits = useHasEdits()

  const handleImport = useCallback(async () => {
    if (isResetting || !duckDB) return

    duckDB.setIsResetting(true)
    setValidationStatus(null)
    duckDB.setLoadingMessage("Resetting database...")
    duckDB.setLoadingSubMessage("Clearing all data and preparing for import")
    // A running recheck or Validate again: its validation database closes, and it stops reading the
    // database the reset below empties.
    await stopRechecks()

    router.navigate({ to: "/" })
    await new Promise((resolve) => setTimeout(resolve, 150))

    if (duckDB.resetDb) {
      try {
        await duckDB.resetDb()
      } catch (error) {
        logger.error("Error resetting database:", error)
      }
    }

    setTimeout(() => {
      duckDB.setIsResetting(false)
      duckDB.setLoadingMessage("")
      duckDB.setLoadingSubMessage("")
    }, 300)
  }, [isResetting, duckDB, router])

  // The whole loaded feed (edits merged) as gtfs.zip, or gtfs-edited.zip with edits. The Export
  // page's overlay shows while it is built; a failure is a dismissible line below the header.
  const handleExportFeed = useCallback(async () => {
    if (!duckDB?.conn || exporting.current) return
    exporting.current = true
    setExportError(null)
    duckDB.setIsResetting(true)
    duckDB.setLoadingMessage("Exporting data...")
    duckDB.setLoadingSubMessage("Preparing GTFS files for download")
    try {
      // Let the overlay paint before the queries start.
      await new Promise((resolve) => setTimeout(resolve, 0))
      await downloadFeedZip(duckDB.conn, hasEdits, validation?.leftOut)
    } catch (error) {
      logger.error("Error exporting the feed:", error)
      setExportError(error instanceof Error ? error.message : String(error))
    } finally {
      exporting.current = false
      duckDB.setIsResetting(false)
      duckDB.setLoadingMessage("")
      duckDB.setLoadingSubMessage("")
    }
  }, [duckDB, hasEdits, validation?.leftOut])

  const handleNavigate = () => {
    setMobileMenuOpen(false)
  }

  const navigationGroups = useMemo(() => {
    const stationsViews = [
      { id: "map", label: "Map", icon: BiMap, path: "/stations/map" },
      { id: "table", label: "Table", icon: BiTable, path: "/stations/table" },
    ]
    const stopsViews = [
      { id: "map", label: "Map", icon: BiMap, path: "/stops/map" },
      { id: "table", label: "Table", icon: BiTable, path: "/stops/table" },
    ]
    const routesViews = [
      ...(hasShapes ? [{ id: "map", label: "Map", icon: BiMap, path: "/routes/map" }] : []),
      { id: "table", label: "Table", icon: BiTable, path: "/routes/table" },
    ]
    return [
      {
        id: "routes",
        label: "Routes",
        icon: "🚌",
        enabled: hasRoutes,
        active: isRoutesActive,
        defaultPath: hasShapes ? "/routes/map" : "/routes/table",
        disabledText: "No routes in the file",
        views: routesViews,
        search: { selectedRouteId: currentSearch?.selectedRouteId },
      },
      {
        id: "trips",
        label: "Trips",
        icon: "🚍",
        enabled: hasTrips,
        active: isTripsActive,
        defaultPath: "/trips/table",
        disabledText: "No trips in the file",
        views: [],
        search: { selectedTripId: currentSearch?.selectedTripId },
      },
      {
        id: "stations",
        label: "Stations",
        icon: "🚉",
        enabled: hasStations,
        active: isStationsActive,
        defaultPath: "/stations/map",
        disabledText: "No stations in the file",
        views: stationsViews,
        search: { selectedStationId: currentSearch?.selectedStationId },
      },
      {
        id: "stops",
        label: "Stops",
        icon: "🚏",
        enabled: hasStops,
        active: isStopsActive,
        defaultPath: "/stops/map",
        disabledText: "No stops in the file",
        views: stopsViews,
        search: { selectedStopId: currentSearch?.selectedStopId },
      },
    ]
  }, [
    hasShapes,
    hasRoutes,
    hasTrips,
    hasStopTimes,
    hasStations,
    hasStops,
    isRoutesActive,
    isTripsActive,
    isStationsActive,
    isStopsActive,
    currentSearch?.selectedRouteId,
    currentSearch?.selectedTripId,
    currentSearch?.selectedStationId,
    currentSearch?.selectedStopId,
  ])

  return (
    <>
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="w-[280px] sm:w-[320px]">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
                <span className="text-xl">🚉</span>
              </div>
              <span className="text-lg font-bold text-foreground">GTFS Viz</span>
            </SheetTitle>
          </SheetHeader>

          <div className="mt-6 flex flex-col gap-6">
            {!isCliLaunch && (
              <>
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => {
                    handleImport()
                    handleNavigate()
                  }}
                  disabled={isResetting}
                >
                  <BiImport className="mr-2 h-4 w-4" />
                  {isResetting ? "Resetting..." : "Import"}
                </Button>

                <Separator />
              </>
            )}

            <div>
              <h3 className="mb-2 px-2 text-xs font-medium text-muted-foreground">Navigation</h3>
              <div className="flex flex-col gap-2">
                {navigationGroups.map((group) => (
                  <div key={group.id}>
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            to={group.enabled ? group.defaultPath : "#"}
                            search={group.enabled ? group.search : undefined}
                            onClick={(event) => {
                              if (!group.enabled) {
                                event.preventDefault()
                              } else {
                                handleNavigate()
                              }
                            }}
                            className={cn(
                              "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                              !group.enabled && "cursor-not-allowed opacity-50",
                              group.active && group.enabled
                                ? "bg-primary text-primary-foreground"
                                : "hover:bg-muted",
                            )}
                          >
                            <span>{group.icon}</span>
                            <span>{group.label}</span>
                          </Link>
                        </TooltipTrigger>
                        {!group.enabled && (
                          <TooltipContent>
                            <p>{group.disabledText}</p>
                          </TooltipContent>
                        )}
                      </Tooltip>
                    </TooltipProvider>

                    {group.enabled && group.views.length > 0 && (
                      <div className="ml-6 mt-1 flex flex-col gap-1">
                        {group.views.map((view) => {
                          const ViewIcon = view.icon
                          const isActive = currentPath === view.path

                          return (
                            <Link
                              key={view.id}
                              to={view.path}
                              search={group.search}
                              onClick={handleNavigate}
                              className={cn(
                                "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
                                isActive
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            >
                              <ViewIcon className="h-4 w-4" />
                              <span>{view.label} View</span>
                            </Link>
                          )
                        })}
                      </div>
                    )}
                  </div>
                ))}

                {hasEdits && (
                  <>
                    <Link
                      to="/export"
                      onClick={handleNavigate}
                      className={cn(
                        "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                        isExportActive ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      <span aria-hidden="true">✏️</span>
                      <span>Edits</span>
                    </Link>
                    <button
                      type="button"
                      disabled={isResetting}
                      onClick={() => {
                        handleNavigate()
                        void handleExportFeed()
                      }}
                      className="flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                    >
                      <BiDownload className="h-4 w-4" aria-hidden="true" />
                      <span>Export edited feed</span>
                    </button>
                  </>
                )}

                {hasEdits ? (
                  <Link
                    to="/export"
                    onClick={handleNavigate}
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
                  >
                    <span aria-hidden="true">📁</span>
                    <span>Export</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={isResetting}
                    onClick={() => {
                      handleNavigate()
                      void handleExportFeed()
                    }}
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span aria-hidden="true">📁</span>
                    <span>Export</span>
                  </button>
                )}

                {!isCliLaunch && (
                  <Link
                    to="/validation"
                    onClick={handleNavigate}
                    aria-label={badge.label}
                    className={cn(
                      "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      isValidationActive ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                    )}
                  >
                    <span>📋</span>
                    <span>Validation</span>
                    {rechecking ? (
                      <span className="ml-auto text-xs">Checking…</span>
                    ) : (
                      <StatusCount badge={badge} className="ml-auto" />
                    )}
                  </Link>
                )}
              </div>
            </div>

            <Separator />

            <div className="flex items-center gap-2 px-2">
              <GithubButton />
              <DocsButton />
              <ThemeSwitcher />
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <header className="bg-card shadow-sm">
        <div className="mx-4 flex h-12 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 md:gap-4">
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 max-[359px]:hidden">
                <span className="text-base leading-none">🚉</span>
              </div>
              <h1 className="text-base font-semibold text-foreground">GTFS Viz</h1>
            </div>

            <nav aria-label="Main" className="hidden md:block">
              <TooltipProvider>
                <div className="flex items-center gap-1">
                  {navigationGroups.map((group) => (
                    <div key={group.id} className="group relative">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          {group.enabled ? (
                            <Link
                              to={group.defaultPath}
                              search={group.search}
                              className={cn(TAB, group.active ? TAB_ACTIVE : TAB_IDLE)}
                            >
                              <span aria-hidden="true" className="lg:mr-1.5">
                                {group.icon}
                              </span>
                              <span className={TAB_LABEL}>{group.label}</span>
                            </Link>
                          ) : (
                            // A tab the feed has nothing for: a link that is disabled, with its reason.
                            <span
                              role="link"
                              aria-disabled="true"
                              tabIndex={0}
                              className={cn(
                                TAB,
                                "cursor-not-allowed bg-muted/50 text-muted-foreground opacity-50",
                              )}
                            >
                              <span aria-hidden="true" className="lg:mr-1.5">
                                {group.icon}
                              </span>
                              <span className={TAB_LABEL}>{group.label}</span>
                            </span>
                          )}
                        </TooltipTrigger>
                        {!group.enabled && (
                          <TooltipContent>
                            <p>{group.disabledText}</p>
                          </TooltipContent>
                        )}
                        {/* Icon-only tabs (768-1023 px) name themselves in a tooltip. */}
                        {group.enabled && (
                          <TooltipContent className="z-[60] lg:hidden">
                            <p>{group.label}</p>
                          </TooltipContent>
                        )}
                      </Tooltip>

                      {group.enabled && group.views.length > 0 && (
                        <div className="invisible absolute left-0 top-full z-50 pt-9 opacity-0 lg:pt-2 transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
                          <ul className="grid w-[200px] gap-2 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg">
                            {group.views.map((view) => {
                              const ViewIcon = view.icon

                              return (
                                <li key={view.id}>
                                  <Link
                                    to={view.path}
                                    search={group.search}
                                    activeOptions={{
                                      exact: false,
                                      includeSearch: false,
                                    }}
                                    className={cn(
                                      "flex select-none items-center gap-2 rounded-md px-3 py-2 text-sm font-medium outline-none transition-colors",
                                      "hover:bg-primary/80 hover:text-primary-foreground focus:bg-primary/80 focus:text-primary-foreground",
                                    )}
                                    activeProps={{
                                      className: cn(
                                        "flex select-none items-center gap-2 rounded-md px-3 py-2 text-sm font-medium outline-none transition-colors",
                                        "bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary/90",
                                      ),
                                    }}
                                  >
                                    <ViewIcon className="h-4 w-4" />
                                    <span>{view.label}</span>
                                  </Link>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}

                  {hasEdits && (
                    // Edits: a link to the Edits & Export page and, joined to it, the download of the
                    // whole edited feed (two controls side by side: a button inside a link is invalid).
                    <div className="flex items-center">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link
                            to="/export"
                            className={cn(
                              TAB,
                              "rounded-r-none",
                              isExportActive ? TAB_ACTIVE : TAB_IDLE,
                            )}
                          >
                            <span aria-hidden="true" className="lg:mr-1.5">
                              ✏️
                            </span>
                            <span className={TAB_LABEL}>Edits</span>
                          </Link>
                        </TooltipTrigger>
                        <TooltipContent className="z-[60] lg:hidden">
                          <p>Edits</p>
                        </TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="Export edited feed"
                            disabled={isResetting}
                            onClick={() => void handleExportFeed()}
                            className={cn(
                              TAB,
                              "w-8 rounded-l-none border-l border-border px-0 disabled:pointer-events-none disabled:opacity-50 lg:px-0",
                              TAB_IDLE,
                            )}
                          >
                            <BiDownload className="h-4 w-4 shrink-0" aria-hidden="true" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>Export edited feed</p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                </div>
              </TooltipProvider>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className={cn(COMPACT_ICONS, "hidden md:flex")}>
              <GithubButton />
              <DocsButton />
            </div>
            <div className={COMPACT_ICONS}>
              <ThemeSwitcher className="h-8 w-8" />
            </div>
            <HeaderMenu
              badge={badge}
              rechecking={rechecking}
              hasEdits={hasEdits}
              isCliLaunch={isCliLaunch}
              isResetting={isResetting}
              isExportActive={isExportActive}
              isValidationActive={isValidationActive}
              onImport={handleImport}
              onExport={() => void handleExportFeed()}
            />
            <Button
              variant="ghost"
              className={cn("h-8 border-0 md:hidden", hasEdits ? "gap-1 px-2" : "w-8 px-0")}
              aria-label={menuName(hasEdits)}
              onClick={() => setMobileMenuOpen(true)}
            >
              <BiMenu className="h-5 w-5" aria-hidden="true" />
              {hasEdits && <EditedBadge />}
            </Button>
          </div>
        </div>
      </header>

      {exportError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-foreground"
        >
          <span className="min-w-0 break-words">Export failed: {exportError}</span>
          <Button
            variant="outline"
            className="h-7 shrink-0 rounded-md px-2 text-xs"
            onClick={() => setExportError(null)}
          >
            Dismiss
          </Button>
        </div>
      )}
    </>
  )
}

export default Header
