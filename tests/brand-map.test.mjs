import { test } from "node:test";
import assert from "node:assert/strict";
import { isMapsLink, mapsTarget, billLinks, brandFrom } from "../src/lib/brand-core.ts";

test("which links open Google Maps", () => {
  assert.equal(isMapsLink("https://maps.app.goo.gl/AbC123"), true);
  assert.equal(isMapsLink("https://www.google.com/maps/place/Shop/@17.4,78.4,17z"), true);
  assert.equal(isMapsLink("https://maps.google.co.in/?q=Shop"), true);
  assert.equal(isMapsLink("https://goo.gl/maps/xyz"), true);
  assert.equal(isMapsLink("https://share.google/abc"), false);
  assert.equal(isMapsLink("https://g.co/kgs/abc"), false);
  assert.equal(isMapsLink("https://www.google.com/search?q=shop"), false);
  assert.equal(isMapsLink("http://maps.app.goo.gl/x"), false);
});

test("where Find the shop opens", () => {
  const b = { shopName: "Asha Textiles", place: "Kukatpally, Hyderabad" };
  assert.equal(mapsTarget({ ...b, mapLink: "https://maps.app.goo.gl/AbC" }), "https://maps.app.goo.gl/AbC");
  assert.equal(mapsTarget({ ...b, mapLink: "https://share.google/abc" }),
    "https://www.google.com/maps/search/?api=1&query=Asha%20Textiles%2C%20Kukatpally%2C%20Hyderabad");
  assert.equal(mapsTarget({ ...b, mapLink: "" }), "");
});

test("the bill's map code uses the short address when there is one", () => {
  const brand = { ...brandFrom({ legal_name: "Group" }, {}), mapLink: "https://maps.app.goo.gl/AbC", shopName: "Shop", place: "Town" };
  assert.deepEqual(billLinks(brand, "https://shop.example.in/shop/map")[0], { label: "Find the shop", url: "https://shop.example.in/shop/map" });
  assert.deepEqual(billLinks(brand)[0], { label: "Find the shop", url: "https://maps.app.goo.gl/AbC" });
  assert.equal(billLinks({ ...brand, mapLink: "" }).length, 0);
});
