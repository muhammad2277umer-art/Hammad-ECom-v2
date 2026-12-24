import type { Product, Vendor } from "@prisma/client";
import { pricesByWindow, stockRatesByWindow, WINDOWS } from "@/lib/product-metrics";
import { ProductFormFields } from "./product-form-fields";

const show = (x: { toString(): string } | number | boolean | null | undefined) => (x === null || x === undefined ? "" : String(x));

// Product research form. Pass `vendors` to let the user pick (or move the
// product to) a vendor; otherwise the product belongs to `vendorId`.
// Values are turned into plain text here so the form can run in the browser
// and keep what was typed when a save fails.
export function ProductForm({ vendorId, product, vendors, returnTo }: {
  vendorId?: string;
  product?: Product | null;
  vendors?: Pick<Vendor, "id" | "name" | "type">[];
  returnTo?: string;
}) {
  const initial: Record<string, string> = { vendorId: vendorId ?? "" };
  if (product) {
    const keys = [
      "asin", "subNiche", "bsr", "bsrDays", "lengthIn", "widthIn", "heightIn", "monthlySales", "fbaFees", "sellerId",
      "packOf", "dominantSellerPct", "reviews", "rating", "marketplaceProfile", "forecastPurchase",
    ] as const;
    for (const k of keys) initial[k] = show(product[k]);
    const prices = pricesByWindow(product);
    const rates = stockRatesByWindow(product);
    for (const d of WINDOWS) {
      initial[`price${d}`] = show(prices[d]);
      initial[`stockRate${d}`] = show(rates[d]);
    }
    initial.aPlus = product.aPlus === true ? "yes" : product.aPlus === false ? "no" : "";
  }
  return (
    <ProductFormFields
      initial={initial}
      productId={product?.id}
      vendors={vendors?.map((v) => ({ id: v.id, name: v.name, type: v.type }))}
      returnTo={returnTo}
    />
  );
}
