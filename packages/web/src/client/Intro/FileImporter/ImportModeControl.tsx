// The landing page's mode for the next dataset picked (upload or example): "Import and validate"
// (default), "Import only", "Validate only". A segmented control with radio-group semantics: one tab
// stop, the arrow keys (and Home/End) move the choice. The selected option is the inverted one
// (foreground on background, semibold, ringed): clear in light and dark, not by colour alone. As
// wide as the Upload button and the Example Datasets select below it (w-[30vh]).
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
    <div className="mb-4 mt-3 flex w-[30vh] min-w-0 flex-col gap-1.5" data-testid="import-mode">
      <p id="import-mode-label" className="text-center text-xs font-medium text-foreground">
        {IMPORT_MODE_GROUP_LABEL}
      </p>
      <div
        role="radiogroup"
        aria-labelledby="import-mode-label"
        onKeyDown={move}
        className="grid grid-cols-3 gap-0.5 rounded-md border border-border bg-muted/40 p-0.5 text-center text-xs leading-tight"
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
              className={`min-w-0 rounded px-1 py-1.5 break-words transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                checked
                  ? "bg-foreground font-semibold text-background shadow-sm ring-1 ring-foreground"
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
