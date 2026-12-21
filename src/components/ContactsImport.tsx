"use client";
/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, owner 17:02 contacts import): choose the phone's contacts file, see every contact with a tick,
 * change a name if wanted, then add the ticked ones as customers in one go. Numbers that are already a customer,
 * supplier or staff member are shown and not ticked (they cannot be added twice). Nothing is saved until "Add".
 * The file is read here in the browser; the server checks every row again before saving.
 */
import Link from "next/link";
import { useMemo, useState } from "react";

import { readContactsFile, MAX_FILE_BYTES, type ReadResult } from "@/lib/contacts-import";
import { checkContactsAction, importContactsAction, type Known } from "@/lib/contacts-import-actions";
import type { SaveResult } from "@/lib/contacts-import-data";

type Line = { name: string; phone: string; tick: boolean; known: string | null };

const pretty = (p: string) => `${p.slice(0, 5)} ${p.slice(5)}`;
const SHOW_STEP = 200;

export default function ContactsImport() {
  const [read, setRead] = useState<ReadResult | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState<"" | "reading" | "saving">("");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Extract<SaveResult, { ok: true }> | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [find, setFind] = useState("");
  const [shown, setShown] = useState(SHOW_STEP);

  async function choose(file: File | undefined) {
    setProblem(null); setDone(null); setRead(null); setLines([]); setShown(SHOW_STEP);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) { setProblem("This file is bigger than 5 MB. Export the contacts without photos, or split the file."); return; }
    setBusy("reading");
    try {
      const r = readContactsFile(file.name, await file.text());
      if (r.problem) { setProblem(r.problem); return; }
      const known: Known = await checkContactsAction(r.contacts.map((c) => c.phone));
      const supplier = new Set(known.supplier), staff = new Set(known.staff);
      setRead(r);
      setLines(r.contacts.map((c) => {
        const k = known.customer[c.phone] !== undefined ? `Already a customer: ${known.customer[c.phone]}`
          : supplier.has(c.phone) ? "A supplier" : staff.has(c.phone) ? "Staff" : null;
        return { ...c, tick: k === null, known: k };
      }));
    } catch {
      setProblem("The file could not be read. Check your internet and try again.");
    } finally { setBusy(""); }
  }

  const filtered = useMemo(() => {
    const f = find.trim().toLowerCase();
    return lines.map((l, i) => ({ l, i })).filter(({ l }) => !f || l.name.toLowerCase().includes(f) || l.phone.includes(f.replace(/\D/g, "") || "\u0000"));
  }, [lines, find]);
  const ticked = lines.filter((l) => l.tick && !l.known).length;

  function setAll(on: boolean) {
    const inView = new Set(filtered.map((x) => x.i));
    setLines((ls) => ls.map((l, i) => (inView.has(i) && !l.known ? { ...l, tick: on } : l)));
  }

  async function save() {
    setProblem(null);
    const rows = lines.filter((l) => l.tick && !l.known).map((l) => ({ name: l.name, phone: l.phone }));
    if (!rows.length) { setProblem("Tick at least one contact."); return; }
    setBusy("saving");
    try {
      const r = await importContactsAction(JSON.stringify(rows), agreed);
      if (r.ok) { setDone(r); setLines([]); setRead(null); }
      else setProblem(r.problem);
    } catch {
      // The reply was lost: the contacts may or may not have been added. Never say "nothing saved" here.
      setProblem("No reply came back, so it is not known whether the contacts were added. Open Customers and search for one of them before trying again; numbers already added are skipped.");
    } finally { setBusy(""); }
  }

  if (done) {
    return (
      <section style={{ background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 12, padding: 18 }}>
        <h2 style={{ marginTop: 0 }}>{done.added} customers added</h2>
        <ul style={{ lineHeight: 1.8 }}>
          {done.alreadyCustomer > 0 && <li>{done.alreadyCustomer} were already customers (not added again)</li>}
          {done.supplierOrStaff > 0 && <li>{done.supplierOrStaff} are suppliers or staff (not added)</li>}
        </ul>
        <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Link className="btn-link btn-link-primary" href="/accounting/customers">Open the customer list</Link>
          <Link className="btn-link" href="/accounting/catalogue/new-stock">Send new stock to customers</Link>
        </p>
        <p style={{ color: "#475569" }}>To change a name or number later, open the customer and press Edit.</p>
      </section>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 18 }}>
        <h2 style={{ marginTop: 0 }}>1. Choose the contacts file</h2>
        <p style={{ color: "#475569", marginTop: 0 }}>
          On Android: Contacts app, menu, Export, save the .vcf file. On iPhone: share the contacts as a vCard, or export a .csv from Google Contacts.
        </p>
        <input type="file" accept=".vcf,.csv,text/vcard,text/x-vcard,text/csv" disabled={busy !== ""}
          onChange={(e) => choose(e.target.files?.[0])} style={{ fontSize: 16 }} />
        {busy === "reading" && <p role="status">Reading the contacts…</p>}
      </section>

      {problem && <p role="alert" style={{ color: "#b91c1c", fontWeight: 600 }}>{problem}</p>}

      {read && (
        <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 18 }}>
          <h2 style={{ marginTop: 0 }}>2. Check the list</h2>
          <p style={{ marginTop: 0 }}>
            {lines.length} contacts with a mobile number · <strong>{ticked} ticked to add</strong>
            {lines.length - lines.filter((l) => !l.known).length > 0 ? ` · ${lines.filter((l) => l.known).length} already in the app` : ""}
            {read.noMobile > 0 ? ` · ${read.noMobile} left out (no Indian mobile number)` : ""}
            {read.repeats > 0 ? ` · ${read.repeats} repeated numbers left out` : ""}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <input type="search" value={find} onChange={(e) => { setFind(e.target.value); setShown(SHOW_STEP); }} placeholder="Find a name or number"
              style={{ flex: "1 1 220px", padding: "10px 12px", fontSize: 16, borderRadius: 8, border: "1px solid #cbd5e1" }} />
            <button type="button" className="btn-link" onClick={() => setAll(true)}>Tick all{find ? " shown" : ""}</button>
            <button type="button" className="btn-link" onClick={() => setAll(false)}>Untick all{find ? " shown" : ""}</button>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table data-no-filters style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={{ textAlign: "left", padding: 8 }}>Add</th><th style={{ textAlign: "left", padding: 8 }}>Name (you can change it)</th><th style={{ textAlign: "left", padding: 8 }}>Mobile</th></tr></thead>
              <tbody>
                {filtered.slice(0, shown).map(({ l, i }) => (
                  <tr key={l.phone} style={{ borderTop: "1px solid #e2e8f0", color: l.known ? "#64748b" : undefined }}>
                    <td style={{ padding: 8 }}>
                      <input type="checkbox" checked={l.tick && !l.known} disabled={Boolean(l.known)} aria-label={`Add ${l.name || l.phone}`}
                        onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, tick: e.target.checked } : x)))} style={{ width: 22, height: 22 }} />
                    </td>
                    <td style={{ padding: 8 }}>
                      {l.known ? <span>{l.name || "—"} <em>({l.known})</em></span> : (
                        <input value={l.name} maxLength={150} placeholder={`Contact ${pretty(l.phone)}`}
                          onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                          style={{ width: "100%", minWidth: 180, padding: "8px 10px", fontSize: 16, borderRadius: 6, border: "1px solid #cbd5e1" }} />
                      )}
                    </td>
                    <td style={{ padding: 8, whiteSpace: "nowrap" }}>{pretty(l.phone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length > shown && (
            <p><button type="button" className="btn-link" onClick={() => setShown((s) => s + SHOW_STEP)}>Show {Math.min(SHOW_STEP, filtered.length - shown)} more of {filtered.length - shown}</button></p>
          )}
        </section>
      )}

      {read && (
        <section style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 18 }}>
          <h2 style={{ marginTop: 0 }}>3. Add them</h2>
          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 14 }}>
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ width: 22, height: 22, flexShrink: 0 }} />
            <span>These people know my shop and are happy to get new-stock messages on WhatsApp. (Anyone who replies STOP is taken off. Leave this unticked if you are not sure; you can tick &ldquo;OK to send offers&rdquo; on each customer later.)</span>
          </label>
          <button type="button" className="btn-link btn-link-primary" disabled={busy !== "" || ticked === 0} onClick={save}
            style={{ fontSize: 17, padding: "14px 22px", cursor: "pointer" }}>
            {busy === "saving" ? "Adding…" : `Add ${ticked} customers`}
          </button>
        </section>
      )}
    </div>
  );
}
