import { timingSafeEqual } from "node:crypto";

import { db } from "@/lib/db";
import { autoPostPending } from "@/lib/ledger/auto-post";
import { autoSettleAll } from "@/lib/party-setoff";
import { allBusinessIds } from "@/lib/tenant";

function authorised(request: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected || expected.length < 16) return false;
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request) {
  if (!authorised(request)) return new Response("Forbidden", { status: 403 });
  let ids: number[];
  try {
    ids = await allBusinessIds();
  } catch (error) {
    console.error("Auto-post: could not list the companies", error);
    return Response.json({ error: "Auto-post failed. See the server log." }, { status: 500 });
  }
  // Every company on its own (review D1-03): one company that cannot be read does not stop the others.
  // A failed company is listed and simply tried again on the next run (every 15 minutes); nothing half-posts,
  // because each record posts in its own transaction. Each one's "Automatic posting" switch still decides.
  const results: Record<number, unknown> = {};
  const failed: number[] = [];
  for (const businessId of ids) {
    try {
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (16 Dec 2026, tracker 1.61 review D16b): keep going while records are left over the 300-per-run limit
       * and the last run posted something (at most 10 runs per call). Before: one run per call, 300 records.
       * Records that keep failing go last in each run (fairOrder), so they cannot keep the others waiting.
       */
      // Review D16c (16 Dec 2026): failures are added up over all rounds too (before: only the last round's were kept).
      /*
       * Author: Ravi Shanker Vidapalapati
       * Change (24 Dec 2026, automatic set-offs): first set off the open bills of people who are both customer and
       * supplier (when the company switch is on), so the new set-offs are posted in this same run. A failure is
       * logged and counted in the reply, and tried again on the next run; posting goes on regardless.
       */
      let settled: { made: string[]; failed: number[] } = { made: [], failed: [] };
      try {
        settled = await autoSettleAll(db, businessId);
      } catch (error) {
        console.error("Automatic set-off failed for company", businessId, error);
        settled = { made: [], failed: [-1] };
      }
      let r = await autoPostPending(db, businessId, { force: true });
      let total = r.posted, failedTotal = r.failed ?? 0, rounds = 1;
      while ((r.remaining ?? 0) > 0 && r.posted > 0 && rounds < 10) {
        r = await autoPostPending(db, businessId, { force: true });
        total += r.posted; failedTotal += r.failed ?? 0; rounds += 1;
      }
      results[businessId] = { ...r, posted: total, failed: failedTotal, rounds, setoffs: settled.made.length, setoffsFailed: settled.failed.length };
    } catch (error) {
      console.error("Auto-post failed for company", businessId, error);
      results[businessId] = { error: "failed; will be tried again on the next run" };
      failed.push(businessId);
    }
  }
  // 500 when any company failed, so the hosting job's log shows it; the others are already done.
  return Response.json({ results, failed }, { status: failed.length ? 500 : 200 });
}

export const GET = handle;
export const POST = handle;
