import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { StoredValidation } from "@/lib/gtfs-validation/status"
import ValidationReportView, {
  ValidationReportDownloads,
  hasDownloads,
} from "@/client/ValidationReport/ValidationReportView"

interface ValidationReportDialogProps {
  // The stored validation of the feed that failed to import; the dialog is closed while null.
  validation: StoredValidation | null
  open: boolean
  onClose: () => void
  // Where focus goes when the dialog closes, in order: the first element still on the page wins.
  // The element focused when it opened (the progress view's Cancel button) is gone by then, so
  // without this focus falls back to the page.
  returnFocusTo?: React.RefObject<HTMLElement | null>[]
}

// The failure viewer: the report of a feed that could not be imported, on the importer page.
export default function ValidationReportDialog({
  validation,
  open,
  onClose,
  returnFocusTo = [],
}: ValidationReportDialogProps) {
  const importError = validation?.importError

  return (
    <Dialog open={open && Boolean(validation)} onOpenChange={(next) => !next && onClose()}>
      {validation && (
        <DialogContent
          hideCloseButton
          className="max-w-2xl max-h-[90vh] flex flex-col"
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo.map((ref) => ref.current).find((el) => el?.isConnected)
            if (!target) return
            event.preventDefault()
            target.focus()
          }}
          onKeyDown={(event) => {
            // Radix closes on Escape only once its layer bookkeeping has re-rendered after opening;
            // while the page is busy that lags, and the key is dropped. It marks the keys it handles
            // (defaultPrevented), so close here only when it did not.
            if (event.key === "Escape" && !event.defaultPrevented) onClose()
          }}
        >
          <DialogHeader>
            <DialogTitle>Validation report</DialogTitle>
            <DialogDescription>
              {validation.label}, checked against the MobilityData GTFS rules for the eight files
              GTFS Viz imports, for service on {validation.outcome.date}.
            </DialogDescription>
          </DialogHeader>

          {importError && (
            <div
              role="alert"
              className="rounded-md border-2 border-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 px-3 py-2 text-sm text-yellow-900 dark:text-yellow-100"
            >
              <span className="font-semibold">{importError.title}</span>: this feed could not be
              imported. The report below lists the GTFS problems the validator found.
            </div>
          )}

          <div className="flex min-h-0 flex-col overflow-y-auto">
            <ValidationReportView validation={validation} showDownloads={false} />
          </div>

          <DialogFooter className="gap-2 sm:gap-2 flex-wrap">
            {hasDownloads(validation) && <ValidationReportDownloads validation={validation} />}
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
