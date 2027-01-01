/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77): "Start fresh" on My money's Overview. Sets the start date (it can be set
 * ahead), and on or after that morning the balance of each account as the bank or card app shows it; any difference
 * becomes one dated "balance set for the start" line. Shows a warning when something dated before the start changed
 * afterwards, with the same button to set it again.
 */
import { setMyMoneyStartAction } from "@/lib/my-money-plan-actions";
import type { StartRow } from "@/lib/my-money-start-data";
import { startFinished } from "@/lib/my-money-start";
import { inr } from "@/lib/reports/money";
import { rupeesText } from "@/lib/sale-payments";
import { cellTopCompact as cell, fieldFull as field, muted } from "@/lib/ui/styles";
import { Notice, Section } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";

const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const right: React.CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
/** As the owner reads it: a card's figure is what is owed. */
const shown = (kind: string, p: bigint) => (kind === "CREDIT_CARD" ? -p : p);
const boxText = (p: bigint) => (p < 0n ? `-${rupeesText(-p)}` : rupeesText(p));

export default function MyMoneyStart({ start, today, rows, suggested }: { start: string | null; today: string; rows: StartRow[]; suggested: string }) {
  const date = start ?? suggested;
  const open = start !== null && today >= start;
  const drift = rows.filter((r) => r.drift);
  const allSet = startFinished(start, today, rows);
  /*
   * Author: Ravi Shanker Vidapalapati
   * Change (1 Jan 2027, owner 1 Jan 13:40 "Remove set balance ... because we already set the balance from today").
   * Before: the start date and balance boxes always showed. Now: once every account's balance is set and nothing
   * before the start has changed, only one line shows. The boxes come back by themselves when something needs
   * setting again (a warning, or an account with no balance for that morning). Why: a finished step need not ask again.
   */
  if (allSet && start) {
    return <p style={{ ...muted, margin: "4px 0" }}>My money started on <strong>{pretty(start)}</strong>. All balances are set.</p>;
  }
  return (
    <Section title={start ? `My money starts on ${pretty(start)}` : "Start fresh"} aside={allSet ? <span style={muted}>All balances set</span> : undefined}>
      {!start && <p style={{ marginTop: 0 }}>Choose the day My money starts (for example 1 January 2027). Money dated before it will not be added. On that morning you type each account&rsquo;s balance from the bank or card app, and My money starts exactly right.</p>}
      {start && !open && <p style={{ marginTop: 0 }}>On the morning of <strong>{pretty(start)}</strong>, open this again and type each account&rsquo;s balance as the bank or card app shows it.</p>}
      {drift.length > 0 && (
        <Notice tone="warn">
          Something dated before the start changed after you set it (an account&rsquo;s opening figure, or an entry from the business):{" "}
          {drift.map((r) => `${r.name} now ${inr(shown(r.kind, r.foundNow))} for that morning, you typed ${inr(shown(r.kind, r.typed!))}`).join("; ")}.
          Press <strong>Set the starting balances</strong> again to put it right.
        </Notice>
      )}
      <form action={setMyMoneyStartAction} style={{ display: "grid", gap: 10 }}>
        {open ? <p style={{ ...muted, margin: 0 }}>Changing the date: the balances below are for the morning of {pretty(date)} only. To use a new date, save it first with the balance boxes empty, then type that morning&rsquo;s balances.</p> : null}
        {/* Review D28 follow-up (21 Dec 2026): the balances below belong to this saved start date; the server refuses them for another. */}
        {open && start ? <input type="hidden" name="balances_for" value={start} /> : null}
        <label style={{ display: "grid", gap: 4, maxWidth: 220 }}>
          <span style={{ fontWeight: 600 }}>Start date</span>
          <input type="date" name="start_date" defaultValue={date} required style={field} />
        </label>
        {open && rows.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
              <thead><tr><th style={cell}>Account</th><th style={right}>My money has for that morning</th><th style={cell}>Balance that morning (from the bank or card app)</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.accountId}>
                    <td style={cell}>{r.name}{r.kind === "CREDIT_CARD" ? <div style={muted}>Card: type what is owed</div> : null}</td>
                    <td style={right}>{inr(shown(r.kind, r.foundNow))}</td>
                    <td style={cell}>
                      {r.openedAfter ? <span style={muted}>Added after the start: it keeps its own opening figure</span> : (
                      <input name={`bal_${r.accountId}`} inputMode="decimal" aria-label={`Balance of ${r.name} on the start morning`}
                        defaultValue={r.typed === null ? "" : boxText(shown(r.kind, r.typed))} placeholder="leave empty to skip" style={{ ...field, maxWidth: 200 }} />)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div><SubmitButton label={open ? "Set the starting balances" : "Set the start date"} /></div>
        {open && <p style={{ ...muted, margin: 0 }}>Where the balance you type differs, one line &ldquo;Balance set for the start&rdquo; is added the day before the start. It is not counted as money in or spent. Nothing already recorded is changed.</p>}
      </form>
    </Section>
  );
}
