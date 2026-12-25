// The fixes of validation notices on the Edits page: the Validation page's Fix (`/export?fix=<notice
// key>`) and Fix all (`fix=all`) open it with every edit of the fix, the problem next to what fixes
// it. Nothing is saved until Save; Run validation validates the feed as it would be with the edits
// and says what becomes of the notices (lib/duckdb/DataEditing/fixEdits.ts).
import { useEffect, useMemo, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import NoticeWarning from "@/client/ValidationReport/NoticeWarning"
import { Button } from "@/components/ui/button"
import { invalidateFeedQueries, useDuckDB } from "@/context/duckdb.client"
import { subscribeEditsChanged } from "@/lib/duckdb/DataEditing/editsState"
import {
  checkFixes,
  type FixCheck,
  type FixPlan,
  type PlannedEdit,
  planFixes,
  saveFixes,
} from "@/lib/duckdb/DataEditing/fixEdits"
import { codeTitle } from "@/lib/gtfs-validation/entities"
import { columnLabel } from "@/lib/gtfs-validation/fieldLabels"
import {
  checkText,
  countText,
  editRowLabel,
  FIX_ALL,
  noticesToFix,
  planText,
  skippedLines,
  spellingNote,
} from "@/lib/gtfs-validation/fixText"
import { useRecheckState } from "@/lib/gtfs-validation/recheckState"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import { cn } from "@/lib/utils"
import ShowMore from "./ShowMore"

const EDITS_PAGE_SIZE = 25

const LINK_CLASS =
  "font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4 hover:decoration-foreground"

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Planned = { plan: FixPlan } | { error: string }

type Check =
  | { state: "running" }
  | { state: "done"; result: FixCheck }
  | { state: "failed"; message: string }

// `check`: undefined while the recheck runs, null when the report could not be brought up to date.
type Saved = { fix?: string; edits: number; check?: FixCheck | null }

// A value as the file has it: its spaces and line breaks are often what is wrong with it. `word`: what
// stands for a value that is not text (an empty one, a whole row).
function Value({
  value,
  word,
  tone,
}: {
  value?: string | null
  word?: string
  tone: "problem" | "fix"
}) {
  const Tag = tone === "problem" ? "del" : "ins"
  return (
    <Tag
      className={cn(
        "whitespace-pre-wrap rounded box-decoration-clone px-1 py-0.5 no-underline [overflow-wrap:anywhere]",
        value ? "font-mono" : "italic",
        tone === "problem"
          ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
          : "bg-green-50 font-medium text-green-800 dark:bg-green-950/40 dark:text-green-300",
      )}
    >
      {value || (word ?? "empty")}
    </Tag>
  )
}

// On a phone the field and the notice stand under the row's name: the problem and the fix keep the
// width.
function EditRow({ edit, codes }: { edit: PlannedEdit; codes: boolean }) {
  const field = edit.field === null ? "Whole row" : columnLabel(edit.field)
  const notice = edit.codes.map(codeTitle).join(", ")
  return (
    <tr className="border-b align-top last:border-0" data-testid="fix-edit">
      <th scope="row" className="px-2 py-1.5 font-normal [overflow-wrap:anywhere]">
        <span className="block font-medium">{editRowLabel(edit)}</span>
        <span className="block sm:hidden">{field}</span>
        <span className="block text-muted-foreground">{edit.filename}</span>
        {codes && <span className="mt-1 block sm:hidden">{notice}</span>}
      </th>
      <td
        className="hidden px-2 py-1.5 sm:table-cell"
        title={edit.field ?? undefined}
        data-field={edit.field ?? undefined}
      >
        {field}
      </td>
      <td className="max-w-xs px-2 py-1.5" data-testid="fix-old">
        {edit.field === null ? (
          <Value word="In the file" tone="problem" />
        ) : (
          <Value value={edit.oldValue} tone="problem" />
        )}
      </td>
      <td className="max-w-xs px-2 py-1.5" data-testid="fix-new">
        {edit.field === null ? (
          <Value word="Deleted" tone="fix" />
        ) : (
          <Value value={edit.newValue} tone="fix" />
        )}
      </td>
      {codes && <td className="hidden px-2 py-1.5 sm:table-cell">{notice}</td>}
    </tr>
  )
}

const COLUMNS = [
  { label: "Row", phone: true },
  { label: "Field", phone: false },
  { label: "Problem", phone: true },
  { label: "Fix", phone: true },
]
const NOTICE_COLUMN = { label: "Notice", phone: false }

function EditsTable({ edits, codes }: { edits: readonly PlannedEdit[]; codes: boolean }) {
  const [shown, setShown] = useState(EDITS_PAGE_SIZE)
  const visible = edits.slice(0, shown)
  return (
    <div className="flex flex-col gap-2">
      <div className="max-w-full overflow-x-auto rounded-md border bg-background">
        <table className="w-full table-fixed text-left text-xs sm:table-auto">
          <caption className="sr-only">The edits that fix the problem</caption>
          <thead>
            <tr className="border-b bg-muted/50 text-muted-foreground">
              {[...COLUMNS, ...(codes ? [NOTICE_COLUMN] : [])].map(({ label, phone }) => (
                <th
                  key={label}
                  scope="col"
                  className={cn("px-2 py-1.5 font-medium", !phone && "hidden sm:table-cell")}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((edit) => (
              <EditRow
                key={`${edit.filename} ${editRowLabel(edit)} ${edit.field ?? ""}`}
                edit={edit}
                codes={codes}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore
        shown={visible.length}
        total={edits.length}
        pageSize={EDITS_PAGE_SIZE}
        onMore={() => setShown((count) => count + EDITS_PAGE_SIZE)}
      />
    </div>
  )
}

function CheckResult({ check, note }: { check: FixCheck; note?: string }) {
  const { good, lines } = checkText(check)
  return (
    <div
      data-testid="fix-check"
      data-good={good}
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        good
          ? "border-green-600/50 bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-100"
          : "border-yellow-400 bg-yellow-50 text-yellow-900 dark:bg-yellow-900/20 dark:text-yellow-100",
      )}
    >
      {[...lines, ...(note ? [note] : [])].map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )
}

export default function FixReview({ fix, onSaved }: { fix?: string; onSaved: () => void }) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const db = duckDB?.db
  const queryClient = useQueryClient()
  const validation = useValidationStatus()
  const outdated = Boolean(validation?.outdated)
  const { running: rechecks, trials } = useRecheckState()
  const all = fix === FIX_ALL
  const notices = useMemo(
    () =>
      noticesToFix(
        validation?.outcome.status === "complete" ? validation.outcome.notices : null,
        fix,
        validation?.leftOut,
      ),
    [validation, fix],
  )
  const [planned, setPlanned] = useState<Planned | null>(null)
  const [check, setCheck] = useState<Check | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  // Edits made meanwhile (a Revert further down the page) change what the fix has to do, and what a
  // saved one did to the report.
  const [edits, setEdits] = useState(0)
  const savingRef = useRef(false)
  const checking = useRef<AbortController | null>(null)
  const panel = useRef<HTMLElement>(null)
  // An edit saved before this one is being checked: the report is about to change.
  const waiting = rechecks > trials && !saving && saved?.fix !== fix

  useEffect(
    () =>
      subscribeEditsChanged(() => {
        if (savingRef.current) return
        setEdits((count) => count + 1)
        setSaved(null)
      }),
    [],
  )

  useEffect(() => {
    if (!conn || notices.length === 0 || outdated || waiting) {
      setPlanned(null)
      return
    }
    let stale = false
    planFixes(conn, notices, validation?.leftOut ?? []).then(
      (plan) => {
        if (!stale) setPlanned({ plan })
      },
      (error) => {
        if (!stale) setPlanned({ error: errorText(error) })
      },
    )
    return () => {
      stale = true
      checking.current?.abort()
      checking.current = null
      setCheck(null)
    }
  }, [conn, notices, validation?.leftOut, edits, outdated, waiting])

  // The page opened for a fix, or a fix was saved: a screen reader and the keyboard start here.
  useEffect(() => {
    if (fix || saved) panel.current?.focus({ preventScroll: true })
  }, [fix, saved === null])

  if (!fix && !saved) return null

  const plan = planned && "plan" in planned ? planned.plan : null
  const fixing = plan?.notices.length ?? 0
  const running = check?.state === "running"

  const runValidation = async () => {
    if (!plan) return
    const controller = new AbortController()
    checking.current = controller
    setCheck({ state: "running" })
    const show = (next: Check | null) => {
      if (checking.current !== controller) return
      checking.current = null
      setCheck(next)
    }
    try {
      show({ state: "done", result: await checkFixes(db, plan, controller.signal) })
    } catch (error) {
      show(controller.signal.aborted ? null : { state: "failed", message: errorText(error) })
    }
  }

  const save = async () => {
    if (!plan || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      const { rechecked } = await saveFixes(db, conn, plan)
      const own: Saved = { fix, edits: plan.edits.length }
      setSaved(own)
      onSaved()
      void invalidateFeedQueries(queryClient)
      // Not when another save or edit came meanwhile.
      const checked = (result: FixCheck | null) =>
        setSaved((last) => (last === own ? { ...own, check: result } : last))
      void rechecked.then(checked, () => checked(null))
    } catch (error) {
      setSaveError(errorText(error))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const back = (label: string) => (
    <Link
      to="/validation"
      search={fix && !all && notices[0] ? { code: notices[0].code, notice: fix } : {}}
      className={LINK_CLASS}
    >
      {label}
    </Link>
  )

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-labelledby="fix-review"
      data-testid="fix-review"
      className="mb-5 flex flex-col gap-3 rounded-md border p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {!fix && saved ? (
        <>
          <h2 id="fix-review" className="text-lg font-bold">
            {`Saved ${countText(saved.edits, "edit")}`}
          </h2>
          <div role="status" className="text-sm" data-testid="fix-saved">
            {saved.check === undefined ? (
              <p>Checking…</p>
            ) : saved.check === null ? (
              <p>The validation report could not be brought up to date.</p>
            ) : (
              <CheckResult check={saved.check} />
            )}
          </div>
          <p className="text-sm">{back("Back to Validation")}</p>
        </>
      ) : (
        <>
          <h2 id="fix-review" className="text-lg font-bold">
            {!all ? "Fix" : fixing > 0 ? `Fix ${countText(fixing, "notice")}` : "Fix all"}
          </h2>
          {outdated ? (
            <p className="text-sm" data-testid="fix-outdated">
              The validation report may be out of date. Validate the edited feed again to see what
              is left to fix. {back("Back to Validation")}
            </p>
          ) : waiting ? (
            <p role="status" className="text-sm text-muted-foreground" data-testid="fix-waiting">
              Bringing the validation report up to date…
            </p>
          ) : notices.length === 0 ? (
            <p className="text-sm" data-testid="fix-none">
              {validation?.fixesDropped
                ? "Some fixes may be missing from the report. Validate the feed again to find them."
                : all
                  ? "No notice in the validation report has a fix."
                  : "The validation report no longer has this notice, or it has no fix now."}{" "}
              {back("Back to Validation")}
            </p>
          ) : (
            <>
              {!all && (
                <NoticeWarning notice={notices[0]}>
                  <p className="text-sm" data-testid="fix-description">
                    <span className="font-medium">Fix:</span> {notices[0].fix?.description}
                  </p>
                </NoticeWarning>
              )}
              {!planned ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Loading the fix…
                </p>
              ) : !plan ? (
                <p role="alert" className="text-sm text-destructive">
                  {`Could not read the rows to fix: ${"error" in planned ? planned.error : ""}`}
                </p>
              ) : (
                <>
                  {plan.edits.length > 0 && (
                    <>
                      <p className="text-sm text-muted-foreground" data-testid="fix-plan">
                        {`${planText(plan)}, not saved yet.`}
                      </p>
                      {all && spellingNote(plan) && (
                        <p className="text-sm" data-testid="fix-spelling">
                          {spellingNote(plan)}
                        </p>
                      )}
                      <EditsTable edits={plan.edits} codes={all} />
                    </>
                  )}
                  {plan.skipped.length > 0 && (
                    <div className="text-sm" role="note" data-testid="fix-skipped">
                      <p className="font-medium">Not fixed here:</p>
                      <ul className="list-disc pl-5">
                        {skippedLines(plan).map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
              <div role="status" data-testid="fix-status">
                {check?.state === "running" && <p className="text-sm">Checking…</p>}
                {check?.state === "done" && (
                  <CheckResult check={check.result} note="Nothing is saved yet." />
                )}
              </div>
              {check?.state === "failed" && (
                <p role="alert" className="break-words text-sm text-destructive">
                  {`Could not validate the fix: ${check.message}`}
                </p>
              )}
              {saveError && (
                <p role="alert" className="break-words text-sm text-destructive">
                  {`Nothing was saved: ${saveError}`}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {plan && plan.edits.length > 0 && (
                  <>
                    <Button onClick={() => void save()} disabled={saving || running || !db}>
                      {saving ? "Saving…" : "Save"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={saving || !db}
                      onClick={() => (running ? checking.current?.abort() : void runValidation())}
                    >
                      {running ? "Stop" : "Run validation"}
                    </Button>
                  </>
                )}
                <span className="px-2 text-sm">{back("Cancel")}</span>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
