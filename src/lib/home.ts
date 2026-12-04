/**
 * Home page of every login (owner, 4 Dec 2026): plain words for the cards. Pure, so the phone app can use it too.
 */

/** Up to two letters for a person without a photo ("Hema Latha" → "HL"). */
export function initials(name: string | null | undefined): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const letters = parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0];
  return letters.toUpperCase();
}

/** Today's attendance in plain words. Nothing marked yet is said plainly, never shown as absent. */
export function attendanceWords(day: { status: string | null; inTime: string | null; outTime?: string | null } | null): string {
  if (!day || (!day.status && !day.inTime)) return "Not marked yet";
  const s = day.status;
  if (s === "LEAVE") return "On leave";
  if (s === "ABSENT") return "Absent";
  if (s === "HALF_DAY") return day.inTime ? `Half day, in at ${day.inTime}` : "Half day";
  if (s === "WEEKLY_OFF") return "Week off";
  if (s === "HOLIDAY") return "Holiday";
  if (day.inTime && day.outTime) return `In at ${day.inTime}, out at ${day.outTime}`;
  if (day.inTime) return `In at ${day.inTime}`;
  return "Present";
}

/**
 * Sales against a target for the cards. No target (or a zero target) shows "—" and no percent; never divides by zero.
 * Money in paise.
 */
export function targetProgress(salesPaise: bigint, targetPaise: bigint | null): { percent: number | null; reached: boolean } {
  if (targetPaise === null || targetPaise <= 0n) return { percent: null, reached: false };
  const percent = Number((salesPaise * 1000n) / targetPaise) / 10;
  return { percent: Math.max(0, percent), reached: salesPaise >= targetPaise };
}

/** "Good morning" etc. by Indian time (hour 0-23). */
export function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** What the photo upload says when it comes back (?photo=...). */
export const PHOTO_MESSAGES: Record<string, { tone: "ok" | "error"; text: string }> = {
  saved: { tone: "ok", text: "Photo saved." },
  none: { tone: "error", text: "No photo was chosen." },
  toolarge: { tone: "error", text: "That photo is too big. Choose one under 8 MB." },
  "not-photo": { tone: "error", text: "That file is not a photo. Choose a JPG, PNG or WebP picture." },
  "not-allowed": { tone: "error", text: "You can change only your own photo." },
  setup: { tone: "error", text: "Photos are not set up yet: run the database file 117_staff_photo." },
  failed: { tone: "error", text: "The photo could not be saved. Try again." },
};
