/**
 * Field tab tables that may run wider than their panel (FIELD.md §2.2): the first column (row
 * names) stays pinned while the numbers scroll under it, and the scroller keeps its bar visible so
 * the hidden columns are evident. The pinned cell turns opaque (`bg-card`) only while the table
 * overflows (`Table watchOverflow` sets the flag), so a table that fits keeps the panel's light.
 */
export const PINNED_CELL = 'sticky left-0 z-10 in-data-[overflowing]:bg-card';

/** The scroller's props for such a table: `<Table {...WIDE_TABLE_PROPS}>`. */
export const WIDE_TABLE_PROPS = { containerClassName: 'scrollbar-visible', watchOverflow: true } as const;
