// A notice's warning: its severity, title and code, the one-line description and, with `fields`,
// the notice's values as the notice has them. The Validation page's preview of a selected notice
// shows it without the values. `compact` puts it on one line (the severity icon, the title, the
// description; the code on the title's hover), for a page's validation section (SubjectStatus).
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { codeTitle, noticeFields } from "@/lib/gtfs-validation/entities"
import { noticeDescription } from "@/lib/gtfs-validation/noticeDescriptions"
import { fieldLabel } from "@/lib/gtfs-validation/fieldLabels"
import { valueText } from "@/lib/gtfs-validation/noticePanel"
import type { NoticeRow, Severity } from "@/lib/gtfs-validation/report"
import { MarkIcon } from "@/client/Routes/noticeMarks"

const SEVERITY_LABELS: Record<Severity, string> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}

export const severityOf = (value: string): Severity =>
  value === "ERROR" || value === "WARNING" ? value : "INFO"

export default function NoticeWarning({
  notice,
  fields = false,
  compact = false,
  className,
  children,
}: {
  notice: NoticeRow
  // Whether the notice's values are listed under the description.
  fields?: boolean
  // One line: the icon (named by severity and title), the title and the description.
  compact?: boolean
  className?: string
  // What follows the warning (its links and buttons).
  children?: ReactNode
}) {
  const severity = severityOf(notice.severity)
  const description = noticeDescription(notice.code)
  const values = fields ? Object.entries(noticeFields(notice)) : []
  if (compact) {
    return (
      <section
        className={cn("min-w-0 space-y-1", className)}
        data-testid="notice-warning"
        data-severity={SEVERITY_LABELS[severity]}
      >
        <p className="text-xs leading-5">
          <span className="mr-1.5 inline-flex align-[-3px]">
            <MarkIcon code={notice.code} severity={severity} />
          </span>
          <span className="font-semibold" data-testid="notice-title" title={notice.code}>
            {codeTitle(notice.code)}
          </span>
          {description && (
            <>
              <span className="text-muted-foreground" aria-hidden="true">
                {" · "}
              </span>
              <span className="text-muted-foreground" data-testid="notice-description">
                {description}
              </span>
            </>
          )}
        </p>
        {children}
      </section>
    )
  }
  return (
    // A code or an id can be wider than a phone's screen, with no space in it. break-words breaks it in
    // running text. An item of a flex row takes [overflow-wrap:anywhere] itself: on the section, that
    // would squeeze every flex row's short words too (the calendar's weekdays).
    <section
      className={cn("space-y-2 break-words", className)}
      data-testid="notice-warning"
      data-severity={SEVERITY_LABELS[severity]}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <MarkIcon code={notice.code} severity={severity} />
        <span className="text-xs font-medium" data-testid="notice-severity">
          {SEVERITY_LABELS[severity]}
        </span>
        <h4 className="text-sm font-semibold" data-testid="notice-title">
          {codeTitle(notice.code)}
        </h4>
        <code className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {notice.code}
        </code>
      </div>
      {description && (
        <p className="text-sm" data-testid="notice-description">
          {description}
        </p>
      )}
      {values.length > 0 && (
        <dl
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs"
          data-testid="notice-fields"
        >
          {values.map(([name, value]) => (
            <div key={name} className="contents" data-field={name}>
              <dt className="text-muted-foreground" title={name}>
                {fieldLabel(name)}
              </dt>
              <dd className="whitespace-pre-wrap break-all font-mono">{valueText(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  )
}
