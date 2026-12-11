// The landing page's drop zone: one button that opens the file picker (click, Enter or Space) and
// takes a zip dropped on it. The hidden file input does the picking, as before.
import React from "react"

import { BiUpload } from "react-icons/bi"
import { cn } from "@/lib/utils"

export const UPLOAD_LABEL = "Upload GTFS zip"

interface UploadFileProps {
  handleFileUpload: React.ChangeEventHandler<HTMLInputElement>
  // A file dropped on the zone (the first one); undefined when the drop held no file. Without it
  // the zone only opens the picker.
  handleFileDrop?: (file: File | undefined) => void
  // The upload button, which gets focus back when the validation report closes.
  uploadButtonRef?: React.Ref<HTMLButtonElement>
}

const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes("Files")

export default function UploadFile({
  handleFileUpload,
  handleFileDrop,
  uploadButtonRef,
}: UploadFileProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const hintId = React.useId()

  const dropEnabled = Boolean(handleFileDrop)
  // A zip dropped beside the zone must not make the browser open (download) it instead.
  React.useEffect(() => {
    if (!dropEnabled) return
    const keep = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
    }
    window.addEventListener("dragover", keep)
    window.addEventListener("drop", keep)
    return () => {
      window.removeEventListener("dragover", keep)
      window.removeEventListener("drop", keep)
    }
  }, [dropEnabled])

  return (
    <div className="w-full">
      <input type="file" accept=".zip" ref={fileInputRef} hidden onChange={handleFileUpload} />
      <button
        ref={uploadButtonRef}
        type="button"
        aria-label={UPLOAD_LABEL}
        aria-describedby={handleFileDrop ? hintId : undefined}
        data-testid="upload-dropzone"
        data-dragging={dragging ? "true" : "false"}
        onClick={() => fileInputRef.current?.click()}
        onDragEnter={(event) => {
          if (!handleFileDrop || !holdsFiles(event)) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragOver={(event) => {
          if (!handleFileDrop || !holdsFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
          setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          handleFileDrop?.(event.dataTransfer.files?.[0])
        }}
        className={cn(
          "flex w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          dragging
            ? "border-primary bg-primary/15"
            : "border-muted-foreground/60 bg-background hover:border-primary hover:bg-muted/40",
        )}
      >
        <BiUpload aria-hidden="true" className="h-6 w-6 text-muted-foreground" />
        <span className="text-base font-semibold leading-tight">{UPLOAD_LABEL}</span>
        {handleFileDrop && (
          <span id={hintId} className="text-xs text-muted-foreground">
            or drop it here
          </span>
        )}
      </button>
    </div>
  )
}
