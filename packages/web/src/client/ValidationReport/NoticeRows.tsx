// The troubled rows of one notice code: each notice with the entity it is about, its fields and,
// on the Validation page, a link to the view in GTFS Viz that best shows it.
import { Fragment, useMemo, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useDuckDB } from "@/context/duckdb.client"
import { fetchValidationLinks } from "@/lib/duckdb/DataFetching/fetchValidationLinks"
import { noticeFields, noticeSubjects, subjectLabel } from "@/lib/gtfs-validation/entities"
import { fieldLabel } from "@/lib/gtfs-validation/fieldLabels"
import {
  emptyLinkLookup,
  linkIds,
  focusedNoticeLink,
  linkStopTimeRow,
  linkSubjects,
  type LinkLookup,
} from "@/lib/gtfs-validation/links"
import type { NoticeRow } from "@/lib/gtfs-validation/report"
import { useNoticePreviews } from "./NoticeMapPreview"

export const NOTICE_PAGE_SIZE = 25

const MAX_VALUE_CHARS = 60

// A notice value as shown: strings, numbers and booleans as they are, anything else as JSON.
const valueText = (value: unknown): string => {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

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

type NoticeSectionProps = {
  // Element id, so the code row's button can name what it expands.
  id: string
  code: string
  // The notices on screen, and how many the code has.
  visible: readonly NoticeRow[]
  total: number
  onShowMore: () => void
}

type NoticeTableProps = NoticeSectionProps & {
  // null while the links load; undefined when the table has no Open column.
  lookup: LinkLookup | null | undefined
}

const plural = (count: number) => count.toLocaleString()

function NoticeTable({ id, code, visible, total, onShowMore, lookup }: NoticeTableProps) {
  const columns = useMemo(() => noticeColumns(visible), [visible])
  const showLinks = lookup !== undefined
  const preview = useNoticePreviews(code, visible, showLinks)

  return (
    <div id={id} className="flex flex-col gap-2 p-2" data-testid={`notices-${code}`}>
      <div className="max-w-full overflow-x-auto rounded-md border bg-background">
        <table className="w-max min-w-full text-left text-xs">
          <caption className="sr-only">{`Notices of ${code}`}</caption>
          <thead>
            <tr className="border-b bg-muted/50 text-muted-foreground">
              {showLinks && (
                <th scope="col" className="px-2 py-1.5 font-medium">
                  Open
                </th>
              )}
              <th scope="col" className="px-2 py-1.5 font-medium">
                Subject
              </th>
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
              const subject = noticeSubjects(row)[0]
              const fields = noticeFields(row)
              const link = lookup
                ? focusedNoticeLink(row.code, noticeSubjects(row), lookup, fields, {
                    edited: row.origin === "edit",
                  })
                : null
              return (
                <Fragment key={index}>
                  <tr className="border-b last:border-0 align-top">
                    {showLinks && (
                      <td className="whitespace-nowrap px-2 py-1.5" data-testid="notice-open-cell">
                        {link ? (
                          <>
                            <Link
                              to={link.target.to as string}
                              params={link.target.params as never}
                              search={link.target.search as never}
                              aria-label={link.label}
                              className="font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4 hover:decoration-foreground"
                            >
                              Open
                            </Link>
                            {link.target.note && (
                              <span className="ml-2 text-muted-foreground" data-testid="link-note">
                                {link.target.note}
                              </span>
                            )}
                          </>
                        ) : lookup === null && subject ? (
                          <span aria-hidden="true" className="text-muted-foreground">
                            …
                          </span>
                        ) : null}
                        {preview.toggle(row, index)}
                      </td>
                    )}
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {subject ? subjectLabel(subject) : "—"}
                      {row.origin === "edit" && (
                        <Badge variant="secondary" className="ml-2 px-1.5 py-0 text-[10px]">
                          Edited
                        </Badge>
                      )}
                    </td>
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
                  {preview.panel(index, columns.length + 2)}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {`Showing ${plural(visible.length)} of ${plural(total)}`}
        </p>
        {total > visible.length && (
          <Button variant="outline" size="sm" className="h-8" onClick={onShowMore}>
            {`Show ${NOTICE_PAGE_SIZE} more`}
          </Button>
        )}
      </div>
    </div>
  )
}

// The notice table with Open links, whose lookup is read from the dataset for the rows on screen.
function LinkedNoticeTable(props: NoticeSectionProps) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const ids = useMemo(
    () =>
      linkIds(
        props.visible.flatMap((row) => linkSubjects(row.code, noticeSubjects(row))),
        props.visible.flatMap((row) => {
          const stopTimeRow = linkStopTimeRow(row.code, noticeFields(row), {
            edited: row.origin === "edit",
          })
          return stopTimeRow === null ? [] : [stopTimeRow]
        }),
      ),
    [props.visible],
  )
  const { data, isError } = useQuery({
    queryKey: ["validationLinks", props.code, ids],
    queryFn: () => fetchValidationLinks(conn, ids),
    enabled: !!conn && (duckDB?.initialized ?? false),
    placeholderData: (previous) => previous,
  })
  return <NoticeTable {...props} lookup={data ?? (conn && !isError ? null : emptyLinkLookup())} />
}

type NoticeRowsProps = {
  id: string
  code: string
  rows: readonly NoticeRow[]
  // Whether the table has Open links (the Validation page); the importer's dialog has none.
  links: boolean
}

export default function NoticeRows({ links, rows, ...props }: NoticeRowsProps) {
  const [shown, setShown] = useState(NOTICE_PAGE_SIZE)
  const visible = useMemo(() => rows.slice(0, shown), [rows, shown])
  const section = {
    ...props,
    visible,
    total: rows.length,
    onShowMore: () => setShown((count) => count + NOTICE_PAGE_SIZE),
  }
  return links ? (
    <LinkedNoticeTable {...section} />
  ) : (
    <NoticeTable {...section} lookup={undefined} />
  )
}
