import type { NextConfig } from "next";

// Security headers (ISO 27001 A.8.23/A.8.26; owner 9 Dec 2026 review). No camera, microphone or location is used by
// any page (photos come through the phone's own file picker), so browsers are told to refuse them.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];
// Private areas: never shown by search engines, even if a link leaks (robots.txt also asks them to stay out).
const PRIVATE = ["/accounting/:path*", "/home/:path*", "/home", "/dashboard/:path*", "/users/:path*", "/users", "/group/:path*", "/group",
  "/funding/:path*", "/funding", "/divisions/:path*", "/divisions", "/branches/:path*", "/branches", "/documents/:path*", "/documents",
  "/account/:path*", "/account", "/api/:path*", "/login/:path*", "/login", "/shop/account/:path*", "/shop/bill/:path*", "/verify/:path*"];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      ...PRIVATE.map((source) => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
    ];
  },
  cacheComponents: true,
  // exceljs pulls in unzipper, whose S3 helper names an optional package we do not use: keep both out of the bundle.
  serverExternalPackages: ["pdfkit", "exceljs", "unzipper"],
  partialPrefetching: true,
  experimental: {
    cpus: 1,
    // Tax papers and challans are uploaded through forms (up to 5 MB each).
    serverActions: { bodySizeLimit: "6mb" },
    // Every request passes through src/proxy.ts, which by default keeps only the first 10 MB of a body:
    // larger photo / video uploads arrived cut off and failed. A video can be up to 60 MB.
    proxyClientMaxBodySize: "80mb",
  },
};

export default nextConfig;