import ExcelJS from "exceljs";

import { getSessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { getBrand } from "@/lib/brand";
import { STAFFING_WORDS, type Staffing } from "@/lib/reporting-core";
import type { RowDataPacket } from "mysql2";

/**
 * Staff > Reporting structure: the position register as Excel, in the columns of the owner's template, so it can
 * be filled in and loaded back. With no seats it is the blank template.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  if (!canAccess(user, "salary")) return new Response("Not allowed.", { status: 403 });
  const businessId = user.legal_business_id;
  let rows: RowDataPacket[] = [];
  let revision: RowDataPacket | undefined;
  try {
    [rows] = await db.execute<RowDataPacket[]>(
      `SELECT p.position_code, p.unit_name, p.title, up.position_code AS up_code, up.title AS up_title,
              CASE WHEN h.status = 'LEFT' THEN NULL ELSE h.full_name END AS holder, p.staffing, a.full_name AS acting,
              p.acting_approved_by, DATE_FORMAT(p.acting_approved_on, '%d %b %Y') AS acting_on, p.functional_note, f.title AS f_title, p.responsibility
         FROM acct_positions p
         LEFT JOIN acct_positions up ON up.id = p.reports_to_position_id AND up.legal_business_id = p.legal_business_id
         LEFT JOIN acct_positions f ON f.id = p.functional_to_position_id AND f.legal_business_id = p.legal_business_id
         LEFT JOIN acct_employees h ON h.id = p.holder_employee_id AND h.legal_business_id = p.legal_business_id
         LEFT JOIN acct_employees a ON a.id = p.acting_employee_id AND a.legal_business_id = p.legal_business_id
        WHERE p.legal_business_id = ? AND p.status = 'ACTIVE' ORDER BY p.sort_order, p.id`,
      [businessId]
    );
    const [r] = await db.execute<RowDataPacket[]>(
      `SELECT revision_no, approved_by_name, DATE_FORMAT(approved_on, '%d %b %Y') AS d, DATE_FORMAT(effective_from, '%d %b %Y') AS f
         FROM acct_position_revisions WHERE legal_business_id = ? ORDER BY revision_no DESC LIMIT 1`, [businessId]);
    revision = r[0];
  } catch {
    /* file 126 not run: the blank template */
  }
  const brand = await getBrand(businessId);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Position register");
  sheet.columns = [
    { header: "Position ID", width: 12 }, { header: "Unit", width: 22 }, { header: "Position", width: 36 }, { header: "Reports to ID", width: 13 },
    { header: "Reports to position", width: 30 }, { header: "Employee name", width: 26 }, { header: "Staffing status", width: 15 },
    { header: "Acting employee", width: 22 }, { header: "Cover approved by / date", width: 26 }, { header: "Functional reporting", width: 30 },
    { header: "Responsibility and authority", width: 60 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  for (const r of rows) {
    sheet.addRow([
      r.position_code, r.unit_name, r.title, r.up_code ?? "", r.up_title ?? "", r.holder ?? "", STAFFING_WORDS[r.staffing as Staffing] ?? r.staffing,
      r.acting ?? "", [r.acting_approved_by, r.acting_on].filter(Boolean).join(" / "),
      r.functional_note ?? (r.f_title ? String(r.f_title) : ""), r.responsibility ?? "",
    ]).alignment = { wrapText: true, vertical: "top" };
  }
  const about = book.addWorksheet("About");
  about.columns = [{ width: 22 }, { width: 90 }];
  about.addRows([
    ["Company", brand.groupName],
    ["Revision", revision ? `Rev ${revision.revision_no}, approved by ${revision.approved_by_name} on ${revision.d}, in effect from ${revision.f}` : "Not yet approved"],
    ["Staffing status", "Confirmed (someone holds it), Vacant (known open seat), Planned (future seat), To confirm (not known yet)."],
    ["Loading back", "Seats are matched by Position ID. Leave the ID empty for a new seat and one is made. Employee names must match Staff records."],
    ["Quality basis", "ISO 9001:2015 clause 5.3: responsibilities and authorities assigned, communicated and understood."],
  ]);
  const buf = await book.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="reporting-structure.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
