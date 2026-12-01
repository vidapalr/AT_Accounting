import { test } from "node:test";
import assert from "node:assert/strict";
import { robotsTxt, sitemapXml, llmsTxt, pageMarkdown, homeJsonLd, serverCard, searchProducts, businessInfo, PRIVATE_PATHS } from "../src/lib/agent-ready.ts";
import { brandFrom } from "../src/lib/brand-core.ts";

const base = "https://shop.example.in";
const brand = { ...brandFrom({ legal_name: "Asha Group" }, {}), groupName: "Asha Group", shopName: "Asha Textiles", place: "Kapra, Hyderabad",
  description: "Cotton sets and sarees.", shopPhone: "9640000000", ownerPhone: "9000000001", email: "hi@asha.in",
  instagram: "https://instagram.com/asha", facebook: "", youtube: "", mapLink: "https://maps.app.goo.gl/x", logoLarge: "/brand/logo.png", fileSlug: "asha" };
const products = [
  { id: 7, name: "Cotton saree", description: "Soft cotton & handloom", fromPrice: 1299, available: true, coverId: 3 },
  { id: 9, name: "Silk kurta", description: null, fromPrice: null, available: false, coverId: null },
];

test("robots.txt: sitemap, content signal, private areas closed", () => {
  const r = robotsTxt(base);
  assert.match(r, /^Sitemap: https:\/\/shop\.example\.in\/sitemap\.xml$/m);
  assert.match(r, /^Content-Signal: search=yes, ai-input=yes, ai-train=no$/m);
  for (const p of PRIVATE_PATHS) assert.ok(r.includes(`Disallow: ${p}`), p);
  assert.match(r, /Disallow: \/shop\/bill\//);
});

test("sitemap lists public pages and products only", () => {
  const x = sitemapXml(base, products, "2026-12-01");
  assert.match(x, /<loc>https:\/\/shop\.example\.in\/<\/loc>/);
  assert.match(x, /\/about<\/loc>/); assert.match(x, /\/shop\/7<\/loc>/); assert.match(x, /\/shop\/9<\/loc>/);
  assert.doesNotMatch(x, /accounting|login|bill/);
});

test("llms.txt and markdown pages", () => {
  const l = llmsTxt(base, brand, products);
  assert.match(l, /^# Asha Textiles/); assert.match(l, /Part of Asha Group/); assert.match(l, /\[Cotton saree\]\(https:\/\/shop\.example\.in\/shop\/7\) from ₹1,299/);
  assert.match(l, /sold out/); assert.doesNotMatch(l, /9000000001/);
  assert.match(pageMarkdown("/", base, brand, products, "T"), /\[Shop online\]/);
  assert.match(pageMarkdown("/contact", base, brand, products, ""), /Phone: 9640000000/);
  assert.match(pageMarkdown("/terms", base, brand, products, "No exchange after 7 days"), /No exchange/);
  assert.equal(pageMarkdown("/accounting", base, brand, products, ""), null);
});

test("JSON-LD: organization, store, website, products, sameAs, contact", () => {
  const j = homeJsonLd(base, brand, products);
  const types = j["@graph"].map((n) => n["@type"]);
  assert.deepEqual(types, ["Organization", "Store", "WebSite", "ItemList"]);
  const [org, store] = j["@graph"];
  assert.deepEqual(org.sameAs, ["https://instagram.com/asha", "https://maps.app.goo.gl/x"]);
  assert.equal(org.telephone, "9640000000"); assert.equal(store.email, "hi@asha.in");
  assert.equal(store.address.addressLocality, "Kapra, Hyderabad");
  const offer = j["@graph"][3].itemListElement[0].item.offers;
  assert.deepEqual([offer.price, offer.priceCurrency], [1299, "INR"]);
  assert.equal(j["@graph"][3].itemListElement[1].item.offers, undefined);
  assert.doesNotMatch(JSON.stringify(j), /9000000001/);
});

test("server card, search and business info", () => {
  const c = serverCard(base, brand, "0.1.0");
  assert.equal(c.transport.endpoint, "https://shop.example.in/api/mcp");
  assert.deepEqual(c.tools.map((t) => t.name), ["get_business_info", "search_products", "get_product"]);
  assert.deepEqual(searchProducts(products, "COTTON handloom").map((p) => p.id), [7]);
  assert.deepEqual(searchProducts(products, "").map((p) => p.id), [7, 9]);
  assert.equal(businessInfo(base, brand).phone, "9640000000");
  assert.doesNotMatch(JSON.stringify(businessInfo(base, brand)), /9000000001/);
});

test("address on both business nodes, prices in an offer catalog", async () => {
  const { homeJsonLd, addressLine, llmsTxt } = await import("../src/lib/agent-ready.ts");
  const addr = { street: "12 Main Road", city: "Hyderabad", state: "Telangana", postalCode: "500062" };
  const j = homeJsonLd(base, brand, products, addr);
  const [org, store] = j["@graph"];
  assert.deepEqual(org.address, { "@type": "PostalAddress", streetAddress: "12 Main Road", addressLocality: "Hyderabad", addressRegion: "Telangana", postalCode: "500062", addressCountry: "IN" });
  assert.deepEqual(store.address, org.address);
  assert.equal(store.hasOfferCatalog.itemListElement.length, 1); // only priced products
  assert.equal(store.hasOfferCatalog.itemListElement[0].price, 1299);
  assert.equal(store.hasOfferCatalog.itemListElement[0].itemOffered.name, "Cotton saree");
  // no branch address yet: the town from the brand settings
  assert.deepEqual(homeJsonLd(base, brand, products)["@graph"][0].address, { "@type": "PostalAddress", addressLocality: "Kapra, Hyderabad", addressCountry: "IN" });
  assert.equal(addressLine(addr, "x"), "12 Main Road, Hyderabad, Telangana 500062");
  assert.match(llmsTxt(base, brand, products, addr), /Address: 12 Main Road/);
});
