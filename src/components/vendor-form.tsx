import type { Category, Client, Mailbox, Vendor, VendorType } from "@prisma/client";
import { createVendor, saveHuntDetails, saveOutreachSetup, saveResearch } from "@/app/actions";
import { HUNT_MARKETPLACES, MARKETPLACE_LABELS, VENDOR_LABELS, VENDOR_TYPES } from "@/lib/constants";
import { Field, btnPrimary, input } from "./ui";

type Person = { id: string; name: string };

// Step 1, the hunter: name, type, marketplaces and referral.
export function HuntForm({ vendor, categories, hunters, defaultType, readOnly }: {
  vendor?: Vendor | null;
  categories: Category[];
  // Given to admins and managers, who can say who hunted the vendor.
  hunters?: Person[];
  defaultType?: VendorType;
  readOnly?: boolean;
}) {
  return (
    <form action={vendor ? saveHuntDetails : createVendor} className="space-y-4">
      <fieldset disabled={readOnly} className="space-y-4">
        {vendor && <input type="hidden" name="id" value={vendor.id} />}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Vendor name *"><input name="name" required defaultValue={vendor?.name ?? ""} className={input} /></Field>
          <Field label="Type">
            <select name="type" defaultValue={vendor?.type ?? defaultType ?? "BRAND"} className={input}>
              {VENDOR_TYPES.map((v) => <option key={v} value={v}>{VENDOR_LABELS[v]}</option>)}
            </select>
          </Field>
          <Field label="Referral">
            <input name="referral" defaultValue={vendor?.referral ?? ""} placeholder="Who or where it came from" className={input} />
          </Field>
          <Field label="Category">
            <select name="categoryId" defaultValue={vendor?.categoryId ?? ""} className={input}>
              <option value="">None</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {!readOnly && <Field label="Or create a new category"><input name="newCategory" placeholder="e.g. Pet supplies" className={input} /></Field>}
          {hunters && (
            <Field label="Hunted by">
              <select name="huntedById" defaultValue={vendor ? vendor.huntedById ?? "" : ""} className={input}>
                <option value="">{vendor ? "Nobody" : "Me"}</option>
                {hunters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600">Marketplaces</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {HUNT_MARKETPLACES.map((m) => (
              <label key={m} className="flex items-center gap-1.5 text-sm text-slate-700">
                <input type="checkbox" name="marketplaces" value={m} defaultChecked={vendor?.marketplaces.includes(m)} />
                {MARKETPLACE_LABELS[m]}
              </label>
            ))}
          </div>
        </div>
        {!readOnly && <button className={btnPrimary}>{vendor ? "Save hunt details" : "Add vendor"}</button>}
      </fieldset>
    </form>
  );
}

// Step 2, the researcher: contacts, links and marketplace profiles.
export function ResearchForm({ vendor }: { vendor: Vendor }) {
  const list = (k: "emails" | "phones" | "websites" | "socials" | "marketplaceProfiles") => vendor[k].join("\n");
  return (
    <form action={saveResearch} className="space-y-4">
      <input type="hidden" name="id" value={vendor.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Contact person"><input name="contactName" defaultValue={vendor.contactName ?? ""} className={input} /></Field>
        <Field label="Physical address"><input name="address" defaultValue={vendor.address ?? ""} className={input} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Emails (one per line, first gets outreach)">
          <textarea name="emails" rows={3} defaultValue={list("emails")} placeholder="sales@vendor.com" className={input} />
        </Field>
        <Field label="Contact numbers (one per line)">
          <textarea name="phones" rows={3} defaultValue={list("phones")} placeholder="+1 555 123 4567" className={input} />
        </Field>
        <Field label="Website links (one per line)">
          <textarea name="websites" rows={3} defaultValue={list("websites")} placeholder="vendor.com" className={input} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="LinkedIn"><input name="linkedin" defaultValue={vendor.linkedin ?? ""} placeholder="linkedin.com/company/vendor" className={input} /></Field>
        <Field label="Facebook"><input name="facebook" defaultValue={vendor.facebook ?? ""} placeholder="facebook.com/vendor" className={input} /></Field>
        <Field label="Instagram"><input name="instagram" defaultValue={vendor.instagram ?? ""} placeholder="instagram.com/vendor" className={input} /></Field>
        <Field label="TikTok"><input name="tiktok" defaultValue={vendor.tiktok ?? ""} placeholder="tiktok.com/@vendor" className={input} /></Field>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-semibold text-slate-700">Marketplace profiles</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Amazon"><input name="amazonProfile" defaultValue={vendor.amazonProfile ?? ""} placeholder="amazon.com/stores/vendor" className={input} /></Field>
          <Field label="TikTok Shop"><input name="tiktokShopProfile" defaultValue={vendor.tiktokShopProfile ?? ""} placeholder="tiktok.com/@vendor/shop" className={input} /></Field>
          <Field label="Walmart"><input name="walmartProfile" defaultValue={vendor.walmartProfile ?? ""} placeholder="walmart.com/seller/..." className={input} /></Field>
          <Field label="eBay"><input name="ebayProfile" defaultValue={vendor.ebayProfile ?? ""} placeholder="ebay.com/str/vendor" className={input} /></Field>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Other social links (one per line)">
          <textarea name="socials" rows={3} defaultValue={list("socials")} placeholder="youtube.com/@vendor" className={input} />
        </Field>
        <Field label="Other marketplace profiles (one per line)">
          <textarea name="marketplaceProfiles" rows={3} defaultValue={list("marketplaceProfiles")} placeholder="etsy.com/shop/vendor" className={input} />
        </Field>
      </div>
      <Field label="Notes">
        <textarea name="description" rows={3} defaultValue={vendor.description ?? ""} className={input} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnPrimary}>Save contacts and links</button>
        {vendor.status === "UNTOUCHED" && (
          <span className="text-xs text-slate-500">Saving any contact or link moves the vendor from UnTouched to In-Progress.</span>
        )}
      </div>
    </form>
  );
}

// Step 3, outreach: the client the vendor is hunted for and the mailbox to write from.
export function OutreachSetupForm({ vendor, clients, returnTo }: {
  vendor: Vendor;
  clients: (Client & { mailboxes: Mailbox[] })[];
  returnTo: string;
}) {
  return (
    <form action={saveOutreachSetup} className="space-y-3">
      <input type="hidden" name="id" value={vendor.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <Field label="Client (hunted for)">
        <select name="clientId" defaultValue={vendor.clientId ?? ""} className={input}>
          <option value="">Not linked yet</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}{c.storeName ? ` (${c.storeName})` : ""}</option>)}
        </select>
      </Field>
      <Field label="Send from mailbox">
        <select name="mailboxId" defaultValue={vendor.mailboxId ?? ""} className={input}>
          <option value="">Client&apos;s first mailbox</option>
          {clients.filter((c) => c.mailboxes.length).map((c) => (
            <optgroup key={c.id} label={c.name}>
              {c.mailboxes.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}
            </optgroup>
          ))}
        </select>
      </Field>
      <button className={btnPrimary}>Save</button>
    </form>
  );
}
