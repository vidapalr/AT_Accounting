import { NextRequest, NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { photoAllowed } from "@/lib/home-data";
import { readMediaRange } from "@/lib/media-storage";

/** A staff photo: for the person, staff managers, and logins working at that person's branch. */
export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || user.role === "INVESTOR") return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await context.params;
  if (!/^[1-9]\d*$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const { key, ok } = await photoAllowed(user, Number(id), canAccess(user, "salary"));
  if (!ok || !key) return new NextResponse("Not found", { status: 404 });
  const data = await readMediaRange(key);
  if (!data) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(data), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" },
  });
}
