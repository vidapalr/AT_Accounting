/**
 * Pay a person (owner, 11 Dec 2026): reading the parts of one bank transfer and numbering transfers.
 * Form fields: sup_<supplierId>_<divisionId> (supplier bills in a division, oldest first), cap_<agreementId>
 * (capital back), pro_<agreementId> (profit or return) with trt_<agreementId> = PROFIT_SHARE | COST.
 */

export type TransferLine =
  | { kind: "SUPPLIER"; supplierId: number; divisionId: number; amount: bigint }
  | { kind: "CAPITAL" | "PROFIT"; agreementId: number; amount: bigint; treatment?: string };

const money = (raw: string): bigint | null => {
  const s = raw.replace(/[₹,\s]/g, "");
  if (s === "") return 0n;
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s)) return null;
  const [w, d = ""] = s.split(".");
  return BigInt(w) * 100n + BigInt(d.padEnd(2, "0"));
};

export function splitParts(form: { entries(): IterableIterator<[string, FormDataEntryValue]> } | FormData):
  { ok: true; lines: TransferLine[]; total: bigint } | { ok: false; message: string } {
  const lines: TransferLine[] = [];
  const all = [...(form as FormData).entries()];
  const text = (k: string) => String(all.find(([key]) => key === k)?.[1] ?? "");
  for (const [key, value] of all) {
    if (typeof value !== "string") continue;
    const m = /^(sup|cap|pro)_([1-9]\d*)(?:_([1-9]\d*))?$/.exec(key);
    if (!m) continue;
    const amount = money(value);
    if (amount === null) return { ok: false, message: `"${value}" is not an amount. Type rupees, like 25000.` };
    if (amount === 0n) continue;
    if (m[1] === "sup") {
      if (!m[3]) return { ok: false, message: "A supplier part is missing its division." };
      lines.push({ kind: "SUPPLIER", supplierId: Number(m[2]), divisionId: Number(m[3]), amount });
    } else if (m[1] === "cap") {
      lines.push({ kind: "CAPITAL", agreementId: Number(m[2]), amount });
    } else {
      const t = text(`trt_${m[2]}`) || "PROFIT_SHARE";
      if (!["PROFIT_SHARE", "COST"].includes(t)) return { ok: false, message: "Choose how the profit is treated." };
      lines.push({ kind: "PROFIT", agreementId: Number(m[2]), amount, treatment: t });
    }
  }
  if (lines.length === 0) return { ok: false, message: "Type at least one amount to pay." };
  return { ok: true, lines, total: lines.reduce((s, l) => s + l.amount, 0n) };
}

/** Next transfer number after the highest used on either kind of payment: TRF-0001, TRF-0002 ... */
export function nextAfter(used: (string | null)[]): string {
  let max = 0;
  for (const u of used) {
    const m = /^TRF-(\d+)$/.exec(u ?? "");
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `TRF-${String(max + 1).padStart(4, "0")}`;
}

type Queryable = { execute: (sql: string, values: (string | number)[]) => Promise<unknown> };

export async function nextTransferNo(db: Queryable, businessId: number): Promise<string> {
  const [rows] = (await db.execute(
    `SELECT transfer_no AS t FROM acct_purchase_payments WHERE legal_business_id = ? AND transfer_no LIKE 'TRF-%'
     UNION ALL SELECT transfer_no FROM acct_funding_transactions WHERE legal_business_id = ? AND transfer_no LIKE 'TRF-%'`,
    [businessId, businessId]
  )) as [{ t: string | null }[]];
  return nextAfter(rows.map((r) => r.t));
}
