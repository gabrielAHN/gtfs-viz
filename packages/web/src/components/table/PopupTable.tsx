import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { DATA_STATUS, WHEELCHAIR_STATUS } from "@/components/style"
import { cn } from "@/lib/utils"
import { MarkIcon, markEdge } from "@/client/Routes/noticeMarks"
import { codeTitle, type Severity } from "@/lib/gtfs-validation"

// A row the validation notice a link came from is about: keyed by the row's column key.
// `note` is a short line under the label; `fromFeed` says the value shown is the feed file's, not the
// database's.
export type PopupMark = { code: string; severity: Severity; note?: string; fromFeed?: boolean }

function PopupTable({
  Data,
  ColumnsData,
  ColumnName,
  Marks,
}: {
  Data: any
  ColumnsData: string[]
  ColumnName: string[]
  Marks?: Record<string, PopupMark>
}) {
  if (!Data) {
    return null
  }

  const ColumnData = ColumnName.reduce<Record<string, string>>((obj, key, index) => {
    obj[key] = ColumnsData[index]
    return obj
  }, {})

  const getPathwaysStatusLabel = (emoji: string): string => {
    const baseName = DATA_STATUS[emoji]?.name
    if (!baseName) return emoji

    if (emoji === "✅") return "Complete Pathways"
    if (emoji === "❌") return "No Pathways"
    if (emoji === "🟡") return "Some Pathways"

    return baseName
  }

  const getWheelchairStatusLabel = (emoji: string): string => {
    return WHEELCHAIR_STATUS[emoji]?.name || emoji
  }

  const getEditStatusLabel = (status: string): string => {
    switch (status) {
      case "edit":
        return "Edited Existing"
      case "new":
      case "new edit":
        return "New"
      default:
        return status
    }
  }

  const renderCellValue = (columnKey: string, value: any) => {
    if (value == null) return "-"

    const valueStr = String(value)

    if (columnKey === "pathways_status") {
      const label = getPathwaysStatusLabel(valueStr)
      return (
        <span className="inline-block relative group" data-tooltip={label}>
          {valueStr}
          <span className="invisible group-hover:visible absolute left-1/2 -translate-x-1/2 bottom-full mb-2 px-2 py-1 bg-popover text-popover-foreground text-xs rounded whitespace-nowrap z-50 border shadow-md">
            {label}
          </span>
        </span>
      )
    }

    if (columnKey === "wheelchair_status") {
      const label = getWheelchairStatusLabel(valueStr)
      return (
        <span className="inline-block relative group" data-tooltip={label}>
          {valueStr}
          <span className="invisible group-hover:visible absolute left-1/2 -translate-x-1/2 bottom-full mb-2 px-2 py-1 bg-popover text-popover-foreground text-xs rounded whitespace-nowrap z-50 border shadow-md">
            {label}
          </span>
        </span>
      )
    }

    if (columnKey === "status") {
      const label = getEditStatusLabel(valueStr)
      return (
        <span className="inline-block relative group" data-tooltip={label}>
          {valueStr}
          <span className="invisible group-hover:visible absolute left-1/2 -translate-x-1/2 bottom-full mb-2 px-2 py-1 bg-popover text-popover-foreground text-xs rounded whitespace-nowrap z-50 border shadow-md">
            {label}
          </span>
        </span>
      )
    }

    return valueStr
  }

  return (
    <div className="w-full border rounded-md overflow-hidden">
      <Table>
        <TableBody>
          {Object.entries(ColumnData).map(([column, columnKey], index, array) => {
            const mark = Marks?.[columnKey]
            return (
              <TableRow
                key={column}
                data-field={columnKey}
                data-notice-highlight={mark?.code}
                data-value-source={mark?.fromFeed ? "feed" : undefined}
                className={cn(
                  "bg-inherit",
                  index === 0 && "first:rounded-t-md",
                  index === array.length - 1 && "last:rounded-b-md",
                  // A marked row keeps its colours on hover (the mark is the look, not the hover).
                  mark && "hover:bg-inherit",
                )}
              >
                <TableCell
                  className={cn("font-medium", mark && ["border-l-4", markEdge(mark.severity)])}
                >
                  <span className="flex flex-wrap items-center gap-x-2">
                    {column}
                    {mark ? <MarkIcon code={mark.code} severity={mark.severity} /> : null}
                  </span>
                  {mark ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {codeTitle(mark.code)}
                    </span>
                  ) : null}
                  {mark?.fromFeed ? (
                    <span
                      data-feed-note
                      className="block text-xs font-normal text-muted-foreground"
                    >
                      Value from the feed file (routes.txt)
                    </span>
                  ) : null}
                  {mark?.note ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {mark.note}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right">
                  {renderCellValue(columnKey, Data[columnKey])}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
export default PopupTable
