// The preview under a selected notice on the Validation page: its warning (severity, title, one-line
// description; NoticeWarning), an Open link to the page in GTFS Viz that shows the notice's subject,
// and what the notice is about, one view at a time (NoticePanel): the feed rows with the fields at
// fault marked, a calendar notice's service calendar, a map when it has a place. The page the link
// opens shows the notice's subject with what is at fault marked, and the notice in its validation
// section (SubjectStatus). A notice no page shows says why instead of the link. Whether a page shows
// it is read from the app's current data (fetchValidationLinks) when the preview opens.
import { useEffect, useMemo, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { BiRightArrowAlt } from "react-icons/bi"
import { useDuckDB } from "@/context/duckdb.client"
import { fetchValidationLinks } from "@/lib/duckdb/DataFetching/fetchValidationLinks"
import {
  codeTitle,
  noticeFields,
  noticeFilename,
  noticeSubjects,
} from "@/lib/gtfs-validation/entities"
import {
  focusedNoticeLink,
  linkIds,
  linkStopTimeRow,
  linkSubjects,
} from "@/lib/gtfs-validation/links"
import { noticeKey } from "@/lib/gtfs-validation/noticeKey"
import { noticePanelPlan } from "@/lib/gtfs-validation/noticePanel"
import type { NoticeRow } from "@/lib/gtfs-validation/report"
import NoticePanel from "./NoticePanel"
import NoticeWarning from "./NoticeWarning"

// Why no page shows a notice: what a notice about no row is about, a file left out of the import,
// or no page at all (a shape no trip uses, an entity that is no longer in the data).
const noPageText = (notice: NoticeRow, leftOut: readonly string[]): string => {
  if (noticeSubjects(notice).length === 0) {
    return noticePanelPlan(notice).about ?? "No page in GTFS Viz shows it."
  }
  const file = noticeFilename(notice)
  if (file && leftOut.includes(file)) {
    return `${file} was left out of the import: no page in GTFS Viz shows it.`
  }
  return "No page in GTFS Viz shows it."
}

type NoticePreviewProps = {
  id: string
  notice: NoticeRow
  // The files left out of the import (their rows are not in GTFS Viz).
  leftOut: readonly string[]
  // The row's subject as the table shows it, for the region's name.
  subject: string
}

export default function NoticePreview({ id, notice, leftOut, subject }: NoticePreviewProps) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const ready = !!conn && (duckDB?.initialized ?? false)
  const subjects = useMemo(() => noticeSubjects(notice), [notice])
  // Feed rows or a map to show: a notice about no row (an unknown column) has neither.
  const plan = useMemo(() => noticePanelPlan(notice), [notice])
  const rows = plan.parts.length > 0 || plan.geometry !== null
  const fields = useMemo(() => noticeFields(notice), [notice])
  const edited = notice.origin === "edit"
  const key = noticeKey(notice)
  const ids = useMemo(() => {
    const stopTimeRow = linkStopTimeRow(notice.code, fields, { edited })
    return linkIds(linkSubjects(notice.code, subjects), stopTimeRow === null ? [] : [stopTimeRow])
  }, [notice.code, fields, subjects, edited])
  const { data: lookup, isError } = useQuery({
    queryKey: ["validationLinks", notice.code, ids],
    queryFn: () => fetchValidationLinks(conn, ids),
    enabled: ready && subjects.length > 0,
    // The data changes with edits: read it again each time the preview opens.
    gcTime: 0,
  })
  const link = lookup
    ? focusedNoticeLink(notice.code, subjects, lookup, fields, { edited, noticeKey: key })
    : null
  const state =
    subjects.length === 0 || isError ? "none" : !lookup ? "loading" : link ? "link" : "none"

  // The preview is as wide as the notice table's visible part, not the whole (scrolling) table.
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | undefined>()
  useEffect(() => {
    const scroller = wrapper.current?.parentElement?.closest(".overflow-x-auto")
    if (!scroller) return
    const measure = () => setWidth(scroller.clientWidth - 2)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={wrapper}
      id={id}
      role="region"
      aria-label={`${codeTitle(notice.code)}: ${subject}`}
      tabIndex={-1}
      data-testid="notice-preview"
      data-state={state}
      className="sticky left-0 border-l-4 border-l-primary/60 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      style={width ? { width } : undefined}
    >
      <NoticeWarning notice={notice}>
        {state === "loading" ? (
          <div className="h-5 w-40 animate-pulse rounded bg-muted" aria-hidden="true" />
        ) : link ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Link
              to={link.target.to as string}
              params={link.target.params as never}
              search={link.target.search as never}
              data-testid="notice-open"
              className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-foreground"
            >
              {link.label}
              <BiRightArrowAlt className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
            {link.target.note && (
              <span
                className="text-xs text-muted-foreground [overflow-wrap:anywhere]"
                data-testid="link-note"
              >
                {link.target.note}
              </span>
            )}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground" data-testid="notice-no-page">
            {noPageText(notice, leftOut)}
          </p>
        )}
        {rows && <NoticePanel id={`${id}-rows`} notice={notice} leftOut={leftOut} />}
      </NoticeWarning>
    </div>
  )
}
