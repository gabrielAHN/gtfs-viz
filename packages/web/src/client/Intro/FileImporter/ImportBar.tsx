// The landing page's import bar: one row with a URL field (Load, or Enter, submits it) and a
// "Choose file" button; under it the mode and the Examples menu; then the storage note when there is
// one. A zip dropped anywhere on the page is imported too: an overlay covers the page while one is
// dragged over it. Nothing is fetched until the user submits a link.
import React from "react"
import { BiErrorCircle, BiUpload } from "react-icons/bi"
import { cn } from "@/lib/utils"
import { IMPORT_MODE_LABELS, type ImportMode } from "@/lib/gtfs-validation/importFlow"
import ExampleDatasets, { BAR_CONTROL } from "./ExampleDatasets"
import ImportModeControl from "./ImportModeControl"

export const URL_FIELD_LABEL = "Paste a GTFS zip URL"
export const LOAD_URL_LABEL = "Load URL"
export const CHOOSE_FILE_LABEL = "Choose file"
export const DROP_LABEL = "Drop the GTFS zip"

interface ImportBarProps {
  url: string
  onUrlChange: (url: string) => void
  // Why the last URL was refused or failed to download; shown under the row.
  urlError: string | null
  onUrlSubmit: () => void
  urlFieldRef?: React.Ref<HTMLInputElement>
  handleFileUpload: React.ChangeEventHandler<HTMLInputElement>
  // A file dropped on the page (the first one); undefined when the drop held no file.
  handleFileDrop: (file: File | undefined) => void
  handleExampleFileUpload: (url: string) => void
  // Choose file, which gets focus back after a cancelled prompt or a closed report.
  uploadButtonRef?: React.Ref<HTMLButtonElement>
  mode: ImportMode
  onModeChange: (mode: ImportMode) => void
  // The CLI dashboard has no mode.
  showMode: boolean
  // The storage note, under the bar.
  children?: React.ReactNode
}

const holdsFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes("Files"))

// Whether a file is being dragged over the page. Counted per element entered and left, so moving
// between children does not flicker; leaving the window (no related target) or dropping ends it.
function usePageFileDrop(onDrop: (file: File | undefined) => void) {
  const [dragging, setDragging] = React.useState(false)
  const onDropRef = React.useRef(onDrop)
  onDropRef.current = onDrop
  React.useEffect(() => {
    let depth = 0
    const enter = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault()
      depth += 1
      setDragging(true)
    }
    const over = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      // Without this the browser opens (downloads) the zip instead of dropping it here.
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
      setDragging(true)
    }
    const leave = (event: DragEvent) => {
      depth = Math.max(0, depth - 1)
      if (depth === 0 || event.relatedTarget === null) {
        depth = 0
        setDragging(false)
      }
    }
    const drop = (event: DragEvent) => {
      if (!holdsFiles(event)) return
      event.preventDefault()
      depth = 0
      setDragging(false)
      onDropRef.current(event.dataTransfer?.files?.[0])
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
    }
  }, [])
  return dragging
}

export default function ImportBar({
  url,
  onUrlChange,
  urlError,
  onUrlSubmit,
  urlFieldRef,
  handleFileUpload,
  handleFileDrop,
  handleExampleFileUpload,
  uploadButtonRef,
  mode,
  onModeChange,
  showMode,
  children,
}: ImportBarProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const errorId = React.useId()
  const dragging = usePageFileDrop(handleFileDrop)

  return (
    <div className="flex w-full flex-col gap-2" data-testid="import-bar">
      <input type="file" accept=".zip" ref={fileInputRef} hidden onChange={handleFileUpload} />
      <form
        noValidate
        className="flex w-full items-stretch gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          onUrlSubmit()
        }}
      >
        <div
          data-testid="url-group"
          className={cn(
            "flex h-9 min-w-0 flex-1 items-stretch rounded-lg border bg-background ring-offset-background transition-[border-color,box-shadow] focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
            urlError ? "border-red-700 dark:border-red-300" : "border-muted-foreground/70",
          )}
        >
          <input
            ref={urlFieldRef}
            aria-label={URL_FIELD_LABEL}
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={URL_FIELD_LABEL}
            value={url}
            onChange={(event) => onUrlChange(event.target.value)}
            aria-invalid={urlError ? true : undefined}
            aria-describedby={urlError ? errorId : undefined}
            className="min-w-0 flex-1 rounded-l-lg bg-transparent px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            aria-label={LOAD_URL_LABEL}
            className="m-0.5 shrink-0 rounded-md bg-foreground px-3 text-sm font-semibold text-background ring-offset-background transition-shadow hover:shadow-[0_0_0_2px_hsl(var(--background)),0_0_0_3px_hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            Load
          </button>
        </div>
        <button
          ref={uploadButtonRef}
          type="button"
          data-testid="upload-file"
          onClick={() => fileInputRef.current?.click()}
          className={cn(BAR_CONTROL, "h-9 px-3")}
        >
          <BiUpload aria-hidden="true" className="h-4 w-4" />
          {CHOOSE_FILE_LABEL}
        </button>
      </form>
      {urlError && (
        <p
          id={errorId}
          role="alert"
          data-testid="url-error"
          className="-mt-0.5 flex items-start gap-1 text-left text-xs text-red-700 dark:text-red-300"
        >
          <BiErrorCircle aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{urlError}</span>
        </p>
      )}
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        {showMode && <ImportModeControl mode={mode} onChange={onModeChange} />}
        <div className="ml-auto">
          <ExampleDatasets handleExampleFileUpload={handleExampleFileUpload} />
        </div>
      </div>
      {children}
      {dragging && (
        <div
          aria-hidden="true"
          data-testid="drop-overlay"
          className="pointer-events-none fixed inset-0 z-50 bg-background p-3 text-foreground"
        >
          {/* Opaque: the page under it would show through the message. */}
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-foreground">
            <BiUpload className="h-10 w-10" />
            <p className="text-2xl font-semibold">{DROP_LABEL}</p>
            {showMode && (
              <p className="text-base text-muted-foreground">Mode: {IMPORT_MODE_LABELS[mode]}</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
