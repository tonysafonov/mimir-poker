"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Sets `data-overflowing` on the scroller while the table is wider than it, so a pinned first
 * column can turn opaque only then (`in-data-[overflowing]:bg-card`) and stay see-through on a
 * table that fits.
 */
function useOverflowFlag(ref: React.RefObject<HTMLDivElement | null>, on: boolean) {
  React.useEffect(() => {
    const el = ref.current
    if (!on || !el || typeof ResizeObserver === "undefined") return
    const check = () => {
      if (el.scrollWidth > el.clientWidth + 1) el.setAttribute("data-overflowing", "")
      else el.removeAttribute("data-overflowing")
    }
    const ro = new ResizeObserver(check)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    check()
    return () => ro.disconnect()
  }, [ref, on])
}

function Table({ className, containerClassName, watchOverflow = false, ...props }: React.ComponentProps<"table"> & {
  /** Classes of the scrolling wrapper (e.g. `scrollbar-visible` where columns may run past the edge). */
  containerClassName?: string
  /** Mark the scroller `data-overflowing` while the table is wider than it (see useOverflowFlag). */
  watchOverflow?: boolean
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  useOverflowFlag(ref, watchOverflow)
  return (
    <div
      ref={ref}
      data-slot="table-container"
      className={cn("relative w-full overflow-x-auto", containerClassName)}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-xs", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-muted/50 border-t font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors",
        className
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-foreground h-row-header px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-2 py-1.5 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("text-muted-foreground mt-4 text-xs", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
