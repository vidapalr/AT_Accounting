/**
 * What a division sells, and what that changes on its forms (pure). Chosen when the division is created.
 * Clothing is how the app has always worked; the other trades switch their own parts on as they are built
 * (tracker 3.15 to 3.19). A part that is not built yet is simply off.
 */
// Change (1 Jan 2027, owner 1 Jan 18:59 and 19:45), Ravi Shanker Vidapalapati: CHITS and CONSTRUCTION divisions. They sell
// no stock; their staff see only their own screens (DIVISION_FEATURES in access.ts).
export type TradeType = "CLOTHING" | "FOOTWEAR" | "ELECTRONICS" | "COSMETICS_GROCERY" | "MEDICINE" | "GENERAL" | "CHITS" | "CONSTRUCTION";

export type TradeParts = {
  /** Words on product and purchase forms. */
  sizeWord: string; sizeHint: string; colourWord: string | null; colourHint: string;
  /** Parts switched on for this trade. */
  sizeColourGrid: boolean;
  imeiWarranty: boolean;
  batchExpiry: boolean;
  medicine: boolean;
};

export const TRADE_LABELS: Record<TradeType, string> = {
  CLOTHING: "Clothing and textiles",
  FOOTWEAR: "Footwear",
  ELECTRONICS: "Electronics and mobiles",
  COSMETICS_GROCERY: "Cosmetics and grocery",
  MEDICINE: "Medicine (pharmacy)",
  GENERAL: "General store / other",
  CHITS: "Chit funds",
  CONSTRUCTION: "Construction and labour contracts",
};

export const TRADE_HINTS: Record<TradeType, string> = {
  CLOTHING: "Sizes and colours, lots, barcodes. How the app works today.",
  FOOTWEAR: "Sizes and colours, with a size-colour grid for buying and for counting stock.",
  ELECTRONICS: "Models, IMEI or serial number on the bill, warranty (coming).",
  COSMETICS_GROCERY: "Batch, expiry date and MRP on the items that need it (coming).",
  MEDICINE: "Batch, expiry, MRP, strips and tablets, prescription drugs (coming). Retail and wholesale.",
  GENERAL: "Simple items: name, variant and price.",
  CHITS: "Chit groups, members' payments and the monthly lift. Staff see only Chits.",
  CONSTRUCTION: "Contracts and sites, workers and attendance, wages, bills to clients. Staff see only Construction.",
};

const PARTS: Record<TradeType, TradeParts> = {
  CLOTHING: { sizeWord: "Size", sizeHint: "M / L / XL / FREE", colourWord: "Colour", colourHint: "Blue", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
  FOOTWEAR: { sizeWord: "Size", sizeHint: "6 / 7 / 8 (UK)", colourWord: "Colour", colourHint: "Black", sizeColourGrid: true, imeiWarranty: false, batchExpiry: false, medicine: false },
  ELECTRONICS: { sizeWord: "Model / storage", sizeHint: "128 GB / 8 GB RAM", colourWord: "Colour", colourHint: "Black", sizeColourGrid: false, imeiWarranty: true, batchExpiry: false, medicine: false },
  COSMETICS_GROCERY: { sizeWord: "Pack size", sizeHint: "100 ml / 500 g / 1 kg", colourWord: "Shade / flavour", colourHint: "Rose", sizeColourGrid: false, imeiWarranty: false, batchExpiry: true, medicine: false },
  MEDICINE: { sizeWord: "Pack", sizeHint: "Strip of 10 / 60 ml bottle", colourWord: null, colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: true, medicine: true },
  GENERAL: { sizeWord: "Variant", sizeHint: "Small / Large / 1 kg", colourWord: "Colour (optional)", colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
  CHITS: { sizeWord: "Variant", sizeHint: "", colourWord: null, colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
  CONSTRUCTION: { sizeWord: "Variant", sizeHint: "Bag / ton / piece", colourWord: null, colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
};

export const TRADE_TYPES = Object.keys(TRADE_LABELS) as TradeType[];

export function asTrade(v: unknown): TradeType {
  return TRADE_TYPES.includes(String(v) as TradeType) ? (String(v) as TradeType) : "CLOTHING";
}

export function tradeParts(trade: unknown): TradeParts {
  return PARTS[asTrade(trade)];
}

export type StarterGroup = { code: string; name: string; parent: string | null; order: number };

/** Starter product groups for a new division, by what it sells (owner, 5 Dec 2026: a pharmacy must not get sarees). */
export const STARTER_GROUPS: Record<TradeType, StarterGroup[]> = {
  CLOTHING: [
    { code: "COTTON-SETS", name: "Cotton Sets", parent: null, order: 10 },
    { code: "COTTON-2PC", name: "2-Piece Sets", parent: "COTTON-SETS", order: 11 },
    { code: "COTTON-3PC", name: "3-Piece Sets", parent: "COTTON-SETS", order: 12 },
    { code: "TOPS", name: "Tops", parent: null, order: 20 },
    { code: "LEGGINGS", name: "Leggings", parent: null, order: 30 },
    { code: "NIGHTIES", name: "Nighties", parent: null, order: 40 },
    { code: "SAREES", name: "Sarees", parent: null, order: 50 },
    { code: "SAREE-COTTON", name: "Cotton Sarees", parent: "SAREES", order: 51 },
    { code: "SAREE-BANARAS", name: "Banaras", parent: "SAREES", order: 52 },
    { code: "SAREE-MANGALAGIRI", name: "Mangalagiri Pattu", parent: "SAREES", order: 53 },
    { code: "SAREE-UPPADA", name: "Uppada", parent: "SAREES", order: 54 },
    { code: "SAREE-KALAMKARI", name: "Kalamkari", parent: "SAREES", order: 55 },
  ],
  FOOTWEAR: [
    { code: "MEN", name: "Men", parent: null, order: 10 }, { code: "WOMEN", name: "Women", parent: null, order: 20 },
    { code: "KIDS", name: "Kids", parent: null, order: 30 }, { code: "SPORTS", name: "Sports shoes", parent: null, order: 40 },
    { code: "SANDALS", name: "Sandals and slippers", parent: null, order: 50 },
  ],
  ELECTRONICS: [
    { code: "MOBILES", name: "Mobiles", parent: null, order: 10 }, { code: "ACCESSORIES", name: "Accessories", parent: null, order: 20 },
    { code: "APPLIANCES", name: "Appliances", parent: null, order: 30 }, { code: "AUDIO", name: "Audio", parent: null, order: 40 },
  ],
  COSMETICS_GROCERY: [
    { code: "SKIN", name: "Skin care", parent: null, order: 10 }, { code: "HAIR", name: "Hair care", parent: null, order: 20 },
    { code: "MAKEUP", name: "Make-up", parent: null, order: 30 }, { code: "GROCERY", name: "Grocery", parent: null, order: 40 },
    { code: "HOUSEHOLD", name: "Household", parent: null, order: 50 },
  ],
  MEDICINE: [
    { code: "TABLETS", name: "Tablets and capsules", parent: null, order: 10 }, { code: "SYRUPS", name: "Syrups and liquids", parent: null, order: 20 },
    { code: "INJECTIONS", name: "Injections", parent: null, order: 30 }, { code: "OINTMENTS", name: "Creams and ointments", parent: null, order: 40 },
    { code: "SURGICAL", name: "Surgical and first aid", parent: null, order: 50 }, { code: "OTC", name: "Over the counter and wellness", parent: null, order: 60 },
  ],
  GENERAL: [
    { code: "GENERAL", name: "General items", parent: null, order: 10 }, { code: "OTHER", name: "Other", parent: null, order: 20 },
  ],
  CHITS: [],
  CONSTRUCTION: [
    { code: "MATERIALS", name: "Building materials", parent: null, order: 10 }, { code: "TOOLS", name: "Tools and equipment", parent: null, order: 20 },
  ],
};
