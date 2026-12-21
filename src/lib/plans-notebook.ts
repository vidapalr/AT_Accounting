/**
 * Author: Ravi Shanker Vidapalapati
 * Created (21 Dec 2026, tracker 1.77, owner 19 Dec 20:16 "a plans and ideas notebook ... dated, so you can look back
 * on it"): the rules of the owner's Plans and ideas notebook. Pure, no database.
 */
export const NOTE_KINDS = { BUSINESS: "Business", PERSONAL: "Personal", INVESTMENT: "Investment", OTHER: "Other" } as const;
export const NOTE_STAGES = { IDEA: "Idea", PLANNED: "Planned", DOING: "Doing", DONE: "Done", DROPPED: "Dropped" } as const;
export type NoteKind = keyof typeof NOTE_KINDS;
export type NoteStage = keyof typeof NOTE_STAGES;

export const isNoteKind = (v: string): v is NoteKind => Object.hasOwn(NOTE_KINDS, v);
export const isNoteStage = (v: string): v is NoteStage => Object.hasOwn(NOTE_STAGES, v);

/** Still open (not done or dropped). */
export const isOpenStage = (s: NoteStage) => s !== "DONE" && s !== "DROPPED";

const days = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

/** "Look back": notes written about a month, three months and a year before today (a window around each). */
export const LOOK_BACK = [
  { key: "month", label: "About a month ago", from: 23, to: 37 },
  { key: "quarter", label: "About three months ago", from: 80, to: 102 },
  { key: "year", label: "About a year ago", from: 350, to: 380 },
] as const;

export function lookBack<T extends { notedOn: string }>(notes: readonly T[], today: string): Array<{ key: string; label: string; notes: T[] }> {
  return LOOK_BACK.map((w) => ({
    key: w.key, label: w.label,
    notes: notes.filter((n) => { const ago = days(today, n.notedOn); return ago >= w.from && ago <= w.to; }),
  })).filter((g) => g.notes.length > 0);
}

/** A target date that has passed while the note is still open. */
export function overdue(n: { stage: NoteStage; targetDate: string | null }, today: string): boolean {
  return n.targetDate !== null && n.targetDate < today && isOpenStage(n.stage);
}

/** Search and filters on the list: words in the title, details or any added thought; kind; stage ("OPEN" = not done or dropped). */
export function filterNotes<T extends { title: string; body: string | null; kind: NoteKind; stage: NoteStage; thoughts?: string[] }>(
  notes: readonly T[], f: { words?: string; kind?: string; stage?: string },
): T[] {
  const w = (f.words ?? "").trim().toLowerCase();
  return notes.filter((n) =>
    (!w || [n.title, n.body ?? "", ...(n.thoughts ?? [])].some((x) => x.toLowerCase().includes(w))) &&
    (!f.kind || n.kind === f.kind) &&
    (!f.stage || (f.stage === "OPEN" ? isOpenStage(n.stage) : n.stage === f.stage)));
}
