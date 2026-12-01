import { NextResponse } from "next/server";

import { getBrand } from "@/lib/brand";
import { mapsTarget } from "@/lib/brand-core";

/**
 * /shop/map: the short address printed in the "Find the shop" QR code on bills. It sends the phone on to the
 * shop's Google Maps location (Set-up > Brand > Map link). A short address makes a QR code every phone can read.
 */
export async function GET(request: Request) {
  const target = mapsTarget(await getBrand());
  if (!target) return NextResponse.redirect(new URL("/shop", request.url), 302);
  return NextResponse.redirect(target, 302);
}
