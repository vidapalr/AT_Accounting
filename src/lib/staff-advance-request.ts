/**
 * Author: Ravi Shanker Vidapalapati
 * Created (14 Dec 2026, tracker 1.59 part 2, review 3.2 and the extra tests): the two database steps that tie an
 * advance to an approved staff request, moved out of the save so they can be tested on a real database.
 * Before: written inside giveStaffAdvanceAction. Now: the action calls these inside its own transaction.
 * 1. holdApprovedRequest: reads and holds (FOR UPDATE) the request; it must be this person's approved advance
 *    request, not given yet, for exactly this amount. A second payment at the same moment waits here, then finds it
 *    given and is refused.
 * 2. markRequestGiven: marks it given with the new advance; anything but exactly one row changed stops the save.
 * Both throw RequestProblem with the words to show; the caller rolls back, so nothing is given.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { isMissingColumn, isMissingTable } from "./db-errors.ts";
import { advanceAgainstRequestProblem } from "./staff-requests.ts";

export class RequestProblem extends Error {}

type Q = Pick<PoolConnection, "execute">;

export async function holdApprovedRequest(conn: Q, businessId: number, requestId: number, employeeId: number, amountPaise: bigint): Promise<void> {
  let rows: RowDataPacket[];
  try {
    [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT id, ROUND(amount * 100) AS paise, advance_id FROM acct_staff_requests
        WHERE legal_business_id = ? AND id = ? AND employee_id = ? AND kind = 'ADVANCE' AND status = 'APPROVED' FOR UPDATE`,
      [businessId, requestId, employeeId]
    );
  } catch (e) {
    if (isMissingTable(e) || isMissingColumn(e)) throw new RequestProblem("Staff requests are not set up yet (database step 111). Nothing was given.");
    throw e;
  }
  if (!rows[0]) throw new RequestProblem("That is not an approved advance request for this person. Nothing was given.");
  if (rows[0].advance_id !== null) throw new RequestProblem("This request was already given. Nothing was given twice.");
  const problem = advanceAgainstRequestProblem(amountPaise, rows[0].paise === null ? null : BigInt(String(rows[0].paise).split(".")[0]));
  if (problem) throw new RequestProblem(problem);
}

export async function markRequestGiven(conn: Q, businessId: number, requestId: number, advanceId: number): Promise<void> {
  const [u] = await conn.execute<ResultSetHeader>(
    `UPDATE acct_staff_requests SET advance_id = ? WHERE legal_business_id = ? AND id = ? AND advance_id IS NULL`,
    [advanceId, businessId, requestId]
  );
  if (u.affectedRows !== 1) throw new RequestProblem("The request could not be marked as given, so nothing was given. Please try again.");
}
