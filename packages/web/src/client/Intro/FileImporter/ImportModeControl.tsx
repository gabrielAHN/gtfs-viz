// The landing page's mode for the next dataset picked (upload or example): "Import + validate"
// (default), "Import", "Validate". A small segmented control with radio-group semantics: one tab
// stop, the arrow keys (and Home/End) move the choice. The selected option is the inverted one
// (foreground on background, semibold): clear in light and dark, not by colour alone. One line per
// option; as wide as the drop zone below it. The group's name is read out, not shown.
import { useRef, type KeyboardEvent } from "react"
import { IMPORT_MODES, IMPORT_MODE_LABELS, type ImportMode } from "@/lib/gtfs-validation/importFlow"

export const IMPORT_MODE_GROUP_LABEL = "What to do with the feed"

const nextIndex = (key: string, at: number, last: number): number | null =>
  key === "ArrowRight" || key === "ArrowDown"
    ? at === last
      ? 0
      : at + 1
    : key === "ArrowLeft" || key === "ArrowUp"
      ? at === 0
        ? last
        : at - 1
      : key === "Home"
        ? 0
        : key === "End"
          ? last
          : null

export default function ImportModeControl({
  mode,
  onChange,
}: {
  mode: ImportMode
  onChange: (mode: ImportMode) => void
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nextIndex(event.key, IMPORT_MODES.indexOf(mode), IMPORT_MODES.length - 1)
    if (next === null) return
    event.preventDefault()
    onChange(IMPORT_MODES[next])
    buttons.current[next]?.focus()
  }
  return (
    <div className="w-full min-w-0" data-testid="import-mode">
      <p id="import-mode-label" className="sr-only">
        {IMPORT_MODE_GROUP_LABEL}
      </p>
      <div
        role="radiogroup"
        aria-labelledby="import-mode-label"
        onKeyDown={move}
        className="grid grid-cols-[1.4fr_1fr_1fr] gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5 text-center text-sm"
      >
        {IMPORT_MODES.map((value, index) => {
          const checked = mode === value
          return (
            <button
              key={value}
              ref={(element) => {
                buttons.current[index] = element
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-mode={value}
              onClick={() => onChange(value)}
              className={`min-w-0 whitespace-nowrap rounded-md px-2 py-1 leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                checked
                  ? "bg-foreground font-semibold text-background shadow-sm"
                  : "font-normal text-foreground hover:bg-background/70"
              }`}
            >
              {IMPORT_MODE_LABELS[value]}
            </button>
          )
        })}
      </div>
    </div>
  )
}
