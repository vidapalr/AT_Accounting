
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { nextCode } from "@/lib/codes";
import { requireAccess } from "@/lib/auth";
import { isMissingColumn } from "@/lib/db-errors";

const PAGE = "/accounting/suppliers";

const TYPES = [
  "MANUFACTURER",
  "WHOLESALER",
  "WEAVER",
  "DISTRIBUTOR",
  "OTHER",
];

const TERMS = ["ADVANCE", "CASH", "CREDIT"];

function get(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optional(value: string): string | null {
  return value === "" ? null : value;
}

export async function createSupplierAction(
  form: FormData
): Promise<void> {
  const user = await requireAccess("purchases");
  const businessId = user.legal_business_id;

  const code = await nextCode(db, { table: "acct_suppliers", column: "supplier_code", prefix: "SUP-", width: 4, where: "legal_business_id = ?", params: [businessId] });
  const name = get(form, "supplier_name");
  const type = get(form, "supplier_type");
  const contact = get(form, "contact_person");
  const mobile = get(form, "mobile");
  const whatsapp = get(form, "whatsapp_number");
  const email = get(form, "email");
  const address = get(form, "address");
  const city = get(form, "city");
  const state = get(form, "state_name");
  const pin = get(form, "postal_code");
  const gstin = get(form, "gstin").toUpperCase();
  const terms = get(form, "payment_terms");
  const daysText = get(form, "credit_days") || "0";
  const notes = get(form, "notes");

  const creditDays = Number(daysText);

  const valid =
    /^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(code) &&
    name.length >= 2 &&
    name.length <= 180 &&
    TYPES.includes(type) &&
    contact.length <= 150 &&
    mobile.length <= 20 &&
    whatsapp.length <= 20 &&
    email.length <= 190 &&
    address.length <= 500 &&
    city.length <= 100 &&
    state.length <= 100 &&
    pin.length <= 12 &&
    notes.length <= 1000 &&
    (gstin === "" ||
      /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) &&
    TERMS.includes(terms) &&
    /^\d+$/.test(daysText) &&
    Number.isSafeInteger(creditDays) &&
    creditDays >= 0 &&
    creditDays <= 65535 &&
    (terms === "CREDIT" || creditDays === 0);

  if (!valid) {
    redirect(`${PAGE}?result=invalid`);
  }

  const conn = await db.getConnection();
  let result = "failed";

  try {
    await conn.beginTransaction();

    // Serialize administrative writes by business.
    const [business] = await conn.execute<RowDataPacket[]>(
      `SELECT id
       FROM acct_legal_businesses
       WHERE id = ?
       FOR UPDATE`,
      [businessId]
    );

    if (business.length !== 1) {
      result = "business-not-found";
    } else {
      const [duplicate] = await conn.execute<RowDataPacket[]>(
        `SELECT id
         FROM acct_suppliers
         WHERE legal_business_id = ?
           AND supplier_code = ?
         LIMIT 1`,
        [businessId, code]
      );

      if (duplicate.length > 0) {
        result = "duplicate";
      } else {
        const [inserted] = await conn.execute<ResultSetHeader>(
          `INSERT INTO acct_suppliers (
             legal_business_id,
             supplier_code,
             supplier_name,
             supplier_type,
             contact_person,
             mobile,
             whatsapp_number,
             email,
             address,
             city,
             state_name,
             postal_code,
             gstin,
             payment_terms,
             credit_days,
             notes,
             created_by
           ) VALUES (
             ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?, ?, ?
           )`,
          [
            businessId,
            code,
            name,
            type,
            optional(contact),
            optional(mobile),
            optional(whatsapp),
            optional(email),
            optional(address),
            optional(city),
            optional(state),
            optional(pin),
            optional(gstin),
            terms,
            creditDays,
            optional(notes),
            user.id,
          ]
        );

        await conn.execute(
          `INSERT INTO acct_audit_events (
             legal_business_id,
             actor_user_id,
             action,
             subject_type,
             subject_id,
             details_json
           ) VALUES (?, ?, ?, ?, ?, ?)`,
          [
            businessId,
            user.id,
            "SUPPLIER_CREATED",
            "SUPPLIER",
            inserted.insertId,
            JSON.stringify({
              supplier_code: code,
              supplier_name: name,
              supplier_type: type,
            }),
          ]
        );

        await conn.commit();
        result = "created";
      }
    }

    if (result !== "created") {
      await conn.rollback();
    }
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error("Supplier creation failed", error);
  } finally {
    conn.release();
  }

  if (result === "created") {
    revalidatePath(PAGE);
  }

  redirect(`${PAGE}?result=${result}`);
}

/** A supplier's GST details: GSTIN (empty = not registered) and whether they are on the composition scheme. */
export async function saveSupplierGstAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const id = Number(get(form, "supplier_id"));
  const gstin = get(form, "gstin").toUpperCase();
  if (!Number.isSafeInteger(id) || id <= 0 || (gstin !== "" && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin))) {
    redirect(`${PAGE}?result=invalid`);
  }
  await db.execute(`UPDATE acct_suppliers SET gstin = ? WHERE legal_business_id = ? AND id = ?`, [gstin || null, user.legal_business_id, id]);
  await db
    .execute(`UPDATE acct_suppliers SET gst_composition = ? WHERE legal_business_id = ? AND id = ?`, [form.get("gst_composition") === "1" ? 1 : 0, user.legal_business_id, id])
    .catch((e) => {
      if (!isMissingColumn(e)) throw e;
    });
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=gst-saved`);
}

/** A supplier's short code for the end of SKUs (2 to 4 letters; empty = first two letters of the name). */
export async function saveSupplierShortCodeAction(form: FormData): Promise<void> {
  const user = await requireAccess("purchases");
  const id = Number(get(form, "supplier_id"));
  const code = get(form, "short_code").toUpperCase().replace(/[^A-Z]/g, "");
  if (!Number.isSafeInteger(id) || id <= 0 || (code !== "" && (code.length < 2 || code.length > 4))) redirect(`${PAGE}?result=short-code-invalid`);
  try {
    await db.execute(`UPDATE acct_suppliers SET short_code = ? WHERE legal_business_id = ? AND id = ?`, [code || null, user.legal_business_id, id]);
  } catch (e) {
    if (isMissingColumn(e)) redirect(`${PAGE}?result=short-code-not-ready`);
    throw e;
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?result=short-code-saved`);
}
