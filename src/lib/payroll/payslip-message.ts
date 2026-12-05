/**
 * The payslip as a WhatsApp message to the employee (owner, 5 Dec 2026): tap-to-send, free. Only that person's own
 * figures; the full payslip opens from the link after they log in. Pure, so the phone app can use it too.
 */

export type PayslipForMessage = {
  name: string; month: string; company: string; paidDays: number | null; daysInMonth: number | null;
  gross: number; pf: number; esi: number; pt: number; tds: number; advance: number; net: number; paidOn: string | null;
  link: string | null;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11" → "November 2026"; anything else is shown as it is. */
export function monthWords(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : month;
}

/** Rupees with Indian commas, no paise when they are zero: 18382 → "₹18,382", 4522.5 → "₹4,522.50". */
export function rupeesWords(amount: number): string {
  const v = Number.isFinite(amount) ? amount : 0;
  const whole = Number.isInteger(Math.round(v * 100) / 100);
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function payslipMessage(p: PayslipForMessage): string {
  const first = p.name.trim().split(/\s+/)[0] || p.name;
  const cuts: Array<[string, number]> = [["PF", p.pf], ["ESI", p.esi], ["Professional tax", p.pt], ["Income tax (TDS)", p.tds], ["Advance taken back", p.advance]];
  const taken = cuts.filter(([, v]) => v > 0);
  const days = p.paidDays !== null && p.daysInMonth ? `Days paid: ${p.paidDays} of ${p.daysInMonth}` : p.paidDays !== null ? `Days paid: ${p.paidDays}` : null;
  return [
    `Hello ${first}, your payslip for ${monthWords(p.month)} from ${p.company}.`,
    "",
    days,
    `Gross pay: ${rupeesWords(p.gross)}`,
    ...(taken.length ? taken.map(([k, v]) => `${k}: −${rupeesWords(v)}`) : ["Nothing taken off"]),
    `Paid to you: ${rupeesWords(p.net)}${p.paidOn ? ` on ${p.paidOn}` : ""}`,
    ...(p.link ? ["", `Full payslip (log in to open): ${p.link}`] : []),
    "",
    "Any question, please ask your manager.",
  ].filter((l) => l !== null).join("\n");
}
