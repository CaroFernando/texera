/** Pages are 1-based. An empty result still has one (empty) page. */
export function pageCount(totalRows: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(totalRows / pageSize));
}

/** Inclusive 1-based row range shown on a page; {from: 0, to: 0} when there are no rows. */
export function rowRange(pageIndex: number, pageSize: number, totalRows: number): { from: number; to: number } {
  if (totalRows <= 0 || pageSize <= 0) return { from: 0, to: 0 };
  const from = (pageIndex - 1) * pageSize + 1;
  const to = Math.min(pageIndex * pageSize, totalRows);
  return { from, to };
}

export function rowRangeLabel(pageIndex: number, pageSize: number, totalRows: number): string {
  const { from, to } = rowRange(pageIndex, pageSize, totalRows);
  const n = (v: number) => v.toLocaleString("en-US");
  return from === 0 ? "No rows" : `Rows ${n(from)}–${n(to)} of ${n(totalRows)}`;
}
