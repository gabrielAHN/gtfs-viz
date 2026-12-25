import { useState } from "react"
import { Button } from "@/components/ui/button"

// The end of a list that shows a page of rows at a time: a validation's Fix all can save tens of
// thousands of edits. The count stays after the last page, so that a screen reader says it.
export default function ShowMore({
  shown,
  total,
  pageSize,
  onMore,
}: {
  shown: number
  total: number
  pageSize: number
  onMore: () => void
}) {
  const [asked, setAsked] = useState(false)
  if (shown >= total && !asked) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {`Showing ${shown.toLocaleString()} of ${total.toLocaleString()}`}
      </p>
      {shown < total && (
        <Button
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => {
            setAsked(true)
            onMore()
          }}
        >
          {`Show ${Math.min(pageSize, total - shown).toLocaleString()} more`}
        </Button>
      )}
    </div>
  )
}
