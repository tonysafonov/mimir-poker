import * as React from "react"
import { cn } from "@/lib/utils"
import { useStatAppearanceVersion } from "@/lib/format/use-appearance"
import {
  formatHands,
  formatStatValue,
  sampleOpacity,
  shouldShowSample,
} from "@/lib/h2n-format"
import { t } from "@/lib/i18n"
import { SampleDot } from "./sample-dot"

export type StatValueFormat = "pct" | "number" | "bb100"
export type StatValueTone = "default" | "pos" | "neg" | "zero" | "muted"

export interface StatValueParts {
  /** Formatted value ("23", "9.5", "--"). */
  text: string
  /** Small trailing sample number, or null when not shown. */
  sampleText: string | null
  /** No value ("--"). */
  noValue: boolean
  /** Low sample: draw the value in the subtle text level (not by lowering opacity). */
  dim: boolean
}

export interface StatValueRules {
  /**
   * Dim small samples (default true). Hand2Note's Reports screens turn dimming off (their
   * appearance config has a dim threshold of 0 and opacity 1).
   */
  dimSmallSample?: boolean
  /** Show the small sample number below the threshold (default true). Off in the split grids. */
  showSmallSample?: boolean
  /** Already formatted text (any ValueFormat); `format` is ignored then. */
  text?: string
}

/** Pure display rule for a stat value and its sample size. */
export function statValueParts(
  value: number | null | undefined,
  sample: number | null | undefined,
  format: StatValueFormat = "pct",
  rules: StatValueRules = {},
): StatValueParts {
  const s = sample ?? null
  let text: string
  if (rules.text !== undefined) text = rules.text
  else if (format === "bb100") text = formatStatValue(value, "bb100", s)
  else if (format === "number") text = formatHands(value)
  else text = formatStatValue(value, "percent", s)
  const noValue = text === "--"
  return {
    text,
    sampleText: (rules.showSmallSample ?? true) && !noValue && shouldShowSample(s) ? String(s) : null,
    noValue,
    dim: (rules.dimSmallSample ?? true) && sampleOpacity(s) < 1,
  }
}

const toneClass: Record<StatValueTone, string> = {
  default: "",
  pos: "text-money-pos",
  neg: "text-money-neg",
  zero: "text-money-zero",
  muted: "text-muted-foreground",
}

export interface StatValueProps extends Omit<React.ComponentProps<"span">, "children">, StatValueRules {
  value: number | null | undefined
  /** Opportunities behind the value. */
  sample?: number | null
  format?: StatValueFormat
  tone?: StatValueTone
  /** Force the sample to be shown whenever it is above zero. */
  showSample?: boolean
  /** A hollow dot in place of the small sample number, the number in its hover (the readable screens). */
  sampleDot?: boolean
}

export function StatValue({
  value,
  sample,
  format = "pct",
  tone = "default",
  showSample,
  dimSmallSample,
  showSmallSample,
  sampleDot = false,
  text,
  className,
  ...props
}: StatValueProps) {
  useStatAppearanceVersion()
  const parts = statValueParts(value, sample, format, { dimSmallSample, showSmallSample, text })
  const sampleText =
    parts.sampleText ?? (showSample && sample != null && sample > 0 && !parts.noValue ? String(sample) : null)
  // A low sample is drawn in the subtle level; so is "--" unless it carries a tone (a winnings "--" is negative).
  const subtle = parts.dim || (parts.noValue && tone === "default")
  return (
    <span
      data-slot="stat-value"
      data-sample={sample ?? undefined}
      className={cn("tabular-nums", subtle ? "text-subtle-foreground" : toneClass[tone], className)}
      {...props}
    >
      {parts.text}
      {sampleText !== null && sampleDot && <SampleDot n={sampleText} inline />}
      {sampleText !== null && !sampleDot && (
        <>
          <span aria-hidden className="ml-0.5 align-sub text-2xs text-sample">
            {sampleText}
          </span>
          <span className="sr-only"> ({t("n")}={sampleText})</span>
        </>
      )}
    </span>
  )
}
