/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77): the owner's "Plans and ideas" notebook in My money. Write an idea with its date;
 * move it along (Idea, Planned, Doing, Done, Dropped) and add thoughts, each kept with its date; search and filter;
 * look back at what was written a month, three months and a year ago. Nothing is deleted.
 */
import Link from "next/link";

import { addPlanNoteAction, updatePlanNoteAction } from "@/lib/my-money-plan-actions";
import { filterNotes, lookBack, NOTE_KINDS, NOTE_STAGES, overdue, type NoteKind, type NoteStage } from "@/lib/plans-notebook";
import type { PlanNote } from "@/lib/plans-notebook-data";
import { fieldFull as field, muted } from "@/lib/ui/styles";
import { Badge, EmptyState, Section } from "@/components/ui";
import SubmitButton from "@/components/SubmitButton";

const pretty = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const label = (t: string) => <span style={{ fontWeight: 600 }}>{t}</span>;
const grid: React.CSSProperties = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" };
const stageTone = (s: NoteStage) => (s === "DONE" ? "ok" : s === "DROPPED" ? "plain" : s === "DOING" ? "info" : "wait") as "ok" | "info" | "wait" | "plain";

function NoteCard({ n, today }: { n: PlanNote; today: string }) {
  return (
    <article style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: "12px 14px", display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <strong style={{ fontSize: 17 }}>{n.title}</strong>
        <Badge tone={stageTone(n.stage)}>{NOTE_STAGES[n.stage]}</Badge>
        <Badge>{NOTE_KINDS[n.kind]}</Badge>
        <span style={muted}>Written {pretty(n.notedOn)}{n.targetDate ? ` · target ${pretty(n.targetDate)}` : ""}</span>
        {overdue(n, today) ? <Badge tone="bad">Target date passed</Badge> : null}
      </div>
      {n.body ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{n.body}</p> : null}
      {n.updates.length > 1 || n.thoughts.length > 0 ? (
        <details>
          <summary style={{ cursor: "pointer" }}>History ({n.updates.length})</summary>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.7 }}>
            {n.updates.map((u) => (
              <li key={u.id}>
                <span style={muted}>{pretty(u.notedOn)}:</span>{" "}
                {u.from === null && u.to ? `written as ${NOTE_STAGES[u.to]}` : u.from && u.to ? `${NOTE_STAGES[u.from]} → ${NOTE_STAGES[u.to]}` : ""}
                {u.words ? <>{u.to ? " · " : ""}{u.words}</> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <form action={updatePlanNoteAction} style={{ ...grid, alignItems: "end" }}>
        <input type="hidden" name="id" value={n.id} />
        <label style={{ display: "grid", gap: 4, gridColumn: "1 / -1" }}>{label("Add a thought (kept with today's date)")}<textarea name="words" rows={2} maxLength={2000} style={field} /></label>
        <label style={{ display: "grid", gap: 4 }}>{label("Stage")}
          <select name="stage" defaultValue={n.stage} style={field}>{Object.entries(NOTE_STAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label style={{ display: "grid", gap: 4 }}>{label("Target date")}<input type="date" name="target_date" defaultValue={n.targetDate ?? ""} style={field} /></label>
        <div><SubmitButton label="Save" /></div>
      </form>
    </article>
  );
}

export default function PlansNotebook({ notes, today, words, kind, stage }: { notes: PlanNote[]; today: string; words: string; kind: string; stage: string }) {
  const shown = filterNotes(notes, { words, kind, stage });
  const back = lookBack(notes, today);
  const filtered = Boolean(words || kind || stage);
  return (
    <>
      <Section title="Write an idea or a plan">
        <form action={addPlanNoteAction} style={{ display: "grid", gap: 10 }}>
          <label style={{ display: "grid", gap: 4 }}>{label("Title")}<input name="title" required minLength={2} maxLength={150} placeholder="e.g. Open a third branch in Kukatpally" style={field} /></label>
          <label style={{ display: "grid", gap: 4 }}>{label("Details (optional)")}<textarea name="body" rows={3} maxLength={4000} style={field} /></label>
          <div style={grid}>
            <label style={{ display: "grid", gap: 4 }}>{label("Kind")}
              <select name="kind" defaultValue="BUSINESS" style={field}>{Object.entries(NOTE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </label>
            <label style={{ display: "grid", gap: 4 }}>{label("Stage")}
              <select name="stage" defaultValue="IDEA" style={field}>{Object.entries(NOTE_STAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </label>
            <label style={{ display: "grid", gap: 4 }}>{label("Date thought of")}<input type="date" name="noted_on" defaultValue={today} max={today} style={field} /></label>
            <label style={{ display: "grid", gap: 4 }}>{label("Target date (optional)")}<input type="date" name="target_date" style={field} /></label>
          </div>
          <div><SubmitButton label="Save the idea" /></div>
        </form>
      </Section>

      {back.length > 0 && (
        <Section title="Look back">
          {back.map((g) => (
            <div key={g.key} style={{ marginBottom: 8 }}>
              <strong>{g.label}</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{g.notes.map((n) => <li key={n.id}>{pretty(n.notedOn)}: {n.title} <span style={muted}>({NOTE_STAGES[n.stage]})</span></li>)}</ul>
            </div>
          ))}
        </Section>
      )}

      <Section title={filtered ? `${shown.length} of ${notes.length} ideas and plans` : `All ideas and plans (${notes.length})`}>
        <form method="get" style={{ ...grid, alignItems: "end", marginBottom: 12 }}>
          <input type="hidden" name="tab" value="plans" />
          <label style={{ display: "grid", gap: 4 }}>{label("Search words")}<input name="q" defaultValue={words} style={field} /></label>
          <label style={{ display: "grid", gap: 4 }}>{label("Kind")}
            <select name="kind" defaultValue={kind} style={field}><option value="">All</option>{Object.entries(NOTE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label style={{ display: "grid", gap: 4 }}>{label("Stage")}
            <select name="stage" defaultValue={stage} style={field}><option value="">All</option><option value="OPEN">Still open</option>{Object.entries(NOTE_STAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <div style={{ display: "flex", gap: 8 }}><button type="submit" className="btn-link btn-link-primary">Show</button>{filtered ? <Link className="btn-link" href="?tab=plans">Clear</Link> : null}</div>
        </form>
        {notes.length === 0 ? <EmptyState>No ideas yet. Write the first one above.</EmptyState>
          : shown.length === 0 ? <EmptyState>Nothing matches. Try other words or clear the filters.</EmptyState>
          : <div style={{ display: "grid", gap: 12 }}>{shown.map((n) => <NoteCard key={n.id} n={n} today={today} />)}</div>}
      </Section>
    </>
  );
}

export type { NoteKind, NoteStage };
