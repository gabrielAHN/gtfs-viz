// The example feeds: an "Examples" menu button in the import bar. Each item loads its feed with the
// landing page's mode. Keyboard as in the header's Menu: Enter or Space opens it on the first item
// (ArrowDown too; ArrowUp on the last), the arrows (wrapping), Home and End move, Enter picks,
// Escape closes it and focus returns to the button.
import { useRef, useState, type KeyboardEvent } from "react"
import { BiChevronDown } from "react-icons/bi"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export const ExampleDataDict = [
  {
    name: "NYC Subway GTFS",
    label: "NYC Subway",
    url: "https://files.mobilitydatabase.org/mdb-511/mdb-511-202605310002/mdb-511-202605310002.zip",
  },
  {
    name: "CTA GTFS",
    label: "Chicago CTA",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/us-illinois-chicago-transit-authority-cta-gtfs-389.zip?alt=media",
  },
  {
    name: "Boston MBTA GTFS",
    label: "Boston MBTA",
    url: "https://www.googleapis.com/download/storage/v1/b/mdb-latest/o/us-massachusetts-massachusetts-bay-transportation-authority-mbta-gtfs-437.zip?alt=media",
  },
  {
    name: "San Diego Metro GTFS",
    label: "San Diego Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/us-california-san-diego-international-airport-metropolitan-transit-system-mts-gtfs-13.zip?alt=media",
  },
  {
    name: "Budapest Metro GTFS",
    label: "Budapest Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/hu-budapest-budapesti-kozlekedesi-kozpont-bkk-gtfs-990.zip?alt=media",
  },
  {
    name: "Paris Metro GTFS",
    label: "Paris Metro",
    url: "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/fr-paris-ile-de-france-mobilite-gtfs-1026.zip?alt=media",
  },
]

export const EXAMPLES_LABEL = "Examples"

// A bordered control of the import bar. Hover never changes its text or background colour (the
// docs round's rule): the edge darkens and thickens instead. The edge is muted-foreground at 70%,
// at least 3:1 against the page in both themes (UI scenario 63 measures it).
export const BAR_CONTROL =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-muted-foreground/70 bg-background px-2.5 text-sm font-medium text-foreground ring-offset-background transition-[border-color,box-shadow] hover:border-foreground hover:shadow-[0_0_0_1px_hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"

// A menu item: underlined on hover; the keyboard's item is the inverted one.
const MENU_ITEM =
  "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm text-popover-foreground underline-offset-4 outline-none hover:underline focus-visible:bg-foreground focus-visible:text-background"

export default function ExampleDatasets({
  handleExampleFileUpload,
}: {
  handleExampleFileUpload: (url: string) => void
}) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  // The item that gets focus when the menu opens: the first, or the last (ArrowUp on the button).
  const openAt = useRef<"first" | "last">("first")
  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Escape closes the menu here, not only through Radix: on the landing page Radix's own Escape
    // handler often did not take the menu for its top layer and ignored the key (20 of 24 mouse
    // opens, redesign2/U2/logs/probe-1.log). Closing returns focus to the Examples button.
    if (event.key === "Escape") {
      event.preventDefault()
      setOpen(false)
      return
    }
    const all = items()
    if (all.length === 0) return
    const at = all.indexOf(document.activeElement as HTMLElement)
    let next: number | null = null
    if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % all.length
    else if (event.key === "ArrowUp") next = at <= 0 ? all.length - 1 : at - 1
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = all.length - 1
    else if (event.key === "Tab") setOpen(false)
    if (next === null) return
    event.preventDefault()
    all[next]?.focus()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="example-datasets"
          aria-haspopup="menu"
          aria-expanded={open}
          className={BAR_CONTROL}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
            event.preventDefault()
            openAt.current = event.key === "ArrowUp" ? "last" : "first"
            setOpen(true)
          }}
        >
          {EXAMPLES_LABEL}
          <BiChevronDown
            aria-hidden="true"
            className={cn(
              "h-4 w-4 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={menuRef}
        role="menu"
        aria-label={EXAMPLES_LABEL}
        align="end"
        sideOffset={6}
        className="w-48 border-muted-foreground/70 p-1"
        onKeyDown={onMenuKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const all = items()
          ;(openAt.current === "last" ? all.at(-1) : all[0])?.focus()
          openAt.current = "first"
        }}
      >
        {ExampleDataDict.map((item) => (
          <button
            key={item.name}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-example={item.name}
            className={MENU_ITEM}
            onClick={() => {
              setOpen(false)
              handleExampleFileUpload(item.url)
            }}
          >
            {item.label}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
