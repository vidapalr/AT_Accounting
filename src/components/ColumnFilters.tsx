"use client";

import { useEffect } from "react";

/**
 * A filter box under every column heading of the lists on a page (owner, 4 Dec 2026): type in the Customer column
 * to see only that customer's rows, in the Date column for a day, and so on; boxes in several columns work together.
 * Added to any table with a heading row and at least MIN_ROWS rows, unless it (or a parent) has data-no-filters.
 * Forms laid out as tables (typing quantities, choosing items) are left alone, unless the table has data-filters. Filters the rows on the page only.
 */
const MIN_ROWS = 5;
const MARK = "data-colfilter";
const HIDDEN = "data-col-hidden";

function eligible(table: HTMLTableElement): boolean {
  if (table.closest("[data-no-filters]")) return false;
  const head = headerRow(table);
  if (!head || head.cells.length < 2) return false;
  const body = table.tBodies[0];
  if (!body || body.rows.length < MIN_ROWS) return false;
  // data-filters: a list with a small form in some rows (for example Pay refund) still gets filters.
  if (!table.hasAttribute("data-filters") && body.querySelector("input:not([type=hidden]):not([type=checkbox]), select, textarea")) return false;
  return true;
}

function headerRow(table: HTMLTableElement): HTMLTableRowElement | null {
  const rows = table.tHead ? Array.from(table.tHead.rows).filter((r) => !r.hasAttribute(MARK)) : [];
  return rows[rows.length - 1] ?? null;
}

/** Column number of each header cell (a heading spanning two columns covers both). */
function columns(head: HTMLTableRowElement): Array<{ start: number; span: number; label: string }> {
  let at = 0;
  return Array.from(head.cells).map((c) => {
    const col = { start: at, span: c.colSpan || 1, label: (c.textContent ?? "").trim() };
    at += col.span;
    return col;
  });
}

/** The text of the cell sitting in column `index` (body cells may span columns too). */
function cellText(row: HTMLTableRowElement, start: number, span: number): string {
  let at = 0;
  let out = "";
  for (const c of Array.from(row.cells)) {
    const end = at + (c.colSpan || 1);
    if (end > start && at < start + span) out += ` ${c.textContent ?? ""}`;
    at = end;
  }
  return out.toLowerCase();
}

export default function ColumnFilters() {
  useEffect(() => {
    const root = document.querySelector("main") ?? document.body;
    if (!document.getElementById("colfilter-style")) {
      const st = document.createElement("style");
      st.id = "colfilter-style";
      st.textContent = `tr[${HIDDEN}]{display:none!important}
tr[${MARK}] th{padding:4px 6px!important;background:#f8fafc;font-weight:400}
tr[${MARK}] input{width:100%;min-width:60px;box-sizing:border-box;padding:6px 8px;font-size:14px;border:1px solid #cbd5e1;border-radius:6px;background:#fff}
@media print{tr[${MARK}]{display:none!important}}`;
      document.head.appendChild(st);
    }
    const values = new WeakMap<HTMLTableElement, string[]>();

    const apply = (table: HTMLTableElement) => {
      const head = headerRow(table);
      if (!head) return;
      const cols = columns(head);
      const typed = values.get(table) ?? [];
      const active = cols.map((c, i) => ({ ...c, words: (typed[i] ?? "").toLowerCase().split(/\s+/).filter(Boolean) })).filter((c) => c.words.length);
      for (const body of Array.from(table.tBodies)) {
        for (const row of Array.from(body.rows)) {
          if (row.querySelector("td[colspan]") && row.cells.length === 1) continue; // "nothing here" rows
          const ok = active.every((c) => { const t = cellText(row, c.start, c.span); return c.words.every((w) => t.includes(w)); });
          if (ok) row.removeAttribute(HIDDEN); else row.setAttribute(HIDDEN, "1");
        }
      }
    };

    const add = (table: HTMLTableElement) => {
      if (table.tHead?.querySelector(`tr[${MARK}]`) || !eligible(table)) return;
      const head = headerRow(table)!;
      const cols = columns(head);
      const typed = values.get(table) ?? cols.map(() => "");
      values.set(table, typed);
      const tr = document.createElement("tr");
      tr.setAttribute(MARK, "1");
      tr.className = "no-print";
      cols.forEach((c, i) => {
        const th = document.createElement("th");
        th.colSpan = c.span;
        if (c.label && !/^(actions?|edit|open|view)$/i.test(c.label)) {
          const input = document.createElement("input");
          input.type = "search";
          input.placeholder = "Filter";
          input.setAttribute("aria-label", `Filter by ${c.label}`);
          input.value = typed[i] ?? "";
          input.addEventListener("input", () => { typed[i] = input.value; apply(table); });
          th.appendChild(input);
        }
        tr.appendChild(th);
      });
      table.tHead!.appendChild(tr);
      apply(table);
    };

    const scan = () => root.querySelectorAll<HTMLTableElement>("table").forEach((t) => { add(t); if (values.has(t)) apply(t); });
    scan();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new MutationObserver((records) => {
      // Our own changes (row hiding, the filter row) do not need another pass.
      if (records.every((r) => r.type === "attributes" || (r.target as HTMLElement).closest?.(`tr[${MARK}]`))) return;
      clearTimeout(timer);
      timer = setTimeout(scan, 150);
    });
    watch.observe(root, { childList: true, subtree: true });
    return () => { watch.disconnect(); clearTimeout(timer); };
  }, []);
  return null;
}
