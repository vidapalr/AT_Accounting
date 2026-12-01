/**
 * What the public front of the site tells search engines and AI agents: robots.txt, sitemap, llms.txt,
 * a Markdown copy of the public pages, JSON-LD and the MCP server card. Pure: every word comes from the
 * company's brand settings and its shop, nothing fixed in code. The staff app, bills and customer accounts
 * are private and are never listed, and robots.txt asks crawlers to stay out of them.
 */

import type { Brand } from "./brand-core";

/** The shop's street address (from its first branch with an address), for agents and the contact page. */
export type ShopAddress = { street: string; city: string; state: string; postalCode: string };

/** The address as one line, e.g. "12 Main Road, Kapra, Hyderabad, Telangana 500062". */
export function addressLine(a: ShopAddress | null, place: string): string {
  if (!a) return place;
  const line = [a.street, a.city, [a.state, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return line || place;
}

function postalAddress(a: ShopAddress | null, place: string): Record<string, unknown> | null {
  if (!a && !place) return null;
  return {
    "@type": "PostalAddress",
    ...(a?.street ? { streetAddress: a.street } : {}),
    addressLocality: a?.city || place,
    ...(a?.state ? { addressRegion: a.state } : {}),
    ...(a?.postalCode ? { postalCode: a.postalCode } : {}),
    addressCountry: "IN",
  };
}

export type PublicProduct = { id: number; name: string; description: string | null; fromPrice: number | null; available: boolean; coverId: number | null };

/** The pages agents may read. Everything else (staff app, bills, accounts, checkout) stays out. */
export const PUBLIC_PAGES = [
  { path: "/", name: "Home" },
  { path: "/about", name: "About us" },
  { path: "/contact", name: "Contact" },
  { path: "/terms", name: "Terms" },
  { path: "/shop", name: "Shop" },
] as const;

/** Private areas: crawlers and agents are asked not to go there (they need a login anyway). */
export const PRIVATE_PATHS = ["/accounting", "/dashboard", "/users", "/login", "/api/", "/shop/account", "/shop/cart", "/shop/checkout", "/shop/bill/", "/shop/thanks"];

/** How the content may be used (Content Signals): found in search and quoted by assistants, not used to train AI. */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";

export function robotsTxt(base: string): string {
  return [
    "# Public pages may be read. The staff app, bills and customer accounts are private.",
    "User-agent: *",
    `Content-Signal: ${CONTENT_SIGNAL}`,
    "Allow: /",
    "Allow: /api/mcp",
    "Allow: /api/shop/media/",
    ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`),
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function sitemapXml(base: string, products: PublicProduct[], today: string): string {
  const urls = [...PUBLIC_PAGES.map((p) => p.path), ...products.map((p) => `/shop/${p.id}`)];
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    ...urls.map((u) => `  <url><loc>${xml(base + (u === "/" ? "/" : u))}</loc><lastmod>${today}</lastmod></url>`),
    `</urlset>`,
    "",
  ].join("\n");
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const sameAs = (b: Brand) => [b.instagram, b.facebook, b.youtube, b.mapLink].filter((u) => /^https:\/\/[^\s"'<>]+$/.test(u));

export function llmsTxt(base: string, b: Brand, products: PublicProduct[], address: ShopAddress | null = null): string {
  const lines = [
    `# ${b.shopName}`,
    "",
    `> ${b.description || `${b.shopName}${b.place ? `, ${b.place}` : ""}.`}${b.shopName !== b.groupName ? ` Part of ${b.groupName}.` : ""}`,
    "",
    "## Pages",
    ...PUBLIC_PAGES.map((p) => `- [${p.name}](${base}${p.path === "/" ? "/" : p.path})`),
    "",
    "## Contact",
    ...(b.shopPhone ? [`- Phone: ${b.shopPhone}`] : []),
    ...(b.email ? [`- Email: ${b.email}`] : []),
    ...(addressLine(address, b.place) ? [`- Address: ${addressLine(address, b.place)}`] : []),
    ...(b.mapLink ? [`- Map: ${b.mapLink}`] : []),
    "",
  ];
  if (products.length) {
    lines.push("## Products", ...products.slice(0, 50).map((p) => `- [${p.name}](${base}/shop/${p.id})${p.fromPrice ? ` from ${rupees(p.fromPrice)}` : ""}${p.available ? "" : " (sold out)"}`), "");
  }
  lines.push("## For agents", `- MCP server (read-only shop tools): ${base}/api/mcp`, `- Server card: ${base}/.well-known/mcp/server-card.json`, "- The staff app, bills and customer accounts are private and need a login.", "");
  return lines.join("\n");
}

/** A Markdown copy of one public page, for agents that ask for text/markdown. Null for other pages. */
export function pageMarkdown(path: string, base: string, b: Brand, products: PublicProduct[], terms: string, address: ShopAddress | null = null): string | null {
  const where = addressLine(address, b.place);
  const contact = [b.shopPhone && `Phone: ${b.shopPhone}`, b.email && `Email: ${b.email}`, where && `Address: ${where}`, b.mapLink && `Map: ${b.mapLink}`].filter(Boolean).join("\n\n");
  switch (path) {
    case "/":
      return [
        `# ${b.shopName}`, "", b.tagline ? `*${b.tagline}*\n` : "", b.description, "",
        products.length ? "## Prices\n\n" + products.slice(0, 12).map((p) => `- [${p.name}](${base}/shop/${p.id})${p.fromPrice ? ` from ${rupees(p.fromPrice)}` : ""}`).join("\n") + "\n" : "",
        `[Shop online](${base}/shop) · [About us](${base}/about) · [Contact](${base}/contact) · [Terms](${base}/terms)`, "",
      ].join("\n");
    case "/about":
      return `# About ${b.shopName}\n\n${b.description || b.shopName}\n\n${b.shopName !== b.groupName ? `${b.shopName} is part of ${b.groupName}.\n\n` : ""}${contact}\n`;
    case "/contact":
      return `# Contact ${b.shopName}\n\n${contact || "Contact details will be added soon."}\n`;
    case "/terms":
      return `# Terms\n\n${terms || "Please ask at the shop for our terms."}\n`;
    default:
      return null;
  }
}

type Json = Record<string, unknown>;

const priced = (products: PublicProduct[]) => products.filter((p) => p.fromPrice !== null && p.fromPrice > 0);

/** One price as schema.org Offer (with the product inside when listed on its own). */
function offerOf(base: string, p: PublicProduct, withItem = true): Json {
  return {
    "@type": "Offer", priceCurrency: "INR", price: p.fromPrice, url: `${base}/shop/${p.id}`,
    availability: p.available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    ...(withItem ? { itemOffered: { "@type": "Product", name: p.name, url: `${base}/shop/${p.id}` } } : {}),
  };
}

/** JSON-LD for the front page: the group, the shop, the website and its newest products. */
export function homeJsonLd(base: string, b: Brand, products: PublicProduct[], address: ShopAddress | null = null): Json {
  const postal = postalAddress(address, b.place);
  const org: Json = {
    "@type": "Organization", "@id": `${base}/#organization`, name: b.groupName, url: `${base}/`,
    ...(b.logoLarge ? { logo: base + b.logoLarge } : {}),
    ...(b.email ? { email: b.email } : {}), ...(b.shopPhone ? { telephone: b.shopPhone } : {}),
    ...(postal ? { address: postal } : {}),
    ...(sameAs(b).length ? { sameAs: sameAs(b) } : {}),
  };
  const store: Json = {
    "@type": "Store", "@id": `${base}/#store`, name: b.shopName, url: `${base}/shop`,
    ...(b.description ? { description: b.description } : {}),
    ...(b.logoLarge ? { image: base + b.logoLarge } : {}),
    ...(b.shopPhone ? { telephone: b.shopPhone } : {}), ...(b.email ? { email: b.email } : {}),
    ...(postal ? { address: postal } : {}),
    ...(b.mapLink ? { hasMap: b.mapLink } : {}),
    ...(sameAs(b).length ? { sameAs: sameAs(b) } : {}),
    parentOrganization: { "@id": `${base}/#organization` },
    currenciesAccepted: "INR",
    ...(priced(products).length ? { hasOfferCatalog: { "@type": "OfferCatalog", name: `${b.shopName} prices`, url: `${base}/shop`, itemListElement: priced(products).slice(0, 20).map((p) => offerOf(base, p)) } } : {}),
  };
  const site: Json = { "@type": "WebSite", "@id": `${base}/#website`, name: b.shopName, url: `${base}/`, publisher: { "@id": `${base}/#organization` } };
  const graph: Json[] = [org, store, site];
  if (products.length) {
    graph.push({
      "@type": "ItemList", name: `New in ${b.shopName}`,
      itemListElement: products.slice(0, 10).map((p, i) => ({
        "@type": "ListItem", position: i + 1,
        item: {
          "@type": "Product", name: p.name, url: `${base}/shop/${p.id}`,
          ...(p.description ? { description: p.description.slice(0, 300) } : {}),
          ...(p.coverId ? { image: `${base}/api/shop/media/${p.coverId}` } : {}),
          ...(p.fromPrice ? { offers: offerOf(base, p, false) } : {}),
        },
      })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

/** The MCP Server Card (SEP-1649): where the read-only shop tools are and what they do. */
export function serverCard(base: string, b: Brand, version: string): Json {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json",
    version: "1.0",
    protocolVersion: "2025-06-18",
    serverInfo: { name: `${b.fileSlug || "shop"}-shop`, title: `${b.shopName} shop`, version },
    description: `Read-only tools for ${b.shopName}: business details and the products in the online shop. No login, no personal data.`,
    transport: { type: "streamable-http", endpoint: `${base}/api/mcp` },
    capabilities: { tools: { listChanged: false } },
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    authentication: { required: false },
  };
}

/** The tools offered to agents (MCP and WebMCP). All read-only, all public shop data. */
export const MCP_TOOLS = [
  { name: "get_business_info", description: "The shop's name, description, phone, email, place, map link and social profiles.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "search_products", description: "Search the online shop by words in the product name or description. Returns up to 20 products with prices.", inputSchema: { type: "object", properties: { query: { type: "string", description: "Words to look for, e.g. 'cotton saree'" } }, required: ["query"], additionalProperties: false } },
  { name: "get_product", description: "One product from the online shop with its sizes, colours, prices and whether it is in stock.", inputSchema: { type: "object", properties: { id: { type: "integer", description: "Product id from search_products" } }, required: ["id"], additionalProperties: false } },
] as const;

/** Words to products: every word must appear in the name or description (case ignored). */
export function searchProducts<T extends { name: string; description: string | null }>(items: T[], query: string, limit = 20): T[] {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return items.slice(0, limit);
  return items.filter((p) => { const hay = `${p.name} ${p.description ?? ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); }).slice(0, limit);
}

/** The business details given to agents (no owner phone: that one is for invoices only). */
export function businessInfo(base: string, b: Brand, address: ShopAddress | null = null): Json {
  return {
    name: b.shopName, group: b.groupName, description: b.description, tagline: b.tagline, place: b.place, address: addressLine(address, b.place) || null,
    phone: b.shopPhone || null, email: b.email || null, map: b.mapLink || null, website: `${base}/`, shop: `${base}/shop`, profiles: sameAs(b),
  };
}
