"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "@/lib/db";
import { requireAccess } from "@/lib/auth";
import { getActiveDivisionId } from "@/lib/division-context";
import { documentPrefix, DocNumberError } from "@/lib/doc-numbers";
import { saveBuyingPrices } from "@/lib/buying-prices";
import { batchForLine, moveIn, trackedVariants } from "@/lib/batches";
import { field, parseLines, validDate } from "@/lib/purchase-lines";
import { isMissingTable } from "@/lib/db-errors";
import { todayInIndia } from "@/lib/reports/money";

const PAGE = "/accounting/opening-stock";

function go(result: string, extra = ""): never {
  redirect(`${PAGE}?result=${result}${extra}`);
}

/**
 * Stock already on a shelf with no supplier bill (opening stock, tracker 3.22). It goes into the chosen
 * place's stock at the cost typed; in the books its value is money the owner, or an investor of that branch,
 * put in. No supplier is owed. Owner or accountant. One save = one numbered entry; it can be done many times.
 */
export async function createOpeningStockAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const divisionId = await getActiveDivisionId(user);
  const businessId = user.legal_business_id;

  const locationId = Number(field(form, "location_id"));
  const date = field(form, "invoice_date");
  const owner = field(form, "brought_by"); // "OWNER" or "AGR:<agreement id>"
  const remarks = field(form, "remarks").slice(0, 500);
  const lines = parseLines(form);
  if (!Number.isSafeInteger(locationId) || locationId <= 0 || !validDate(date) || date > todayInIndia() || lines === null) go("invalid");

  const conn = await db.getConnection();
  let entryNo = "";
  try {
    await conn.beginTransaction();
    await conn.execute(`SELECT id FROM acct_legal_businesses WHERE id = ? FOR UPDATE`, [businessId]);

    const [locs] = await conn.execute<RowDataPacket[]>(
      `SELECT id, division_id, branch_id, location_type FROM acct_inventory_locations
        WHERE id = ? AND legal_business_id = ? AND division_id = ? AND status = 'ACTIVE'
          AND location_type IN ('RETAIL', 'CENTRAL_WAREHOUSE')`,
      [locationId, businessId, divisionId]
    );
    const loc = locs[0];
    if (!loc) { await conn.rollback(); go("place"); }
    const branchId = loc.branch_id === null ? null : Number(loc.branch_id);

    // Whose stock: the owner, or an investor with an active agreement on this branch, its division or the group.
    let partyId: number | null = null;
    let agreementId: number | null = null;
    if (owner.startsWith("AGR:")) {
      const [agr] = await conn.execute<RowDataPacket[]>(
        `SELECT id, party_id FROM acct_funding_agreements
          WHERE id = ? AND legal_business_id = ? AND status = 'ACTIVE'
            AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
            AND ((branch_id <=> ? AND branch_id IS NOT NULL) OR (branch_id IS NULL AND division_id <=> ?) OR (branch_id IS NULL AND division_id IS NULL))`,
        [Number(owner.slice(4)) || 0, businessId, date, date, branchId, divisionId]
      );
      if (!agr[0]) { await conn.rollback(); go("owner"); }
      partyId = Number(agr[0].party_id);
      agreementId = Number(agr[0].id);
    } else if (owner !== "OWNER") {
      await conn.rollback(); go("owner");
    }

    const [variants] = await conn.execute<RowDataPacket[]>(
      `SELECT v.id, v.unit_of_measure FROM acct_product_variants v
         JOIN acct_products p ON p.id = v.product_id AND p.legal_business_id = v.legal_business_id AND p.division_id = v.division_id
        WHERE v.legal_business_id = ? AND v.division_id = ? AND v.status = 'ACTIVE' AND p.status = 'ACTIVE'
          AND v.id IN (${lines!.map(() => "?").join(",")})`,
      [businessId, divisionId, ...lines!.map((l) => l.variantId)]
    );
    const unit = new Map(variants.map((v) => [Number(v.id), String(v.unit_of_measure)]));
    // Medicines and other items with batch and expiry need both typed from the pack.
    const tracked = await trackedVariants(conn, businessId, lines!.map((l) => l.variantId));
    if (lines!.some((l) => tracked.has(l.variantId) && (!l.lot || !l.expiry))) { await conn.rollback(); go("batch"); }
    const ok = lines!.every((l) => unit.has(l.variantId) && (unit.get(l.variantId) === "METER" || l.quantity.endsWith(".000")));
    if (!ok) { await conn.rollback(); go("items"); }

    // Readable number in the place's style, e.g. AB_AB_KP_OS_01.
    let prefix: string;
    try {
      prefix = await documentPrefix(conn, { businessId, divisionId, branchId, kind: "OS" });
    } catch (e) {
      await conn.rollback();
      if (e instanceof DocNumberError) go("number");
      throw e;
    }
    const [used] = await conn.execute<RowDataPacket[]>(
      `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(entry_no, '_', -1) AS UNSIGNED)), 0) AS top FROM acct_opening_stock
        WHERE legal_business_id = ? AND entry_no LIKE ?`,
      [businessId, `${prefix}\\_%`]
    );
    entryNo = `${prefix}_${String(Number(used[0]?.top ?? 0) + 1).padStart(2, "0")}`;

    const totalPaise = lines!.reduce((s, l) => s + BigInt(l.lineAmount.replace(".", "")), 0n);
    const total = `${totalPaise / 100n}.${String(totalPaise % 100n).padStart(2, "0")}`;
    const [head] = await conn.execute<ResultSetHeader>(
      `INSERT INTO acct_opening_stock
         (legal_business_id, division_id, branch_id, location_id, entry_no, entry_date, brought_by, funding_party_id, funding_agreement_id,
          line_count, total_cost, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [businessId, divisionId, branchId, locationId, entryNo, date, partyId ? "INVESTOR" : "OWNER", partyId, agreementId,
       lines!.length, total, remarks || null, user.id]
    );
    for (const [k, l] of lines!.entries()) {
      // Items with batch and expiry go into the batch typed on the line.
      const batchId = await batchForLine(conn, { businessId, divisionId, variantId: l.variantId, lot: l.lot, expiry: l.expiry, mrp: l.mrp, userId: user.id });
      await moveIn(conn, {
        businessId, divisionId, locationId, variantId: l.variantId, date, movementType: "ADJUSTMENT_IN", sourceType: "OPENING_STOCK",
        sourceId: head.insertId, sourceLineId: k + 1, qtyMilli: BigInt(l.quantity.replace(".", "")), unitCost: l.unitCost,
        totalPaise: BigInt(l.lineAmount.replace(".", "")), remarks: `Opening stock ${entryNo}`, userId: user.id,
      }, batchId);
    }
    // Selling prices typed on the lines (the owner or accountant may set or change them, as on a purchase).
    await saveBuyingPrices(conn, businessId, user.id, lines!);
    await conn.execute(
      `INSERT INTO acct_audit_events (legal_business_id, actor_user_id, action, subject_type, subject_id, details_json)
       VALUES (?, ?, 'OPENING_STOCK_ADDED', 'OPENING_STOCK', ?, ?)`,
      [businessId, user.id, head.insertId, JSON.stringify({ entryNo, total, lines: lines!.length, partyId })]
    );
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => {});
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    if (isMissingTable(e)) go("no-table");
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") go("busy");
    console.error("Opening stock failed", e);
    go("failed");
  } finally {
    conn.release();
  }
  revalidatePath(PAGE);
  revalidatePath("/accounting/stock");
  go("saved", `&no=${encodeURIComponent(entryNo)}`);
}
