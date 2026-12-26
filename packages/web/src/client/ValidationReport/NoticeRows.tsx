// The troubled rows of one notice code: each notice with the entity it is about and its fields. On
// the Validation page each row is selectable: selecting it opens a preview under it (the
// warning, an Open link to the page that shows the notice, its feed rows and map; NoticePreview.tsx),
// one per table at
// a time. `selected` (the page's notice= parameter) opens that notice's row, brings it into view
// and focuses its preview. A notice with a fix has a Fix link: it opens the Edits page with the
// fix's edits next to what they change (FixReview.tsx). The table scrolls both ways in its own box:
// an opened code is no taller than the box, and its sideways scrollbar is on screen.
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { BiChevronDown, BiChevronRight } from "react-icons/bi"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { noticeFields, noticeSubjects, subjectLabel } from "@/lib/gtfs-validation/entities"
import { fieldLabel } from "@/lib/gtfs-validation/fieldLabels"
import { isFixable } from "@/lib/gtfs-validation/fixes"
import { noticeKey } from "@/lib/gtfs-validation/noticeKey"
import { valueText } from "@/lib/gtfs-validation/noticePanel"
import type { NoticeRow } from "@/lib/gtfs-validation/report"
import NoticePreview from "./NoticePreview"

export const NOTICE_PAGE_SIZE = 25

const MAX_VALUE_CHARS = 60

// The union of the notices' field names, in the order they first appear.
export const noticeColumns = (rows: readonly NoticeRow[]): string[] => {
  const columns: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(noticeFields(row))) {
      if (!seen.has(key)) {
        seen.add(key)
        columns.push(key)
      }
    }
  }
  return columns
}

const plural = (count: number) => count.toLocaleString()

const subjectText = (row: NoticeRow, index: number): string => {
  const subject = noticeSubjects(row)[0]
  return subject ? subjectLabel(subject) : `Notice ${index + 1}`
}

type NoticeRowsProps = {
  id: string
  code: string
  rows: readonly NoticeRow[]
  // Whether the rows open a preview with a link into the imported dataset (the Validation page);
  // the importer's dialog has none.
  inFeed: boolean
  // Whether a notice with a fix has a Fix button.
  canFix: boolean
  // The files left out of the import (their rows are not in GTFS Viz).
  leftOut?: readonly string[]
  // A notice key (noticeKey.ts) whose row opens selected; a key no row has selects nothing.
  selected?: string | null
}

export default function NoticeRows({
  id,
  code,
  rows,
  inFeed,
  canFix,
  leftOut = [],
  selected = null,
}: NoticeRowsProps) {
  const [shown, setShown] = useState(NOTICE_PAGE_SIZE)
  const visible = useMemo(() => rows.slice(0, shown), [rows, shown])
  const columns = useMemo(() => noticeColumns(visible), [visible])
  const fixes = canFix && visible.some((row) => isFixable(row, leftOut))
  const baseId = useId()
  // The notice whose preview is open (a recheck gives new notice objects, which close it).
  const [openRow, setOpenRow] = useState<NoticeRow | null>(null)
  const open = openRow === null ? -1 : visible.indexOf(openRow)
  const boxRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>())
  const panelRef = useRef<HTMLTableRowElement>(null)

  // The open row and its preview stay in view in the box: the row under the table's head, the preview
  // as far as it fits below it. Again when the preview grows, as its feed rows and its map load after
  // it opens, but not once the reader has scrolled the box, until a press or a key in the preview (its
  // Map tab, which opens on the press, not on the click). Only the box scrolls, never the page.
  useLayoutEffect(() => {
    const box = boxRef.current
    const head = box?.querySelector("thead")
    const row = rowRefs.current.get(open)
    const preview = panelRef.current?.querySelector("[data-testid=notice-preview]")
    if (!box || !head || !row || !preview) return
    const aboveRow = () => row.getBoundingClientRect().top - head.getBoundingClientRect().bottom
    const hidden = () =>
      preview.getBoundingClientRect().bottom -
      (box.getBoundingClientRect().top + box.clientTop + box.clientHeight)
    // Closing a preview above the row can leave the row above the box's visible part.
    if (aboveRow() < 0) box.scrollTop += aboveRow()
    let height = 0
    let left = box.scrollTop
    const follow = () => {
      left = box.scrollTop
    }
    const observer = new ResizeObserver(() => {
      const grown = preview.getBoundingClientRect().height - height
      height += grown
      // Not where it was left: the reader scrolled it. (A preview that got shorter can also leave the box
      // less far to scroll.)
      const end = box.scrollHeight - box.clientHeight
      if (Math.abs(box.scrollTop - Math.min(left, end)) > 1) return
      const by = grown > 0 ? Math.min(hidden(), aboveRow()) : 0
      // Setting scrollTop, also to what it is, can end a turn of the wheel.
      if (by > 0) box.scrollTop += by
      follow()
    })
    observer.observe(preview)
    preview.addEventListener("mousedown", follow)
    preview.addEventListener("keydown", follow)
    return () => {
      observer.disconnect()
      preview.removeEventListener("mousedown", follow)
      preview.removeEventListener("keydown", follow)
    }
  }, [open])

  // Arriving with notice=<key>: show enough rows to include it and open it, once per key; the
  // effect below then brings it into view and focuses its preview.
  const handled = useRef<string | null>(null)
  const [focusPending, setFocusPending] = useState(false)
  const target = useMemo(() => {
    if (!inFeed || !selected) return -1
    return rows.findIndex((row) => noticeKey(row) === selected)
  }, [rows, selected, inFeed])
  useEffect(() => {
    if (target < 0 || handled.current === selected) return
    handled.current = selected
    if (target >= shown) setShown(Math.ceil((target + 1) / NOTICE_PAGE_SIZE) * NOTICE_PAGE_SIZE)
    setOpenRow(rows[target])
    setFocusPending(true)
  }, [target, selected, rows, shown])
  // Once the preview is rendered and after the page's own scroll to the code row (one frame), the
  // table's box comes into view (the row is in view in it: the effect above) and the preview gets the
  // focus. The effect depends on the open row only, not on `rows` (a new array on each of the
  // parent's renders), so its frames are cancelled only when the open row changes or the table goes,
  // and StrictMode's simulated remount (effects cleaned up, then run again) schedules them again.
  useEffect(() => {
    if (!focusPending || open < 0) return
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        const panel = panelRef.current?.querySelector<HTMLElement>("[data-testid=notice-preview]")
        if (!panel) return
        boxRef.current?.scrollIntoView({ block: "start" })
        panel.focus({ preventScroll: true })
        setFocusPending(false)
      })
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [focusPending, open])

  const panelId = (index: number) => `${baseId}-notice-${index}`
  // A row the user opens or closes is theirs: no focus is moved for the link any more.
  const toggle = (row: NoticeRow, isOpen: boolean) => {
    setFocusPending(false)
    setOpenRow(isOpen ? null : row)
  }

  return (
    <div id={id} className="flex flex-col gap-2 p-2" data-testid={`notices-${code}`}>
      <div
        ref={boxRef}
        // Without select buttons (the importer's dialog) the box takes the focus itself, so the keys
        // scroll it.
        {...(inFeed ? {} : { tabIndex: 0, role: "region", "aria-label": `Notices of ${code}` })}
        data-testid="notice-box"
        // scroll-pt: a focused button is never under the table's head. The preview finds the box by
        // overflow-x-auto (NoticePreview.tsx), so not overflow-auto.
        className="scrollbar-visible max-h-[70vh] max-w-full scroll-mt-24 scroll-pt-9 overflow-x-auto overflow-y-auto rounded-md border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <table className="w-max min-w-full text-left text-xs">
          <caption className="sr-only">{`Notices of ${code}`}</caption>
          {/* The head stays at the top of the box (a border would scroll away with the rows). */}
          <thead className="sticky top-0 z-10 bg-background [&_th]:shadow-[inset_0_-1px_0_hsl(var(--border))]">
            <tr className="bg-muted/50 text-muted-foreground">
              <th scope="col" className="px-2 py-1.5 font-medium">
                Subject
              </th>
              {fixes && (
                <th scope="col" className="px-2 py-1.5 font-medium">
                  Fix
                </th>
              )}
              {columns.map((column) => (
                <th
                  key={column}
                  scope="col"
                  title={column}
                  data-field={column}
                  className="whitespace-nowrap px-2 py-1.5 font-medium"
                >
                  {fieldLabel(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => {
              const fields = noticeFields(row)
              const isOpen = inFeed && open === index
              const subject = subjectText(row, index)
              return (
                <Fragment key={index}>
                  <tr
                    ref={(element: HTMLTableRowElement | null) => {
                      if (element) rowRefs.current.set(index, element)
                      else rowRefs.current.delete(index)
                    }}
                    data-testid="notice-row"
                    data-notice-key={inFeed ? noticeKey(row) : undefined}
                    data-selected={isOpen ? "true" : undefined}
                    // The whole row selects too; the Subject button is the accessible control.
                    onClick={
                      inFeed
                        ? (event) => {
                            if ((event.target as HTMLElement).closest("a, button")) return
                            toggle(row, isOpen)
                          }
                        : undefined
                    }
                    className={cn(
                      "border-b last:border-0 align-top",
                      inFeed && "cursor-pointer",
                      // Selected: its own background, stronger than hover's.
                      isOpen ? "bg-muted" : inFeed && "hover:bg-muted/40",
                    )}
                  >
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {inFeed ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={panelId(index)}
                          data-testid="notice-select"
                          onClick={() => toggle(row, isOpen)}
                          className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {isOpen ? (
                            <BiChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <BiChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                          )}
                          {subject}
                        </button>
                      ) : (
                        subject
                      )}
                      {row.origin === "edit" && (
                        <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-[10px]">
                          Edited
                        </Badge>
                      )}
                    </td>
                    {fixes && (
                      <td className="px-2 py-1">
                        {isFixable(row, leftOut) && (
                          <Button
                            asChild
                            variant="outline"
                            size="sm"
                            className="h-6 px-2.5 text-xs"
                          >
                            <Link
                              to="/export"
                              search={{ fix: noticeKey(row) }}
                              aria-label={`Fix ${subject}`}
                              data-testid="notice-fix"
                            >
                              Fix
                            </Link>
                          </Button>
                        )}
                      </td>
                    )}
                    {columns.map((column) => {
                      const full = valueText(fields[column])
                      const text =
                        full.length > MAX_VALUE_CHARS ? `${full.slice(0, MAX_VALUE_CHARS)}…` : full
                      return (
                        <td
                          key={column}
                          title={full.length > MAX_VALUE_CHARS ? full : undefined}
                          className="whitespace-nowrap px-2 py-1.5 font-mono"
                        >
                          {text}
                        </td>
                      )
                    })}
                  </tr>
                  {isOpen && (
                    <tr
                      ref={panelRef}
                      data-testid="notice-preview-row"
                      className="border-b bg-muted/20"
                    >
                      <td colSpan={columns.length + (fixes ? 2 : 1)} className="p-0">
                        <NoticePreview
                          id={panelId(index)}
                          notice={row}
                          leftOut={leftOut}
                          subject={subject}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {`Showing ${plural(visible.length)} of ${plural(rows.length)}`}
        </p>
        {rows.length > visible.length && (
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => setShown((count) => count + NOTICE_PAGE_SIZE)}
          >
            {`Show ${NOTICE_PAGE_SIZE} more`}
          </Button>
        )}
      </div>
    </div>
  )
}
