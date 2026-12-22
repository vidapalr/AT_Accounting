// Author: Ravi Shanker Vidapalapati
// Created (21 Dec 2026, owner 18:40: "Not sent: (#132012) Parameter format does not match format in the created
// template"): the approved template decides what is sent. On 159c7ed the app always sent a photo and three numbered
// fill-ins, which WhatsApp refuses for a template shaped otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import { templateShape as shapeFor, templateComponents } from "../src/lib/bot/template-shape.ts";

// Changed 22 Dec 2026 (review D32-02): the shop's address is part of the check.
const SHOP = "https://shop.test";
const templateShape = (t) => shapeFor(t, SHOP);

const v = { firstName: "Padma", products: "New arrivals: Kanchi saree", link: "https://shop.test/shop" };
const body = (text) => ({ type: "BODY", text });

test("the expected template: photo and three numbered fill-ins, sent as before", () => {
  const s = templateShape({ name: "new_stock", language: "en", status: "APPROVED", components: [{ type: "HEADER", format: "IMAGE" }, body("Hi {{1}}, {{2}}. See {{3}}")] });
  assert.equal(s.ok, true);
  assert.deepEqual(templateComponents(s, v, "https://shop.test/img.jpg"), [
    { type: "header", parameters: [{ type: "image", image: { link: "https://shop.test/img.jpg" } }] },
    { type: "body", parameters: [{ type: "text", text: "Padma" }, { type: "text", text: "New arrivals: Kanchi saree" }, { type: "text", text: "https://shop.test/shop" }] },
  ]);
});

test("no photo heading and two fill-ins: no photo sent, first name and products only", () => {
  const s = templateShape({ name: "t", language: "en", status: "APPROVED", components: [body("Hello {{1}}, new: {{2}}")] });
  assert.equal(s.ok, true);
  assert.equal(s.summary, "no photo, 2 fill-ins");
  assert.deepEqual(templateComponents(s, v, "x"), [{ type: "body", parameters: [{ type: "text", text: "Padma" }, { type: "text", text: "New arrivals: Kanchi saree" }] }]);
});

test("named fill-ins are sent with their names; a link button gets the part after its address", () => {
  const s = templateShape({ name: "t", language: "en_US", status: "APPROVED", parameterFormat: "NAMED", components: [
    { type: "HEADER", format: "IMAGE" }, body("Hi {{customer_name}}, {{products}} are here"),
    { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Stop" }, { type: "URL", text: "See them", url: "https://shop.test/{{1}}" }] },
  ] });
  assert.equal(s.ok, true);
  const parts = templateComponents(s, v, "img");
  assert.deepEqual(parts[1], { type: "body", parameters: [{ type: "text", text: "Padma", parameter_name: "customer_name" }, { type: "text", text: "New arrivals: Kanchi saree", parameter_name: "products" }] });
  assert.deepEqual(parts[2], { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "shop" }] });
});

test("templates that cannot be filled are refused in plain words before anything is sent", () => {
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", components: [{ type: "HEADER", format: "VIDEO" }, body("{{1}}")] }).problem, /video/);
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", components: [body("{{1}} {{2}} {{3}} {{4}}")] }).problem, /4 fill-ins/);
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", components: [body("Hi {{city}}")] }).problem, /\{\{city\}\}/);
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", components: [{ type: "HEADER", format: "TEXT", text: "Hi {{1}}" }, body("x")] }).problem, /heading has a fill-in/);
  assert.match(templateShape({ name: "t", language: "en", status: "PENDING", components: [body("x")] }).problem, /not approved/);
});

// Added 22 Dec 2026 (review D32-01). On d231674 {{product_name}} got the customer's name (matched by "name"), and four
// named fill-ins were accepted.
test("D32-01: named fill-ins are filled by their exact names only; product_name gets the products; four are refused", () => {
  const s = templateShape({ name: "t", language: "en", status: "APPROVED", parameterFormat: "NAMED", components: [body("Hi {{customer_name}}, {{product_name}} at {{shop_link}}")] });
  assert.equal(s.ok, true);
  assert.deepEqual(templateComponents(s, v, "img")[0].parameters.map((p) => [p.parameter_name, p.text]),
    [["customer_name", "Padma"], ["product_name", "New arrivals: Kanchi saree"], ["shop_link", "https://shop.test/shop"]]);
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", parameterFormat: "NAMED", components: [body("{{customer_name}} {{products}} {{link}} {{name}}")] }).problem, /4 named fill-ins/);
  assert.match(templateShape({ name: "t", language: "en", status: "APPROVED", parameterFormat: "NAMED", components: [body("Hi {{customer_city_name}}")] }).problem, /customer_city_name/);
});

// Added 22 Dec 2026 (review D32-02). On d231674 a link button to an old website passed and customers got a wrong link.
test("D32-02: a link button that does not open the online shop is refused; the shop's own button works", () => {
  const btn = (url) => ({ name: "t", language: "en", status: "APPROVED", components: [body("{{1}}"), { type: "BUTTONS", buttons: [{ type: "URL", url }] }] });
  assert.match(templateShape(btn("https://old-shop.test/{{1}}")).problem, /opens https:\/\/old-shop\.test\/, not your online shop/);
  assert.match(templateShape(btn("https://old-shop.test/sale")).problem, /not your online shop/);
  assert.match(templateShape(btn("https://shop.test.evil.example/{{1}}")).problem, /not your online shop/);
  assert.equal(templateShape(btn("https://shop.test/sale")).ok, true, "a fixed button to the shop itself");
  const s = templateShape(btn("https://shop.test/{{1}}"));
  assert.deepEqual(templateComponents(s, v, "img")[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "shop" }] });
  assert.throws(() => templateComponents(s, { ...v, link: "https://elsewhere.test/shop" }, "img"), /cannot open/);
});
