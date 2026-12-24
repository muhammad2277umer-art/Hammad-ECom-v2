import type { Product, Vendor } from "@prisma/client";
import { saveProduct } from "@/app/actions";
import { BSR_DAYS, VENDOR_LABELS } from "@/lib/constants";
import { WINDOWS, pricesByWindow, stockRatesByWindow } from "@/lib/product-metrics";
import { Field, btnPrimary, input } from "./ui";

function Days({ name, options, value }: { name: string; options: number[]; value?: number | null }) {
  return (
    <select name={name} defaultValue={value ?? options[0]} className={`${input.replace("w-full", "")} w-28 shrink-0 px-2`} aria-label={`${name} period`}>
      {options.map((d) => <option key={d} value={d}>{d} days</option>)}
    </select>
  );
}

const COLS = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" } as const;

// One line of the form: its boxes side by side, with an optional heading.
function Row({ title, cols, children }: { title?: string; cols: keyof typeof COLS; children: React.ReactNode }) {
  return (
    <div>
      {title && <div className="mb-1.5 text-xs font-semibold text-slate-700">{title}</div>}
      <div className={`grid gap-3 ${COLS[cols]}`}>{children}</div>
    </div>
  );
}

const show = (x: { toString(): string } | number | null | undefined) => (x === null || x === undefined ? "" : String(x));

// Product research fields, laid out line by line: size, then ASIN/sub-niche/
// rating/reviews, then price and AMZ stock rate for 30/60/90 days, then DSR
// and seller ID, monthly sales and FBA fees, pack of and A+ content.
// Pass `vendors` to let the user pick (or move the product to) a vendor;
// otherwise the product belongs to `vendorId`.
export function ProductForm({ vendorId, product, vendors, returnTo }: {
  vendorId?: string;
  product?: Product | null;
  vendors?: Pick<Vendor, "id" | "name" | "type">[];
  returnTo?: string;
}) {
  const v = (k: keyof Product) => {
    const x = product?.[k];
    return show(x as never);
  };
  const prices = product ? pricesByWindow(product) : null;
  const rates = product ? stockRatesByWindow(product) : null;
  return (
    <form action={saveProduct} className="space-y-4">
      {!vendors && <input type="hidden" name="vendorId" value={vendorId} />}
      {product && <input type="hidden" name="id" value={product.id} />}
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      {vendors && (
          <Field label="Vendor *">
            <select name="vendorId" required defaultValue={vendorId ?? ""} className={input}>
              <option value="" disabled>Choose a vendor</option>
              {(["BRAND", "WHOLESALER", "RETAILER"] as const).map((t) => (
                <optgroup key={t} label={`${VENDOR_LABELS[t]}s`}>
                  {vendors.filter((x) => x.type === t).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
      )}

      <Row title="Size (inches)" cols={3}>
        <Field label="Length (L)"><input name="lengthIn" inputMode="decimal" defaultValue={v("lengthIn")} className={input} /></Field>
        <Field label="Width (W)"><input name="widthIn" inputMode="decimal" defaultValue={v("widthIn")} className={input} /></Field>
        <Field label="Height (H)"><input name="heightIn" inputMode="decimal" defaultValue={v("heightIn")} className={input} /></Field>
      </Row>

      <Row cols={4}>
        <Field label="ASIN *"><input name="asin" required defaultValue={v("asin")} placeholder="B0XXXXXXXX" className={input} /></Field>
        <Field label="Sub-niche"><input name="subNiche" defaultValue={v("subNiche")} className={input} /></Field>
        <Field label="Rating (0 to 5)"><input name="rating" inputMode="decimal" defaultValue={v("rating")} className={input} /></Field>
        <Field label="Reviews"><input name="reviews" inputMode="numeric" defaultValue={v("reviews")} className={input} /></Field>
      </Row>

      <Row title="Price ($)" cols={3}>
        {WINDOWS.map((d) => (
          <Field key={d} label={`${d} days`}><input name={`price${d}`} inputMode="decimal" defaultValue={show(prices?.[d])} className={input} /></Field>
        ))}
      </Row>

      <Row title="AMZ stock rate (%)" cols={3}>
        {WINDOWS.map((d) => (
          <Field key={d} label={`${d} days`}><input name={`stockRate${d}`} inputMode="decimal" defaultValue={show(rates?.[d])} className={input} /></Field>
        ))}
      </Row>

      <Row cols={2}>
        <Field label="DSR (%)"><input name="dominantSellerPct" inputMode="decimal" defaultValue={v("dominantSellerPct")} className={input} /></Field>
        <Field label="Seller ID"><input name="sellerId" defaultValue={v("sellerId")} placeholder="A1B2C3D4E5F6G7" className={input} /></Field>
      </Row>

      <Row cols={2}>
        <Field label="Monthly sales (units)"><input name="monthlySales" inputMode="numeric" defaultValue={v("monthlySales")} className={input} /></Field>
        <Field label="FBA fees ($)"><input name="fbaFees" inputMode="decimal" defaultValue={v("fbaFees")} className={input} /></Field>
      </Row>

      <Row cols={2}>
        <Field label="Pack of"><input name="packOf" inputMode="numeric" defaultValue={v("packOf")} placeholder="1" className={input} /></Field>
        <Field label="A+ content">
          <select name="aPlus" defaultValue={product?.aPlus === true ? "yes" : product?.aPlus === false ? "no" : ""} className={input}>
            <option value="">Choose</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </Field>
      </Row>

      <Row title="More" cols={3}>
        <Field label="BSR">
          <div className="flex gap-1"><input name="bsr" inputMode="numeric" defaultValue={v("bsr")} className={`${input} min-w-0`} /><Days name="bsrDays" options={BSR_DAYS} value={product?.bsrDays} /></div>
        </Field>
        <Field label="Marketplace profile (link)"><input name="marketplaceProfile" defaultValue={v("marketplaceProfile")} placeholder="amazon.com/dp/..." className={input} /></Field>
        <Field label="Forecast purchase (units)"><input name="forecastPurchase" inputMode="numeric" defaultValue={v("forecastPurchase")} className={input} /></Field>
      </Row>
      <button className={btnPrimary}>{product ? "Save product" : "Add product"}</button>
    </form>
  );
}
