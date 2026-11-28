"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

import { exportCell, exportFileName } from "@/lib/export-cells";

/**
 * "Download PDF / Excel" on every page that shows a table or a printable document (bill, purchase, expense,
 * pay slip...). Works from what the page shows, so every screen gets it without its own code:
 * - Excel: each table becomes a sheet; money and numbers stay numbers.
 * - PDF: a document page (it has a letterhead) is saved as it prints, no buttons; a list is saved as clean tables.
 */
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

function pageRoot(): HTMLElement | null {
  return document.querySelector("main");
}

function hidden(el: Element): boolean {
  return Boolean(el.closest(".no-print, [data-no-export]"));
}

function exportTables(root: HTMLElement): HTMLTableElement[] {
  return [...root.querySelectorAll("table")].filter((t) => !hidden(t) && t.rows.length > 0);
}

function pageTitle(root: HTMLElement): string {
  return (root.querySelector("h1")?.textContent ?? document.title ?? "Page").trim();
}

/** Text of a cell without buttons, form boxes or parts hidden from print. */
function cellText(cell: HTMLTableCellElement): string {
  const copy = cell.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("button, select, input, textarea, .no-print, [data-no-export], script, style").forEach((n) => n.remove());
  return (copy.innerText || copy.textContent || "").replace(/\s+/g, " ").trim();
}

/** A cell that holds only links or buttons (View, Edit, Take payment...): not data. */
function onlyActions(cell: HTMLTableCellElement): boolean {
  const copy = cell.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("a, button, form, .no-print").forEach((n) => n.remove());
  return (copy.textContent ?? "").trim() === "";
}

function tableRows(table: HTMLTableElement): { head: string[][]; body: string[][] } {
  const out = rawRows(table);
  // Leave out columns that are only action links in every row (View / Edit / Take payment).
  const rows = [...table.rows].filter((tr) => !hidden(tr) && tr.parentElement?.tagName !== "THEAD" && ![...tr.cells].every((c) => c.tagName === "TH"));
  const width = Math.max(0, ...[...out.head, ...out.body].map((r) => r.length));
  const drop = new Set<number>();
  for (let c = 0; c < width; c++) {
    const cells = rows.map((tr) => tr.cells[c]).filter(Boolean);
    if (cells.length > 0 && cells.every((cell) => onlyActions(cell) && cell.querySelector("a, button"))) drop.add(c);
  }
  const keep = (r: string[]) => r.filter((_, i) => !drop.has(i));
  return { head: out.head.map(keep), body: out.body.map(keep) };
}

function rawRows(table: HTMLTableElement): { head: string[][]; body: string[][] } {
  const head: string[][] = [], body: string[][] = [];
  for (const tr of [...table.rows]) {
    if (hidden(tr)) continue;
    const cells: string[] = [];
    for (const c of [...tr.cells]) {
      cells.push(cellText(c));
      for (let i = 1; i < (c.colSpan || 1); i++) cells.push("");
    }
    const isHead = tr.parentElement?.tagName === "THEAD" || [...tr.cells].every((c) => c.tagName === "TH");
    (isHead && body.length === 0 ? head : body).push(cells);
  }
  return { head, body };
}

/** The heading just above a table, to name its sheet. */
function tableName(table: HTMLTableElement, n: number): string {
  let el: Element | null = table;
  for (let hops = 0; el && hops < 8; hops++) {
    let prev: Element | null = el.previousElementSibling;
    while (prev) {
      const h = prev.matches("h1,h2,h3,h4,summary") ? prev : prev.querySelector("h2,h3,h4");
      if (h?.textContent?.trim()) return h.textContent.trim();
      prev = prev.previousElementSibling;
    }
    el = el.parentElement;
  }
  return `Table ${n}`;
}

async function downloadExcel(root: HTMLElement) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  const title = pageTitle(root);
  const used = new Set<string>();
  exportTables(root).forEach((table, i) => {
    let name = tableName(table, i + 1).replace(/[[\]:*?/\\]/g, " ").slice(0, 28).trim() || `Table ${i + 1}`;
    while (used.has(name.toLowerCase())) name = `${name.slice(0, 25)} ${i + 1}`;
    used.add(name.toLowerCase());
    const sheet = book.addWorksheet(name);
    sheet.addRow([title]).font = { bold: true, size: 14 };
    sheet.addRow([`Downloaded ${today()}`]).font = { color: { argb: "FF64748B" } };
    sheet.addRow([]);
    const { head, body } = tableRows(table);
    for (const h of head) sheet.addRow(h).font = { bold: true };
    for (const r of body) {
      const row = sheet.addRow(r.map((t) => exportCell(t).value));
      r.forEach((t, c) => { if (exportCell(t).money) row.getCell(c + 1).numFmt = "#,##0.00;[Red]-#,##0.00"; });
    }
    sheet.columns.forEach((col) => {
      let w = 8;
      col.eachCell?.({ includeEmpty: false }, (cell) => { w = Math.max(w, Math.min(50, String(cell.value ?? "").length + 2)); });
      col.width = w;
    });
  });
  const buf = await book.xlsx.writeBuffer();
  save(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${exportFileName(title, today())}.xlsx`);
}

async function downloadPdf(root: HTMLElement) {
  const { jsPDF } = await import("jspdf");
  const title = pageTitle(root);
  const isDocument = Boolean(root.querySelector(".print-only")) || exportTables(root).length === 0;
  if (isDocument) {
    // As it prints: letterhead shown, buttons and screen-only parts hidden.
    const html2canvas = (await import("html2canvas-pro")).default;
    const canvas = await html2canvas(root, {
      scale: 2, backgroundColor: "#ffffff", useCORS: true,
      ignoreElements: (el) => el.classList?.contains("no-print") || el.hasAttribute?.("data-no-export"),
      onclone: (doc) => doc.documentElement.classList.add("pdf-capture"),
    });
    const pdf = new jsPDF({ unit: "mm", format: "a4" });
    const margin = 10, pageW = 210 - margin * 2, pageH = 297 - margin * 2;
    const pxPerMm = canvas.width / pageW;
    const slice = Math.floor(pageH * pxPerMm);
    for (let y = 0, page = 0; y < canvas.height; y += slice, page++) {
      const h = Math.min(slice, canvas.height - y);
      const part = document.createElement("canvas");
      part.width = canvas.width; part.height = h;
      part.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (page > 0) pdf.addPage();
      pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, pageW, h / pxPerMm);
    }
    pdf.save(`${exportFileName(title, today())}.pdf`);
    return;
  }
  // Lists: clean text tables, every column and row (₹ is written as Rs. because the PDF font has no ₹ sign).
  const autoTable = (await import("jspdf-autotable")).default;
  const tables = exportTables(root).map((t, i) => ({ name: tableName(t, i + 1), ...tableRows(t) }));
  const wide = tables.some((t) => (t.head[0]?.length ?? t.body[0]?.length ?? 0) > 7);
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: wide ? "landscape" : "portrait" });
  const rs = (s: string) => s.replace(/₹/g, "Rs.").replace(/−/g, "-");
  pdf.setFontSize(14); pdf.text(rs(title), 10, 14);
  pdf.setFontSize(9); pdf.text(`Downloaded ${today()}`, 10, 20);
  let y = 26;
  for (const t of tables) {
    if (tables.length > 1) { pdf.setFontSize(11); pdf.text(rs(t.name), 10, y); y += 4; }
    autoTable(pdf, {
      startY: y, head: t.head.map((r) => r.map(rs)), body: t.body.map((r) => r.map(rs)),
      styles: { fontSize: 8, cellPadding: 1.5 }, headStyles: { fillColor: [47, 111, 237] }, margin: { left: 10, right: 10 },
    });
    y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 8;
  }
  pdf.save(`${exportFileName(title, today())}.pdf`);
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function PageDownloads() {
  const pathname = usePathname();
  const [show, setShow] = useState({ pdf: false, excel: false });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const root = pageRoot();
    if (!root) return;
    const check = () => {
      const tables = exportTables(root).length > 0;
      const doc = Boolean(root.querySelector(".print-only"));
      setShow((cur) => (cur.excel === tables && cur.pdf === (tables || doc) ? cur : { excel: tables, pdf: tables || doc }));
    };
    check();
    const watch = new MutationObserver(check);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [pathname]);

  if (!show.pdf && !show.excel) return null;
  const run = (kind: "PDF" | "Excel") => async () => {
    const root = pageRoot();
    if (!root || busy) return;
    setBusy(kind); setError("");
    try {
      if (kind === "PDF") await downloadPdf(root);
      else await downloadExcel(root);
    } catch (e) {
      console.error("Download failed:", e);
      setError(`The ${kind} could not be made. Try again, or use Print.`);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="no-print" data-no-export style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
      {error && <span role="alert" style={{ color: "#b91c1c", fontSize: 13 }}>{error}</span>}
      <span style={{ color: "#64748b", fontSize: 13 }}>Download this page:</span>
      {show.pdf && <button type="button" className="btn-link btn-link-small" onClick={run("PDF")} disabled={!!busy}>{busy === "PDF" ? "Making PDF…" : "PDF"}</button>}
      {show.excel && <button type="button" className="btn-link btn-link-small" onClick={run("Excel")} disabled={!!busy}>{busy === "Excel" ? "Making Excel…" : "Excel"}</button>}
    </div>
  );
}
