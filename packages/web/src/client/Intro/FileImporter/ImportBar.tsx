// The landing page's import bar: one row with a URL field and ONE button joined to its right edge,
// both 48 px tall with 16 px text (16 px also keeps iOS Safari from zooming on focus).
// "Choose file" while the field is empty (opens the file picker) and "Load URL" once it holds text
// (submits the link, as Enter does); under it the mode and the Examples menu; then the storage note
// when there is one. A zip dropped anywhere on the page is imported too: an overlay covers the page
// while one is dragged over it. Nothing is fetched until the user submits a link.
import React from "react"
import { BiErrorCircle, BiLink, BiUpload, BiX } from "react-icons/bi"
import useMediaQuery from "react-use-media-query-ts"
import { cn } from "@/lib/utils"
import { IMPORT_MODE_LABELS, type ImportMode } from "@/lib/gtfs-validation/importFlow"
import ExampleDatasets from "./ExampleDatasets"
import ImportModeControl from "./ImportModeControl"

export const URL_FIELD_LABEL = "Paste a GTFS zip URL"
export const URL_FIELD_PLACEHOLDER = "Paste a GTFS zip URL or choose a file"
// Under 640 px the long placeholder does not fit beside the button at 16 px: the short one does.
export const URL_FIELD_PLACEHOLDER_SHORT = "Paste a GTFS zip URL"
export const LOAD_URL_LABEL = "Load URL"
export const CHOOSE_FILE_LABEL = "Choose file"
export const CLEAR_URL_LABEL = "Clear URL"
export const DROP_LABEL = "Drop the GTFS zip"

interface ImportBarProps {
  url: string
  onUrlChange: (url: string) => void
  // Why the last URL was refused or failed to download; shown under the row.
  urlError: string | null
  onUrlSubmit: () => void
  // The field; Clear URL puts focus back in it.
  urlFieldRef: React.MutableRefObject<HTMLInputElement | null>
  handleFileUpload: React.ChangeEventHandler<HTMLInputElement>
  // A file dropped on the page (the first one); undefined when the drop held no file.
  handleFileDrop: (file: File | undefined) => void
  handleExampleFileUpload: (url: string) => void
  // The row's one button (Choose file or Load URL), which gets focus back after a cancelled prompt
  // or a closed report.
  uploadButtonRef?: React.Ref<HTMLButtonElement>
  mode: ImportMode
  onModeChange: (mode: ImportMode) => void
  // The CLI dashboard has no mode.
  showMode: boolean
  // The storage note, under the bar.
  children?: React.ReactNode
}

const holdsFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes("Files"))

// A dialog is open: the validation report, the memory prompt or any other (the Examples menu is a
// role=menu popover, not one of these).
const dialogOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null

// While a dialog is open, a file dragged over the page is refused: no overlay, no import, and the
// browser does not open the zip either (the drag is cancelled with dropEffect "none"). Returns
// whether the event was refused.
const refuseUnderDialog = (event: DragEvent) => {
  if (!holdsFiles(event) || !dialogOpen()) return false
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = "none"
  return true
}

// Refuses file drags and drops while a dialog is open, for when the import bar (which also does it,
// in usePageFileDrop) is not on the page: under the memory prompt.
export function useRefuseFileDropsUnderDialogs(active: boolean) {
  React.useEffect(() => {
    if (!active) return
    const events = ["dragenter", "dragover", "drop"] as const
    for (const type of events) window.addEventListener(type, refuseUnderDialog)
    return () => {
      for (const type of events) window.removeEventListener(type, refuseUnderDialog)
    }
  }, [active])
}

// Whether a file is being dragged over the page. Counted per element entered and left, so moving
// between children does not flicker; leaving the window (no related target) or dropping ends it.
// Under an open dialog the page takes no file (refuseUnderDialog).
function usePageFileDrop(onDrop: (file: File | undefined) => void) {
  const [dragging, setDragging] = React.useState(false)
  const onDropRef = React.useRef(onDrop)
  onDropRef.current = onDrop
  React.useEffect(() => {
    let depth = 0
    const enter = (event: DragEvent) => {
      if (refuseUnderDialog(event)) {
        depth = 0
        setDragging(false)
        return
      }
      if (!holdsFiles(event)) return
      event.preventDefault()
      depth += 1
      setDragging(true)
    }
    const over = (event: DragEvent) => {
      if (refuseUnderDialog(event)) {
        setDragging(false)
        return
      }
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
      if (refuseUnderDialog(event)) {
        depth = 0
        setDragging(false)
        return
      }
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

// The row's button and its invisible sizers share this box (one grid cell, so one width).
const IMPORT_BUTTON_BOX =
  "col-start-1 row-start-1 inline-flex h-12 items-center justify-center gap-1.5 whitespace-nowrap rounded-r-lg border px-4 text-base font-semibold"

// Under 640 px the label goes without its icon, so the field keeps room for its placeholder at 390 px
// (redesign2/U3/runs/before-1: 126 px of room at 390 px beside a 116 px button).
function ImportButtonLabel({ link }: { link: boolean }) {
  const Icon = link ? BiLink : BiUpload
  return (
    <>
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0 max-sm:hidden" />
      {link ? LOAD_URL_LABEL : CHOOSE_FILE_LABEL}
    </>
  )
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
  // What the row's button does: load the link once the field holds one, else choose a file.
  const hasLink = url.trim() !== ""
  const wide = useMediaQuery("(min-width: 640px)")

  return (
    <div className="flex w-full flex-col gap-2" data-testid="import-bar">
      <input type="file" accept=".zip" ref={fileInputRef} hidden onChange={handleFileUpload} />
      <form
        noValidate
        className="flex w-full items-stretch"
        onSubmit={(event) => {
          event.preventDefault()
          // Enter in an empty field does nothing: no error, no file picker.
          if (hasLink) onUrlSubmit()
        }}
      >
        <div
          data-testid="url-group"
          className={cn(
            "flex h-12 min-w-0 flex-1 items-center rounded-l-lg border border-r-0 bg-background ring-offset-background transition-[border-color,box-shadow] focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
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
            placeholder={wide ? URL_FIELD_PLACEHOLDER : URL_FIELD_PLACEHOLDER_SHORT}
            value={url}
            onChange={(event) => onUrlChange(event.target.value)}
            aria-invalid={urlError ? true : undefined}
            aria-describedby={urlError ? errorId : undefined}
            className="h-full min-w-0 flex-1 rounded-l-lg bg-transparent pl-3 pr-1 text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground"
          />
          {url !== "" && (
            <button
              type="button"
              aria-label={CLEAR_URL_LABEL}
              title={CLEAR_URL_LABEL}
              onClick={() => {
                onUrlChange("")
                urlFieldRef.current?.focus()
              }}
              className="mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BiX aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </div>
        {/* One grid cell for the button and two invisible copies of its labels: the cell takes the
            wider label's width, so the button keeps one width while its label changes. */}
        <div className="grid shrink-0">
          <button
            ref={uploadButtonRef}
            type={hasLink ? "submit" : "button"}
            data-testid="upload-file"
            data-action={hasLink ? "url" : "file"}
            onClick={hasLink ? undefined : () => fileInputRef.current?.click()}
            className={cn(
              IMPORT_BUTTON_BOX,
              "w-full border-foreground bg-foreground text-background ring-offset-background transition-shadow hover:shadow-[0_0_0_2px_hsl(var(--background)),0_0_0_3px_hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            )}
          >
            <ImportButtonLabel link={hasLink} />
          </button>
          {[false, true].map((link) => (
            <span
              key={String(link)}
              aria-hidden="true"
              className={cn(IMPORT_BUTTON_BOX, "pointer-events-none invisible select-none")}
            >
              <ImportButtonLabel link={link} />
            </span>
          ))}
        </div>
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
