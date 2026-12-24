import type { Product } from "@prisma/client";

export const WINDOWS = [30, 60, 90] as const;
export type Window = (typeof WINDOWS)[number];

type Money = Product["price30"];

// Price for each 30/60/90-day window. Products saved before the fixed windows
// had one price with its own window: it shows under that window if it is 30 or 90.
export function pricesByWindow(p: Product): Record<Window, Money> {
  const legacy = (d: number) => (p.price !== null && p.priceDays === d ? p.price : null);
  return { 30: p.price30 ?? legacy(30), 60: p.price60, 90: p.price90 ?? legacy(90) };
}

// Amazon stock rate for each window, with the same fallback (old entries used 90 or 180 days).
export function stockRatesByWindow(p: Product): Record<Window, number | null> {
  const legacy = (d: number) => (p.amazonStockRate !== null && p.amazonStockRateDays === d ? p.amazonStockRate : null);
  return { 30: p.stockRate30, 60: p.stockRate60, 90: p.stockRate90 ?? legacy(90) };
}

// "10 x 4 x 2 in", or "" when no size is saved.
export function sizeText(p: Pick<Product, "lengthIn" | "widthIn" | "heightIn">) {
  const parts = [p.lengthIn, p.widthIn, p.heightIn];
  if (parts.every((x) => x === null)) return "";
  return `${parts.map((x) => (x === null ? "?" : x)).join(" x ")} in`;
}

// "$12.00 / – / $14.50" for the 30/60/90-day values, or "" when all are empty.
export function windowsText<T>(values: Record<Window, T | null>, fmt: (v: T) => string) {
  const list = WINDOWS.map((d) => values[d]);
  if (list.every((x) => x === null)) return "";
  return list.map((x) => (x === null ? "–" : fmt(x))).join(" / ");
}
