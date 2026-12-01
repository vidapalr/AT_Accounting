/**
 * What a division sells, and what that changes on its forms (pure). Chosen when the division is created.
 * Clothing is how the app has always worked; the other trades switch their own parts on as they are built
 * (tracker 3.15 to 3.19). A part that is not built yet is simply off.
 */
export type TradeType = "CLOTHING" | "FOOTWEAR" | "ELECTRONICS" | "COSMETICS_GROCERY" | "MEDICINE" | "GENERAL";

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
};

export const TRADE_HINTS: Record<TradeType, string> = {
  CLOTHING: "Sizes and colours, lots, barcodes. How the app works today.",
  FOOTWEAR: "Sizes and colours, with a size-colour grid for buying and for counting stock.",
  ELECTRONICS: "Models, IMEI or serial number on the bill, warranty (coming).",
  COSMETICS_GROCERY: "Batch, expiry date and MRP on the items that need it (coming).",
  MEDICINE: "Batch, expiry, MRP, strips and tablets, prescription drugs (coming). Retail and wholesale.",
  GENERAL: "Simple items: name, variant and price.",
};

const PARTS: Record<TradeType, TradeParts> = {
  CLOTHING: { sizeWord: "Size", sizeHint: "M / L / XL / FREE", colourWord: "Colour", colourHint: "Blue", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
  FOOTWEAR: { sizeWord: "Size", sizeHint: "6 / 7 / 8 (UK)", colourWord: "Colour", colourHint: "Black", sizeColourGrid: true, imeiWarranty: false, batchExpiry: false, medicine: false },
  ELECTRONICS: { sizeWord: "Model / storage", sizeHint: "128 GB / 8 GB RAM", colourWord: "Colour", colourHint: "Black", sizeColourGrid: false, imeiWarranty: true, batchExpiry: false, medicine: false },
  COSMETICS_GROCERY: { sizeWord: "Pack size", sizeHint: "100 ml / 500 g / 1 kg", colourWord: "Shade / flavour", colourHint: "Rose", sizeColourGrid: false, imeiWarranty: false, batchExpiry: true, medicine: false },
  MEDICINE: { sizeWord: "Pack", sizeHint: "Strip of 10 / 60 ml bottle", colourWord: null, colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: true, medicine: true },
  GENERAL: { sizeWord: "Variant", sizeHint: "Small / Large / 1 kg", colourWord: "Colour (optional)", colourHint: "", sizeColourGrid: false, imeiWarranty: false, batchExpiry: false, medicine: false },
};

export const TRADE_TYPES = Object.keys(TRADE_LABELS) as TradeType[];

export function asTrade(v: unknown): TradeType {
  return TRADE_TYPES.includes(String(v) as TradeType) ? (String(v) as TradeType) : "CLOTHING";
}

export function tradeParts(trade: unknown): TradeParts {
  return PARTS[asTrade(trade)];
}
