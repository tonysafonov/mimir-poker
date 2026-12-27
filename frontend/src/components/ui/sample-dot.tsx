import { cn } from "@/lib/utils"
import { t } from "@/lib/i18n"

/**
 * The hollow dot that marks a small sample on the readable screens (docs/specs/MODERN-UI.md
 * "Stats", "Small samples"): it stands where Hand2Note prints the sample number. With `n`, the
 * number is in the hover and read out; without it the dot is decoration (the cell says it).
 * Bottom-aligned for a flex row; pass `inline` for running text (`inline-flex`: here `inline-block`
 * is also the inline-size utility of the `--spacing-block` token).
 */
export function SampleDot({ n, inline = false, className }: { n?: string; inline?: boolean; className?: string }) {
  const label = n ? t("Small sample ({n}).", { n }) : undefined
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
      className={cn(
        "size-1.5 shrink-0 rounded-pill border border-current text-subtle-foreground",
        inline ? "ml-1 inline-flex align-[0.15em]" : "mb-1.5 block",
        className,
      )}
    />
  )
}
