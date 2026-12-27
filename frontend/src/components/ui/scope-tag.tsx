import type { ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * A quiet outlined tag that says where something applies or what it reaches ("All workspaces",
 * "This computer", "My Game only"), with the full explanation in a tooltip. Settings sections and
 * Data actions use it. Needs a TooltipProvider above (the frame has one).
 */
export function ScopeTag({ icon, label, help, tone = "neutral", className }: {
  icon?: ReactNode
  label: string
  help?: string
  /** `warn`: the action can't be undone (Clear hands, Delete). */
  tone?: "neutral" | "warn"
  className?: string
}) {
  const tag = (
    <span
      tabIndex={help ? 0 : undefined}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-pill border px-1.5 text-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3 [&_svg]:shrink-0",
        tone === "warn" ? "border-money-neg/40 text-money-neg" : "border-border-subtle text-muted-foreground",
        className,
      )}
    >
      {icon}
      <span className="max-w-48 truncate">{label}</span>
    </span>
  )
  if (!help) return tag
  return (
    <Tooltip>
      <TooltipTrigger asChild>{tag}</TooltipTrigger>
      <TooltipContent className="max-w-xs">{help}</TooltipContent>
    </Tooltip>
  )
}
