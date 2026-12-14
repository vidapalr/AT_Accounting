/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.55, review 11): a long list shared on WhatsApp as several messages.
 * Before: the Running low list was cut at 1,500 characters, so items could be left out (even mid-line) with no
 * word. Now: whole lines are packed into messages of at most `max` characters; each message says "part 2 of 3";
 * a line is never split, and nothing is dropped (a single line longer than `max` is sent on its own, shortened
 * with "…" only past `max`, which a real item line never reaches). Pure.
 */
export function whatsappParts(title: string, lines: string[], max = 1500): string[] {
  if (lines.length === 0) return [];
  const room = max - title.length - 20; // space for the title and "(part 12 of 12)"
  const groups: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const raw of lines) {
    const line = raw.length > room ? `${raw.slice(0, room - 1)}…` : raw;
    if (cur.length > 0 && size + line.length + 1 > room) { groups.push(cur); cur = []; size = 0; }
    cur.push(line);
    size += line.length + 1;
  }
  groups.push(cur);
  return groups.map((g, i) => `${title}${groups.length > 1 ? ` (part ${i + 1} of ${groups.length})` : ""}:\n${g.join("\n")}`);
}
