import { useId } from "react"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { setRouteLineOptions, useRouteLineOptions } from "./routeLineOptions"

/** The switches for the route lines, in the legend of each map that has them. */
export default function RouteLineSwitches({ id, className }: { id?: string; className?: string }) {
  const ownId = useId()
  const prefix = id ?? ownId
  const { separate, labels } = useRouteLineOptions()
  const switches = [
    {
      id: `${prefix}-cleanup-toggle`,
      text: "Separate Route(s)",
      checked: separate,
      set: (checked: boolean) => setRouteLineOptions({ separate: checked }),
    },
    {
      id: `${prefix}-labels-toggle`,
      text: "Route Labels",
      hint: separate ? "Shown when zoomed in" : "Only for separate routes",
      checked: separate && labels,
      // On one shared line, the labels of all its routes would be in one place.
      disabled: !separate,
      set: (checked: boolean) => setRouteLineOptions({ labels: checked }),
    },
  ]
  return (
    <div className={cn("space-y-1.5", className)}>
      {switches.map(({ id, text, hint, checked, disabled, set }) => (
        <div key={id} className="flex items-center justify-between gap-2" title={hint}>
          <Label
            htmlFor={id}
            className={cn(
              "text-xs text-muted-foreground",
              disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
            )}
          >
            {text}
          </Label>
          {hint && (
            <span id={`${id}-hint`} className="sr-only">
              {hint}
            </span>
          )}
          <Switch
            id={id}
            checked={checked}
            disabled={disabled}
            onCheckedChange={set}
            aria-describedby={hint && `${id}-hint`}
          />
        </div>
      ))}
    </div>
  )
}
