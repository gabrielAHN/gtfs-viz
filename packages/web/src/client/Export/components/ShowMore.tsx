import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"

// The end of a list that shows a page of rows at a time: a validation's Fix all can save tens of
// thousands of edits. The count stays after the last page, for a screen reader to say and to take the
// focus of the button, which goes.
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
  const count = useRef<HTMLParagraphElement>(null)
  if (shown >= total && !asked) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p
        ref={count}
        tabIndex={-1}
        className="rounded text-xs text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-live="polite"
      >
        {`Showing ${shown.toLocaleString()} of ${total.toLocaleString()}`}
      </p>
      {shown < total && (
        <Button
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => {
            setAsked(true)
            if (shown + pageSize >= total) count.current?.focus()
            onMore()
          }}
        >
          {`Show ${Math.min(pageSize, total - shown).toLocaleString()} more`}
        </Button>
      )}
    </div>
  )
}
