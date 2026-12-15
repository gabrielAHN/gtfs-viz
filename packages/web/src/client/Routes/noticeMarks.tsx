// The route views' marks for the data a validation notice is about. Arriving from an Open link on
// the Validation page (the URL's noticeCode and noticeSubject), the field at fault carries
// data-notice-highlight="<code>": a bar and ring in the severity's colour and a small severity icon
// that names the notice ("Warning: Expired calendar"). Nothing changes on hover. The marks end when
// the user selects something else (the link's subject is no longer the selection) and a code the
// subject has no notice of marks nothing.
import { useEffect, useMemo, type RefObject } from "react"
import { useRouterState } from "@tanstack/react-router"
import { BiError, BiErrorCircle, BiInfoCircle } from "react-icons/bi"
import { cn } from "@/lib/utils"
import { codeTitle, type EntityRef, type NoticeRow, type Severity } from "@/lib/gtfs-validation"
import { noticesAtFault } from "@/lib/gtfs-validation/fieldMarks"
import {
  parseNoticeFocus,
  useSubjectNotices,
  type NoticeFocus,
} from "@/lib/gtfs-validation/subjectStatus"

const SEVERITY_NAMES: Record<Severity, string> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}

// The mark's colour: >= 3:1 against the page in both themes (red-700 / amber-700 / sky-700 on the
// cream light background; the 400 shades on the dark one), the text beside it keeps its own colour.
export const markEdge = (severity: Severity): string =>
  severity === "ERROR"
    ? "border-red-700 dark:border-red-400"
    : severity === "WARNING"
      ? "border-amber-700 dark:border-amber-400"
      : "border-sky-700 dark:border-sky-400"

export const markRing = (severity: Severity): string =>
  severity === "ERROR"
    ? "ring-red-700 dark:ring-red-400"
    : severity === "WARNING"
      ? "ring-amber-700 dark:ring-amber-400"
      : "ring-sky-700 dark:ring-sky-400"

const markInk = (severity: Severity): string =>
  severity === "ERROR"
    ? "text-red-700 dark:text-red-400"
    : severity === "WARNING"
      ? "text-amber-700 dark:text-amber-400"
      : "text-sky-700 dark:text-sky-400"

// The mark's name: "Warning: Expired calendar".
export const markName = (code: string, severity: Severity): string =>
  `${SEVERITY_NAMES[severity]}: ${codeTitle(code)}`

export function MarkIcon({
  code,
  severity,
  className,
}: {
  code: string
  severity: Severity
  className?: string
}) {
  const Icon =
    severity === "ERROR" ? BiErrorCircle : severity === "WARNING" ? BiError : BiInfoCircle
  return (
    <span
      role="img"
      aria-label={markName(code, severity)}
      data-notice-severity={severity}
      className={cn("inline-flex shrink-0", markInk(severity), className)}
    >
      <Icon aria-hidden="true" className="h-4 w-4" />
    </span>
  )
}

// The notice an Open link came from, from the URL (every view keeps it; the layout route validates it).
export const useNoticeFocus = (): NoticeFocus | null => {
  const code = useRouterState({ select: (state) => (state.location.search as any)?.noticeCode })
  const subject = useRouterState({
    select: (state) => (state.location.search as any)?.noticeSubject,
  })
  return useMemo(
    () => parseNoticeFocus({ noticeCode: code, noticeSubject: subject }),
    [code, subject],
  )
}

// The stored notices to mark for `subject`: those of the linked code, when the link was for it.
export const useNoticesAtFault = (subject: EntityRef | null): NoticeRow[] => {
  const focus = useNoticeFocus()
  const found = useSubjectNotices(subject ? [subject] : [])
  const key = subject ? `${subject.kind}:${subject.id}` : ""
  return useMemo(
    () =>
      subject && found.state === "issues" ? noticesAtFault(found.notices, focus, subject) : [],
    [found, focus, key],
  )
}

// Brings the first mark inside `ref` into view when the marks change (a mark that is already on
// screen does not move the page).
export const useScrollToMark = (ref: RefObject<HTMLElement | null>, marked: string) => {
  useEffect(() => {
    if (!marked) return
    const frame = requestAnimationFrame(() => {
      ref.current
        ?.querySelector<HTMLElement>("[data-notice-highlight]")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" })
    })
    return () => cancelAnimationFrame(frame)
  }, [ref, marked])
}
