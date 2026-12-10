// The landing page's mode: "Import and validate" (default), "Import only", "Validate only", for
// every dataset picked afterwards (upload, URL, example). Native radio inputs, so it is one tab stop
// and the arrow keys move the choice (radio-group semantics), styled as a segmented control.
import { IMPORT_MODES, IMPORT_MODE_LABELS, type ImportMode } from "@/lib/gtfs-validation/importFlow"

export default function ImportModeControl({
  mode,
  onChange,
}: {
  mode: ImportMode
  onChange: (mode: ImportMode) => void
}) {
  return (
    <fieldset className="mb-3 w-full max-w-md" data-testid="import-mode">
      <legend className="sr-only">What to do with the dataset you pick</legend>
      <div className="grid grid-cols-3 rounded-md border border-border bg-muted/40 p-0.5 text-center text-xs sm:text-sm">
        {IMPORT_MODES.map((value) => (
          <label
            key={value}
            className="relative cursor-pointer rounded px-1.5 py-1.5 font-medium text-muted-foreground transition-colors has-[:checked]:bg-background has-[:checked]:text-foreground has-[:checked]:shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name="gtfs-import-mode"
              value={value}
              checked={mode === value}
              onChange={() => onChange(value)}
              className="sr-only"
            />
            {IMPORT_MODE_LABELS[value]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
