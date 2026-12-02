"use client";

import { useEffect, useRef, useState } from "react";

import type { Step } from "@/lib/escpos";
import { autoPrintOn, canPrintDirect, choosePrinter, knownPrinter, printInWindow, printSteps, setAutoPrint } from "./thermal";

const big = { fontSize: 16, padding: "10px 18px", minHeight: 44 } as const;

/**
 * "Print on the small printer": prints one or more pages (a bill, or stickers) on the 58 mm Bluetooth printer.
 * With `auto`, the page prints by itself as soon as it opens, when this computer is set to print every bill.
 */
export default function ThermalPrintButton({ pages, label, title, auto = false, showAutoChoice = false }: {
  pages: Step[][]; label: string; title: string; auto?: boolean; showAutoChoice?: boolean;
}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [direct, setDirect] = useState(false);
  const [paired, setPaired] = useState(false);
  const [autoOn, setAutoOn] = useState(false);
  const done = useRef(false);
  const stop = useRef(false);

  const run = async (ask: boolean, showAll = false) => {
    setBusy(true);
    setStatus("");
    try {
      if (!canPrintDirect()) {
        await printInWindow(pages, title);
        return;
      }
      const p = ask ? await choosePrinter(showAll) : await knownPrinter();
      if (!p) { setStatus("Choose the printer's port (for example COM8)."); return; }
      setPaired(true);
      stop.current = false;
      let printed = 0;
      for (const page of pages) {
        if (stop.current) break;
        await printSteps(page, p);
        printed += 1;
      }
      setStatus(stop.current ? `Stopped after ${printed}.` : pages.length > 1 ? `${printed} printed.` : "Printed.");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setStatus(/No port selected|cancel/i.test(msg) ? "No printer chosen. Printer not in the list? Press Change printer to see every port." : msg || "Could not print.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    // What this browser can do, read once after the page opens (it is not known on the server).
    let alive = true;
    (async () => {
      const d = canPrintDirect();
      const p = d ? await knownPrinter() : null;
      if (!alive) return;
      setDirect(d);
      setPaired(Boolean(p));
      setAutoOn(autoPrintOn());
      if (auto && !done.current && autoPrintOn()) {
        done.current = true;
        // Printed once: a refresh of this page must not print the bill again.
        try {
          const u = new URL(window.location.href);
          if (u.searchParams.has("saved")) { u.searchParams.delete("saved"); window.history.replaceState(window.history.state, "", u.toString()); }
        } catch { /* leave the address as it is */ }
        if (p) await run(false);
        else setStatus(d ? "Press the button to print. First time only: choose the printer marked \"Paired\"; after that bills print by themselves." : "This browser cannot print by itself. Press the button to print (Chrome on a computer prints straight to the small printer).");
      }
    })();
    return () => { alive = false; };
    // run only once when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" className="btn-link btn-link-primary" style={big} disabled={busy} onClick={() => run(direct && !paired)}>
          {busy ? "Printing…" : label}
        </button>
        {busy && pages.length > 1 && (
          <button type="button" className="btn-link" onClick={() => { stop.current = true; }}>Stop</button>
        )}
        {direct && !busy && (paired || status.startsWith("No printer")) && (
          <button type="button" className="btn-link" onClick={() => run(true, true)}>Change printer</button>
        )}
        {showAutoChoice && (
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={autoOn} onChange={(e) => { setAutoOn(e.target.checked); setAutoPrint(e.target.checked); }} />
            Print every bill as soon as it is saved (this computer)
          </label>
        )}
      </div>
      {status && <span role="status" style={{ color: /Printed|printed|Stopped/.test(status) ? "#166534" : /^(Press|This browser)/.test(status) ? "#92400e" : "#b91c1c" }}>{status}</span>}
      {direct && !paired && !status && <small style={{ color: "#64748b" }}>First time only: press the button and choose your printer marked &quot;Paired&quot; (for example CIE-DYNO-211123 - Paired). Chrome then remembers it.</small>}
    </div>
  );
}
