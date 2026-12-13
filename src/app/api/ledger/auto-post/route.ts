import { timingSafeEqual } from "node:crypto";

import { db } from "@/lib/db";
import { autoPostPending } from "@/lib/ledger/auto-post";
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
      results[businessId] = await autoPostPending(db, businessId, { force: true });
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
