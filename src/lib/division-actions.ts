
"use server";

import { cleanHost } from "@/lib/scope";
import { ensureDivisionStore } from "@/lib/branch-places";
import { branchLetters, companyDivisionLetters } from "@/lib/readable-codes";
import { asTrade } from "@/lib/trade-types";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { nextCode } from "@/lib/codes";
import { requireGroupOwner } from "@/lib/auth";

type ActionResult = {
  success: boolean;
  message: string;
};

type CountRow = RowDataPacket & { total: number };
type DivisionRow = RowDataPacket & {
  id: number;
  code: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
};

function readText(
  formData: FormData,
  key: string
): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function validateDivision(
  code: string,
  name: string
): string | null {
  if (!/^[A-Z][A-Z0-9_-]{1,31}$/.test(code)) {
    return "Invalid division code.";
  }

  if (name.length < 3 || name.length > 180) {
    return "Division name must contain 3 to 180 characters.";
  }

  return null;
}

async function createDivision(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireGroupOwner();

  const businessId = user.legal_business_id;
  const name = readText(formData, "name");
  // Readable code: the division's letters (the same ones its paper numbers use), never another division's.
  const [others] = await db.execute<RowDataPacket[]>(
    `SELECT d.id, d.name, s.setting_value AS saved FROM acct_divisions d
       LEFT JOIN acct_business_settings s ON s.legal_business_id = d.legal_business_id AND s.setting_key = CONCAT('doc_division_code_', d.id)
      WHERE d.legal_business_id = ?`, [businessId]);
  const [codes] = await db.execute<RowDataPacket[]>(`SELECT code FROM acct_divisions WHERE legal_business_id = ?`, [businessId]);
  const taken = new Set(codes.map((r) => String(r.code).toUpperCase()));
  // A new division's letters are its initials ("Abhiram Medicals" -> AM), kept for good as its saved letters, so they
  // never change when other divisions are added. Older divisions keep the letters they already print.
  const usedLetters = [...companyDivisionLetters(others.map((r) => ({ id: Number(r.id), name: String(r.name), saved: r.saved ? String(r.saved) : null }))).values()];
  let code = branchLetters(name, usedLetters);
  if (taken.has(code)) code = await nextCode(db, { table: "acct_divisions", column: "code", prefix: "DIV-", width: 2, where: "legal_business_id = ?", params: [businessId] });

  const validation = validateDivision(code, name);

  if (validation) {
    return { success: false, message: validation };
  }

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    // Serialize division changes within this business.
    const [businesses] = await connection.execute<RowDataPacket[]>(
      `SELECT id
       FROM acct_legal_businesses
       WHERE id = ?
       FOR UPDATE`,
      [businessId]
    );

    if (businesses.length !== 1) {
      await connection.rollback();
      return { success: false, message: "Business not found." };
    }

    const [duplicates] = await connection.execute<CountRow[]>(
      `SELECT COUNT(*) AS total
       FROM acct_divisions
       WHERE legal_business_id = ?
         AND code = ?`,
      [businessId, code]
    );

    if (Number(duplicates[0].total) > 0) {
      await connection.rollback();
      return {
        success: false,
        message: "Division code already exists.",
      };
    }

    const [result] = await connection.execute<ResultSetHeader>(
      `INSERT INTO acct_divisions
       (legal_business_id, code, name, status)
       VALUES (?, ?, ?, 'ACTIVE')`,
      [businessId, code, name]
    );
    await connection.execute(
      `INSERT INTO acct_business_settings (legal_business_id, setting_key, setting_value, updated_by) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
      [businessId, `doc_division_code_${result.insertId}`, /^[A-Z]{2,4}$/.test(code) ? code : branchLetters(name, usedLetters), user.id]);
    // Its main store, so it can buy stock straight away (purchases are received into the division's main store).
    await ensureDivisionStore(connection, { businessId, divisionId: result.insertId, divisionName: name, userId: user.id });
    // What the division sells; its forms follow it (column added by migration 102).
    const trade = asTrade(readText(formData, "trade_type"));
    await connection.execute(`UPDATE acct_divisions SET trade_type = ? WHERE id = ?`, [trade, result.insertId]).catch((e: { code?: string }) => {
      if (e.code !== "ER_BAD_FIELD_ERROR") throw e;
    });

    await connection.execute(
      `INSERT INTO acct_audit_events
       (legal_business_id, actor_user_id,
        action, subject_type, subject_id, details_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        businessId,
        user.id,
        "DIVISION_CREATED",
        "DIVISION",
        result.insertId,
        JSON.stringify({
          code,
          name,
          status: "ACTIVE",
        }),
      ]
    );

    await connection.commit();

    return {
      success: true,
      message: "Division created successfully.",
    };
  } catch (error) {
    await connection.rollback();
    console.error("Create division failed:", error);

    return {
      success: false,
      message: "Unable to create division.",
    };
  } finally {
    connection.release();
  }
}

async function updateDivision(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireGroupOwner();

  const businessId = user.legal_business_id;
  const idText = readText(formData, "divisionId");
  const divisionId = Number(idText);
  const name = readText(formData, "name");
  const status = readText(formData, "status");

  if (
    !/^[1-9]\d*$/.test(idText) ||
    !Number.isSafeInteger(divisionId)
  ) {
    return { success: false, message: "Invalid division ID." };
  }

  if (name.length < 3 || name.length > 180) {
    return {
      success: false,
      message: "Division name must contain 3 to 180 characters.",
    };
  }

  if (status !== "ACTIVE" && status !== "INACTIVE") {
    return { success: false, message: "Invalid division status." };
  }

  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [businesses] = await connection.execute<RowDataPacket[]>(
      `SELECT id
       FROM acct_legal_businesses
       WHERE id = ?
       FOR UPDATE`,
      [businessId]
    );

    if (businesses.length !== 1) {
      await connection.rollback();
      return { success: false, message: "Business not found." };
    }

    const [rows] = await connection.execute<DivisionRow[]>(
      `SELECT id, code, name, status
       FROM acct_divisions
       WHERE id = ? AND legal_business_id = ?
       FOR UPDATE`,
      [divisionId, businessId]
    );

    const current = rows[0];

    if (!current) {
      await connection.rollback();
      return { success: false, message: "Division not found." };
    }

    const trade = readText(formData, "trade_type");
    if (trade) {
      await connection.execute(`UPDATE acct_divisions SET trade_type = ? WHERE id = ? AND legal_business_id = ?`, [asTrade(trade), divisionId, businessId]).catch((e: { code?: string }) => {
        if (e.code !== "ER_BAD_FIELD_ERROR") throw e;
      });
    }
    /*
     * Author: Ravi Shanker Vidapalapati
     * Change (1 Jan 2027, owner 1 Jan 19:45, migration 160): the division's staff web address (chits.abhiraminc.com).
     * Before: no such box. Now: saved in the company's web addresses with this division; empty removes it; an address
     * used by the company itself or by another division is refused; one address per division. Saved with the rest of
     * the division in this transaction.
     */
    if (formData.has("web_host")) {
      const host = cleanHost(readText(formData, "web_host"));
      if (host === null) { await connection.rollback(); return { success: false, message: "The staff web address must look like chits.abhiraminc.com." }; }
      try {
        if (host) {
          const [used] = await connection.execute<RowDataPacket[]>(`SELECT legal_business_id, division_id FROM acct_business_hosts WHERE host = ? FOR UPDATE`, [host]);
          if (used[0] && (Number(used[0].legal_business_id) !== businessId || Number(used[0].division_id ?? 0) !== divisionId)) {
            await connection.rollback();
            return { success: false, message: "That web address is already used by the company or another division." };
          }
        }
        await connection.execute(`DELETE FROM acct_business_hosts WHERE legal_business_id = ? AND division_id = ? AND host <> ?`, [businessId, divisionId, host]);
        if (host) {
          await connection.execute(
            `INSERT INTO acct_business_hosts (host, legal_business_id, division_id, purpose, status) VALUES (?, ?, ?, 'APP', 'ACTIVE')
             ON DUPLICATE KEY UPDATE status = 'ACTIVE'`, [host, businessId, divisionId]);
        }
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "ER_BAD_FIELD_ERROR" || code === "ER_NO_SUCH_TABLE") {
          await connection.rollback();
          return { success: false, message: "Staff web addresses need the database step 160_division_web_address. Paste it in the phpMyAdmin SQL tab, then save again." };
        }
        throw e;
      }
    }
    if (current.name === name && current.status === status) {
      await connection.commit();
      return { success: true, message: "Saved." };
    }

    await connection.execute(
      `UPDATE acct_divisions
       SET name = ?, status = ?
       WHERE id = ? AND legal_business_id = ?`,
      [name, status, divisionId, businessId]
    );

    await connection.execute(
      `INSERT INTO acct_audit_events
       (legal_business_id, actor_user_id,
        action, subject_type, subject_id, details_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        businessId,
        user.id,
        "DIVISION_UPDATED",
        "DIVISION",
        divisionId,
        JSON.stringify({
          before: {
            name: current.name,
            status: current.status,
          },
          after: { name, status },
        }),
      ]
    );

    await connection.commit();

    return {
      success: true,
      message: "Division updated successfully.",
    };
  } catch (error) {
    await connection.rollback();
    console.error("Update division failed:", error);

    return {
      success: false,
      message: "Unable to update division.",
    };
  } finally {
    connection.release();
  }
}

function redirectWithResult(result: ActionResult): never {
  const params = new URLSearchParams({
    status: result.success ? "success" : "error",
    message: result.message,
  });

  redirect(`/divisions?${params.toString()}`);
}

export async function createDivisionAction(formData: FormData) {
  const result = await createDivision(formData);

  if (result.success) {
    revalidatePath("/divisions");
  }

  redirectWithResult(result);
}

export async function updateDivisionAction(formData: FormData) {
  const result = await updateDivision(formData);

  if (result.success) {
    revalidatePath("/divisions");
  }

  redirectWithResult(result);
}
