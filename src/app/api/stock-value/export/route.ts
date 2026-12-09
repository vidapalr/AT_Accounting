import type { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { fromThisSite } from "@/lib/same-origin";
import { todayInIndia } from "@/lib/format";
import { buildCopy, copyWorkbook, readCopyRequest } from "@/lib/stock-value-copy";

/** Stock > Stock value: the Excel copy with the values chosen on screen (worked out again here). */
export async function POST(request: NextRequest) {
  if (!fromThisSite(request)) return new Response("Forbidden", { status: 403 });
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  if (!canAccess(user, "reports")) return new Response("Not allowed.", { status: 403 });
  const req = readCopyRequest(await request.json().catch(() => null));
  if (!req) return new Response("Bad request.", { status: 400 });
  const copy = await buildCopy(user, req);
  const buf = await copyWorkbook(copy, todayInIndia());
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="stock-value-${todayInIndia()}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
