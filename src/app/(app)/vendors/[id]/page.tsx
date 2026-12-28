import Link from "next/link";
import { pricesByWindow, stockRatesByWindow, windowsText } from "@/lib/product-metrics";
import { notFound } from "next/navigation";
import {
  addActivity, deleteActivity, deleteDocument, deletePortal, deleteProduct, deletePurchaseItem, deleteVendor,
  savePurchaseItem, setVendorStatus, simulateReply, writeDraft, writeFollowUp,
} from "@/app/actions";
import { can, pageVendorGuard, seesApproval } from "@/lib/access";
import { decrypt } from "@/lib/crypto";
import { db } from "@/lib/db";
import {
  ACTIVITY_LABELS, FOLLOW_UP_AFTER_DAYS, MANUAL_ACTIVITY_TYPES, MANUAL_STATUSES, MARKETPLACE_LABELS, PURCHASE_UNITS,
  STATUS_LABELS, VENDOR_LABELS,
} from "@/lib/constants";
import { currentUser, type Viewer } from "@/lib/session";
import { isFollowUpDue } from "@/lib/workflow";
import { ApproveDialog } from "@/components/approve-dialog";
import { MessageList } from "@/components/messages";
import { ProductForm } from "@/components/product-form";
import { HuntForm, OutreachSetupForm, ResearchForm } from "@/components/vendor-form";
import { OutreachStatusBadge, VendorOutreach } from "@/components/vendor-outreach";
import {
  Card, ExtLink, Field, Flash, PageHeader, StatusBadge, btnDanger, btnPrimary, btnSecondary,
  fmtDateTime, input, money, numFmt, one, type SearchParams,
} from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { FitBadge } from "@/components/fit-badge";
import { scoreFit } from "@/app/vendor-actions";
import { isAiConfigured } from "@/lib/ai/deepseek";

export const dynamic = "force-dynamic";
// "Write AI drafts" keeps working after the page answers; hot brands can take a few minutes.
export const maxDuration = 300;

type Shown = (v: Viewer, vendor: { huntedById: string | null }) => boolean;
const always: Shown = () => true;
const ALL_TABS = [
  { key: "details", label: "Hunt details", shown: always },
  { key: "contact", label: "Contact & links", shown: always },
  { key: "lead", label: "Calls & status", shown: always },
  { key: "approval", label: "Approval", shown: seesApproval as Shown },
  { key: "products", label: "Products", shown: (v) => can.products(v) },
  { key: "purchasing", label: "Purchasing Plan", shown: (v) => can.products(v) },
  { key: "outreach", label: "Outreach", shown: (v) => can.outreach(v) },
  { key: "emails", label: "Emails", shown: (v) => can.outreach(v) },
] as const satisfies readonly { key: string; label: string; shown: Shown }[];
type Tab = (typeof ALL_TABS)[number]["key"];

// Each role opens a vendor on the tab where their step happens.
function defaultTab(v: Viewer, approved: boolean): Tab {
  if (v.role === "HUNTER") return approved ? "products" : "details";
  if (v.role === "RESEARCHER") return "contact";
  if (v.role === "AGENT") return "lead";
  return "details";
}

const th = "px-3 py-2 font-medium";
const td = "px-3 py-2 align-top";

function periodTag(days?: number | null) {
  return days ? <span className="ml-1 text-xs text-slate-400">{days}d</span> : null;
}

function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

export default async function VendorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const viewer = (await currentUser())!;
  const vendor = await db.vendor.findUnique({
    where: { id },
    include: {
      huntedBy: { select: { name: true } },
      researchedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      portals: { orderBy: { createdAt: "asc" } },
      documents: { select: { id: true, name: true, size: true, createdAt: true, uploadedBy: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      category: true,
      client: { include: { mailboxes: true } },
      mailbox: true,
      products: { orderBy: { createdAt: "asc" } },
      activities: { orderBy: { date: "desc" } },
      purchaseItems: { orderBy: { createdAt: "asc" } },
      emailMessages: { include: { mailbox: { select: { address: true } } }, orderBy: { date: "desc" } },
    },
  });
  if (!vendor) notFound();
  pageVendorGuard(viewer, vendor);
  const TABS = ALL_TABS.filter((t) => t.shown(viewer, vendor));
  const tab = (TABS.find((t) => t.key === one(sp.tab))?.key ?? defaultTab(viewer, vendor.status === "APPROVED")) as Tab;
  const outreach = can.outreach(viewer);
  const productsLocked = viewer.role === "HUNTER" && vendor.status !== "APPROVED";

  const drafts = vendor.emailMessages.filter((e) => e.folder === "DRAFT");
  const sent = vendor.emailMessages.filter((e) => e.folder === "SENT");
  const inbox = vendor.emailMessages.filter((e) => e.folder === "INBOX");
  const pendingFollowUps = drafts.filter((d) => d.kind === "FOLLOW_UP").length;
  const followUpDue = isFollowUpDue(vendor, pendingFollowUps);
  const mailbox = vendor.mailbox ?? vendor.client?.mailboxes[0];
  const draftBlocker = !vendor.client
    ? "Link this vendor to a client first."
    : !vendor.emails[0]
      ? "Add the vendor's email address first."
      : !mailbox
        ? `Add a mailbox to ${vendor.client.name} first.`
        : drafts.some((d) => d.kind === "OUTREACH")
          ? "A draft is already waiting below. Send or delete it to write a new one."
          : null;
  const followUpAt = vendor.lastEmailedAt ? new Date(vendor.lastEmailedAt.getTime() + FOLLOW_UP_AFTER_DAYS * 86400000) : null;
  const followUpHint = followUpDue
    ? null
    : vendor.status !== "EMAILED"
      ? "Available once the vendor is Emailed and hasn't replied."
      : pendingFollowUps
        ? "A follow-up draft is already waiting."
        : followUpAt
          ? `Available from ${fmtDateTime(followUpAt)} if there's no reply.`
          : null;
  const approved = vendor.status === "APPROVED";
  const counts: Partial<Record<Tab, number>> = {
    products: vendor.products.length,
    lead: vendor.activities.length + sent.length + inbox.length,
    purchasing: vendor.purchaseItems.length,
    emails: drafts.length,
    approval: vendor.portals.length + vendor.documents.length,
  };
  const here = (t: Tab) => `/vendors/${vendor.id}?tab=${t}`;

  // Lead history: logged activities plus every email sent to or received from the vendor.
  const history = [
    ...vendor.activities.map((a) => ({
      key: a.id, date: a.date, type: ACTIVITY_LABELS[a.type], summary: a.summary, details: a.details, by: a.by, activityId: a.id,
    })),
    ...[...sent, ...inbox].map((m) => ({
      key: m.id,
      date: m.date,
      type: m.folder === "SENT" ? (m.kind === "FOLLOW_UP" ? "Email sent (follow-up)" : "Email sent") : "Email received",
      summary: m.subject,
      details: m.folder === "SENT" ? `To ${m.toAddress}` : `From ${m.fromAddress}`,
      by: m.folder === "SENT" ? m.mailbox.address : null,
      activityId: null as string | null,
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());

  const planTotal = vendor.purchaseItems.reduce((n, i) => n + Number(i.costPrice) * i.quantity, 0);
  const editProduct = vendor.products.find((p) => p.id === one(sp.edit));
  const editItem = vendor.purchaseItems.find((p) => p.id === one(sp.edit));

  return (
    <div>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-3">{vendor.name} <StatusBadge status={vendor.status} /> <OutreachStatusBadge status={vendor.outreachStatus} /></span>}
        subtitle={
          <>
            <Link href={`/vendors?type=${vendor.type}`} className="hover:underline">{VENDOR_LABELS[vendor.type]}</Link>
            {" · "}{vendor.category?.name ?? "No category"}
            {vendor.marketplaces.length > 0 && <> · {vendor.marketplaces.map((m) => MARKETPLACE_LABELS[m]).join(", ")}</>}
            {" · "}hunted by {vendor.huntedBy?.name ?? "nobody yet"} · for{" "}
            {vendor.client ? (
              <Link href={`/clients/${vendor.client.id}`} className="text-indigo-600 hover:underline">
                {vendor.client.name} ({MARKETPLACE_LABELS[vendor.client.marketplace]})
              </Link>
            ) : (
              "no client yet"
            )}
          </>
        }
      />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />

      {isAiConfigured() && (
        <Card className="mb-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                AI fit <FitBadge score={vendor.fitScore} />
                {vendor.fitScoredAt && <span className="text-xs font-normal text-slate-400">checked {fmtDateTime(vendor.fitScoredAt)}</span>}
              </div>
              {vendor.fitReason ? (
                <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{vendor.fitReason}</p>
              ) : (
                <p className="mt-1 text-sm text-slate-500">Not checked yet. The AI rates how good this vendor is to buy from, using what the CRM holds. It is a suggestion; you decide.</p>
              )}
            </div>
            <form action={scoreFit}>
              <Hidden name="vendorId" value={vendor.id} />
              <Hidden name="returnTo" value={here(tab)} />
              <SubmitButton className={btnSecondary} pendingText="Checking…">{vendor.fitScoredAt ? "Check again" : "Check fit with AI"}</SubmitButton>
            </form>
          </div>
        </Card>
      )}

      {outreach && <Card className="mb-6">
        <div className="flex flex-wrap items-start gap-2">
          <form action={writeDraft}>
            <Hidden name="vendorId" value={vendor.id} />
            <Hidden name="returnTo" value={here("emails")} />
            <SubmitButton className={btnPrimary} disabled={!!draftBlocker} pendingText="Writing draft…">Write draft</SubmitButton>
          </form>
          <form action={writeFollowUp}>
            <Hidden name="vendorId" value={vendor.id} />
            <Hidden name="returnTo" value={here("emails")} />
            <SubmitButton className={btnPrimary} disabled={!followUpDue} pendingText="Writing…">Write follow-up draft</SubmitButton>
          </form>
          {!approved && <ApproveDialog vendorId={vendor.id} vendorName={vendor.name} />}
          <form action={setVendorStatus}>
            <Hidden name="id" value={vendor.id} />
            <Hidden name="status" value="REJECTED" />
            <Hidden name="returnTo" value={here(tab)} />
            <button className={btnDanger} disabled={vendor.status === "REJECTED"}>Mark Rejected</button>
          </form>
          {mailbox?.provider === "DEMO" && sent.length > 0 && (
            <form action={simulateReply}>
              <Hidden name="vendorId" value={vendor.id} />
              <Hidden name="returnTo" value={here("lead")} />
              <SubmitButton className={btnSecondary} title="Demo mailboxes only" pendingText="Working…">Simulate vendor reply</SubmitButton>
            </form>
          )}
        </div>
        <div className="mt-3 space-y-1 text-xs text-slate-500">
          {draftBlocker && <p>Write draft: {draftBlocker}</p>}
          {followUpHint && <p>Follow-up: {followUpHint}</p>}
          {mailbox && !draftBlocker && <p>Drafts go to {vendor.emails[0]} from {mailbox.address}.</p>}
        </div>
      </Card>}

      <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={here(t.key)}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${
              t.key === tab ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
            {counts[t.key] ? <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{counts[t.key]}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "products" && productsLocked && (
        <Card>
          <p className="text-sm text-slate-600">
            Products open once outreach approves this vendor. It&apos;s currently <strong>{STATUS_LABELS[vendor.status]}</strong>.
          </p>
        </Card>
      )}

      {tab === "products" && !productsLocked && (
        <div className="space-y-6">
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
            <table className="w-full min-w-[1500px] text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className={th}>ASIN</th><th className={th}>Sub-niche</th><th className={th}>BSR</th><th className={th}>Price (30/60/90 days)</th>
                  <th className={th}>Monthly sales</th><th className={th}>FBA fees</th><th className={th}>Pack of</th>
                  <th className={th}>AMZ stock rate (30/60/90 days)</th><th className={th}>DSR</th>
                  <th className={th}>A+</th><th className={th}>Reviews</th><th className={th}>Rating</th><th className={th}>Marketplace profile</th>
                  <th className={th}>Forecast purchase</th><th className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vendor.products.map((p) => (
                  <tr key={p.id} className={p.id === editProduct?.id ? "bg-indigo-50/50" : "hover:bg-slate-50"}>
                    <td className={`${td} font-mono text-xs`}>
                      <Link href={`/products/${p.id}`} className="text-indigo-600 hover:underline">{p.asin}</Link>
                    </td>
                    <td className={td}>{p.subNiche}</td>
                    <td className={td}>{numFmt(p.bsr)}{p.bsr !== null && periodTag(p.bsrDays)}</td>
                    <td className={`${td} whitespace-nowrap`}>{windowsText(pricesByWindow(p), money)}</td>
                    <td className={td}>{numFmt(p.monthlySales)}</td>
                    <td className={td}>{money(p.fbaFees)}</td>
                    <td className={td}>{numFmt(p.packOf)}</td>
                    <td className={`${td} whitespace-nowrap`}>{windowsText(stockRatesByWindow(p), (x) => numFmt(x, "%"))}</td>
                    <td className={td}>{numFmt(p.dominantSellerPct, "%")}</td>
                    <td className={td}>{p.aPlus === null ? "" : p.aPlus ? "Yes" : "No"}</td>
                    <td className={td}>{numFmt(p.reviews)}</td>
                    <td className={td}>{p.rating !== null ? `${p.rating} ★` : ""}</td>
                    <td className={`${td} max-w-[180px] truncate`}><ExtLink href={p.marketplaceProfile} /></td>
                    <td className={td}>{numFmt(p.forecastPurchase)}</td>
                    <td className={td}>
                      <div className="flex justify-end gap-1">
                        <Link href={`${here("products")}&edit=${p.id}#product-form`} className={btnSecondary}>Edit</Link>
                        <form action={deleteProduct}><Hidden name="id" value={p.id} /><button className={btnDanger}>Delete</button></form>
                      </div>
                    </td>
                  </tr>
                ))}
                {vendor.products.length === 0 && (
                  <tr><td colSpan={15} className="px-3 py-6 text-center text-slate-500">No products yet. Add the first one below.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Card
            title={editProduct ? `Edit ${editProduct.asin}` : "Add product"}
            actions={editProduct && <Link href={here("products")} className={btnSecondary}>Cancel</Link>}
          >
            <div id="product-form">
              <ProductForm key={editProduct?.id ?? "new"} vendorId={vendor.id} product={editProduct} />
            </div>
          </Card>
        </div>
      )}

      {tab === "contact" && (
        <div className="grid gap-6 md:grid-cols-2">
          {can.research(viewer) && (
            <Card title="Contacts and links" className="md:col-span-2">
              <ResearchForm vendor={vendor} />
            </Card>
          )}
          {([
            ["Emails", vendor.emails, (v: string) => <a href={`mailto:${v}`} className="text-indigo-600 hover:underline">{v}</a>],
            ["Contact numbers", vendor.phones, (v: string) => <a href={`tel:${v.replace(/[^\d+]/g, "")}`} className="text-indigo-600 hover:underline">{v}</a>],
            ["Website links", vendor.websites, (v: string) => <ExtLink href={v} />],
            ["Social media links", [vendor.linkedin, vendor.facebook, vendor.instagram, vendor.tiktok, ...vendor.socials].filter((x): x is string => !!x), (v: string) => <ExtLink href={v} />],
            ["Marketplace profiles", [vendor.amazonProfile, vendor.tiktokShopProfile, vendor.walmartProfile, vendor.ebayProfile, ...vendor.marketplaceProfiles].filter((x): x is string => !!x), (v: string) => <ExtLink href={v} />],
          ] as const).map(([title, values, render]) => (
            <Card key={title} title={title}>
              {values.length ? (
                <ul className="space-y-1 text-sm">{values.map((v, i) => <li key={i} className="break-all">{render(v)}{title === "Emails" && i === 0 && values.length > 1 && <span className="ml-2 text-xs text-slate-400">outreach</span>}</li>)}</ul>
              ) : (
                <p className="text-sm text-slate-500">None yet.</p>
              )}
            </Card>
          ))}
          <Card title="Other details" className="md:col-span-2">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-slate-500">Contact person</dt><dd>{vendor.contactName ?? "Not set"}</dd></div>
              <div><dt className="text-xs text-slate-500">Physical address</dt><dd>{vendor.address ?? "Not set"}</dd></div>
              <div><dt className="text-xs text-slate-500">Added</dt><dd>{fmtDateTime(vendor.createdAt)}</dd></div>
              <div><dt className="text-xs text-slate-500">Researched by</dt><dd>{vendor.researchedBy?.name ?? "Not yet"}{vendor.researchedAt && <span className="text-slate-400"> · {fmtDateTime(vendor.researchedAt)}</span>}</dd></div>
            </dl>
            {vendor.description && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-600">{vendor.description}</p>}
          </Card>
        </div>
      )}

      {tab === "lead" && (
        <div className="space-y-6">
          {outreach && <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Call discussion" className="lg:col-span-2">
              <form action={addActivity} className="space-y-3">
                <Hidden name="vendorId" value={vendor.id} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Type">
                    <select name="type" className={input} defaultValue="CALL">
                      {MANUAL_ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{ACTIVITY_LABELS[t]}</option>)}
                    </select>
                  </Field>
                  <Field label="Date (blank = now)"><input name="date" type="date" className={input} /></Field>
                  <Field label="By"><input name="by" placeholder={viewer.name} className={input} /></Field>
                </div>
                <Field label="Summary *"><input name="summary" required placeholder="e.g. Call with Tom about wholesale terms" className={input} /></Field>
                <Field label="What was discussed"><textarea name="details" rows={5} placeholder="Pricing, MOQ, payment terms, next steps…" className={input} /></Field>
                <button className={btnPrimary}>Save call notes</button>
              </form>
            </Card>
            <div className="space-y-6">
            <Card title="Lead status">
              <div className="mb-3"><StatusBadge status={vendor.status} /></div>
              <form action={setVendorStatus} className="space-y-2">
                <Hidden name="id" value={vendor.id} />
                <Hidden name="returnTo" value={here("lead")} />
                <select name="status" defaultValue={vendor.status === "APPROVED" ? undefined : vendor.status} className={input}>
                  {MANUAL_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                </select>
                <input name="reason" placeholder="Reason (optional)" className={input} />
                <button className={btnSecondary}>Change status</button>
              </form>
              {!approved && <p className="mt-2 text-xs text-slate-500">To approve, use Approve at the top: it asks for the portal links, login and documents.</p>}
              <dl className="mt-4 space-y-1 text-xs text-slate-500">
                {vendor.firstEmailedAt && <div>First emailed {fmtDateTime(vendor.firstEmailedAt)}</div>}
                {vendor.lastEmailedAt && <div>Last emailed {fmtDateTime(vendor.lastEmailedAt)}</div>}
                {vendor.repliedAt && <div>Replied {fmtDateTime(vendor.repliedAt)}</div>}
              </dl>
            </Card>
            <Card title="Client and mailbox">
              <OutreachSetupForm vendor={vendor} clients={await clientsWithMailboxes()} returnTo={here("lead")} />
            </Card>
            </div>
          </div>}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr><th className={th}>Date</th><th className={th}>Activity</th><th className={th}>Summary</th><th className={th}>Details</th><th className={th}>By</th><th className={th} /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.key}>
                    <td className={`${td} whitespace-nowrap text-slate-500`}>{fmtDateTime(h.date)}</td>
                    <td className={`${td} whitespace-nowrap font-medium`}>{h.type}</td>
                    <td className={td}>{h.summary}</td>
                    <td className={`${td} whitespace-pre-wrap text-slate-600`}>{h.details}</td>
                    <td className={`${td} text-slate-500`}>{h.by}</td>
                    <td className={td}>
                      {!outreach ? null : h.activityId ? (
                        h.type !== ACTIVITY_LABELS.STATUS && <form action={deleteActivity}><Hidden name="id" value={h.activityId} /><button className="text-xs text-rose-600 hover:underline">Delete</button></form>
                      ) : (
                        <Link href={here("emails")} className="text-xs text-indigo-600 hover:underline">Open</Link>
                      )}
                    </td>
                  </tr>
                ))}
                {history.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No activity yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "purchasing" && (
        !approved ? (
          <Card>
            <p className="text-sm text-slate-600">
              The purchasing plan opens once this vendor is <strong>Approved</strong>. It&apos;s currently {STATUS_LABELS[vendor.status]}.
            </p>
            {vendor.purchaseItems.length > 0 && (
              <p className="mt-2 text-sm text-slate-500">{vendor.purchaseItems.length} saved line(s) will show again when it&apos;s approved.</p>
            )}
          </Card>
        ) : (
          <div className="space-y-6">
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className={th}>ASIN</th><th className={th}>Product</th><th className={`${th} text-right`}>MOQ</th>
                    <th className={`${th} text-right`}>Cost price</th><th className={`${th} text-right`}>Quantity</th>
                    <th className={th}>Unit</th><th className={`${th} text-right`}>Total</th><th className={th} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vendor.purchaseItems.map((i) => (
                    <tr key={i.id} className={i.id === editItem?.id ? "bg-indigo-50/50" : "hover:bg-slate-50"}>
                      <td className={`${td} font-mono text-xs`}>{i.asin}</td>
                      <td className={td}>{i.productName}</td>
                      <td className={`${td} text-right`}>{numFmt(i.moq)}</td>
                      <td className={`${td} text-right`}>{money(i.costPrice)}</td>
                      <td className={`${td} text-right`}>
                        {numFmt(i.quantity)}
                        {i.moq !== null && i.quantity < i.moq && (
                          <div className="text-xs text-rose-600">below MOQ</div>
                        )}
                      </td>
                      <td className={td}>{i.unit}</td>
                      <td className={`${td} text-right font-medium`}>{money(Number(i.costPrice) * i.quantity)}</td>
                      <td className={td}>
                        <div className="flex justify-end gap-1">
                          <Link href={`${here("purchasing")}&edit=${i.id}#plan-form`} className={btnSecondary}>Edit</Link>
                          <form action={deletePurchaseItem}><Hidden name="id" value={i.id} /><button className={btnDanger}>Delete</button></form>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {vendor.purchaseItems.length === 0 && (
                    <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">No products in the plan yet.</td></tr>
                  )}
                </tbody>
                {vendor.purchaseItems.length > 0 && (
                  <tfoot className="border-t border-slate-200 bg-slate-50 text-sm font-semibold">
                    <tr>
                      <td className={td} colSpan={6}>Plan total ({vendor.purchaseItems.length} line{vendor.purchaseItems.length === 1 ? "" : "s"})</td>
                      <td className={`${td} text-right`}>{money(planTotal)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <Card
              title={editItem ? `Edit ${editItem.asin}` : "Add product to plan"}
              actions={editItem && <Link href={here("purchasing")} className={btnSecondary}>Cancel</Link>}
            >
              <form id="plan-form" key={editItem?.id ?? "new"} action={savePurchaseItem} className="space-y-3">
                <Hidden name="vendorId" value={vendor.id} />
                {editItem && <Hidden name="id" value={editItem.id} />}
                <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <Field label="ASIN *">
                    <input name="asin" required list="vendor-asins" defaultValue={editItem?.asin} className={input} />
                    <datalist id="vendor-asins">
                      {vendor.products.map((p) => <option key={p.id} value={p.asin}>{p.subNiche ?? ""}</option>)}
                    </datalist>
                  </Field>
                  <Field label="Product name"><input name="productName" defaultValue={editItem?.productName ?? ""} className={input} /></Field>
                  <Field label="MOQ"><input name="moq" inputMode="numeric" defaultValue={editItem?.moq ?? ""} className={input} /></Field>
                  <Field label="Cost price ($) *"><input name="costPrice" required inputMode="decimal" defaultValue={editItem ? Number(editItem.costPrice) : ""} className={input} /></Field>
                  <Field label="Quantity *"><input name="quantity" required inputMode="numeric" defaultValue={editItem?.quantity ?? ""} className={input} /></Field>
                  <Field label="Measuring unit">
                    <select name="unit" defaultValue={editItem?.unit ?? "Units"} className={input}>
                      {PURCHASE_UNITS.map((u) => <option key={u}>{u}</option>)}
                    </select>
                  </Field>
                </div>
                <p className="text-xs text-slate-500">Total is cost price × quantity. ASINs from this vendor&apos;s Products tab are suggested as you type.</p>
                <button className={btnPrimary}>{editItem ? "Save line" : "Add to plan"}</button>
              </form>
            </Card>
          </div>
        )
      )}

      {tab === "emails" && (
        <div className="space-y-6">
          <Card title={`Drafts pending (${drafts.length})`}>
            <MessageList messages={drafts} returnTo={here("emails")} showMailbox empty="No pending drafts for this vendor." />
          </Card>
          <Card title={`Sent (${sent.length})`}>
            <MessageList messages={sent} returnTo={here("emails")} showMailbox empty="Nothing sent yet." />
          </Card>
          <Card title={`Replies (${inbox.length})`}>
            <MessageList messages={inbox} returnTo={here("emails")} showMailbox empty="No replies yet." />
          </Card>
        </div>
      )}

      {tab === "approval" && (
        <div className="space-y-6">
          {!approved && (
            <Card>
              <p className="text-sm text-slate-600">
                Not approved yet. When outreach approves this vendor, the portal links, logins and documents appear here
                {viewer.role === "HUNTER" ? " for you to start on the products." : "."}
              </p>
              {outreach && <div className="mt-3"><ApproveDialog vendorId={vendor.id} vendorName={vendor.name} /></div>}
            </Card>
          )}
          {(approved || vendor.portals.length > 0 || vendor.documents.length > 0) && (
            <>
              {approved && (
                <p className="text-sm text-slate-600">
                  Approved{vendor.approvedBy ? ` by ${vendor.approvedBy.name}` : ""}{vendor.approvedAt ? ` on ${fmtDateTime(vendor.approvedAt)}` : ""}.
                </p>
              )}
              <Card title="Portals and logins" actions={outreach && <ApproveDialog vendorId={vendor.id} vendorName={vendor.name} mode="add" />}>
                {vendor.portals.length ? (
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-slate-500">
                      <tr><th className="pb-2">Portal</th><th className="pb-2">Username</th><th className="pb-2">Password</th><th /></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {vendor.portals.map((p) => (
                        <tr key={p.id}>
                          <td className="max-w-[320px] break-all py-2 pr-3"><ExtLink href={p.url} /></td>
                          <td className="py-2 pr-3 font-mono text-xs">{p.username ?? <span className="text-slate-400">-</span>}</td>
                          <td className="py-2 pr-3">
                            {p.passwordEnc ? (
                              <details>
                                <summary className="cursor-pointer text-xs text-indigo-600">Show password</summary>
                                <span className="font-mono text-xs">{reveal(p.passwordEnc)}</span>
                              </details>
                            ) : <span className="text-slate-400">-</span>}
                          </td>
                          <td className="py-2 text-right">
                            {outreach && <form action={deletePortal}><Hidden name="id" value={p.id} /><button className="text-xs text-rose-600 hover:underline">Remove</button></form>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="text-sm text-slate-500">No portals saved.</p>}
              </Card>
              <Card title="Documents">
                {vendor.documents.length ? (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {vendor.documents.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-center gap-3 py-2">
                        <a href={`/api/documents/${d.id}`} className="font-medium text-indigo-600 hover:underline">{d.name}</a>
                        <span className="text-xs text-slate-400">{fileSize(d.size)} · {fmtDateTime(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy.name}` : ""}</span>
                        {outreach && (
                          <form action={deleteDocument} className="ml-auto"><Hidden name="id" value={d.id} /><button className="text-xs text-rose-600 hover:underline">Delete</button></form>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-slate-500">No documents uploaded.</p>}
              </Card>
            </>
          )}
        </div>
      )}

      {tab === "details" && <EditDetails vendorId={vendor.id} viewer={viewer} />}
      {tab === "outreach" && <VendorOutreach vendorId={vendor.id} />}
    </div>
  );
}

function reveal(enc: string) {
  try {
    return decrypt(enc);
  } catch {
    return "(can't be read: APP_SECRET changed)";
  }
}

function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

function clientsWithMailboxes() {
  return db.client.findMany({ include: { mailboxes: true }, orderBy: { name: "asc" } });
}

async function EditDetails({ vendorId, viewer }: { vendorId: string; viewer: Viewer }) {
  const [vendor, categories, hunters] = await Promise.all([
    db.vendor.findUniqueOrThrow({ where: { id: vendorId } }),
    db.category.findMany({ orderBy: { name: "asc" } }),
    can.assignHunter(viewer)
      ? db.user.findMany({ where: { isActive: true, role: { in: ["HUNTER", "ADMIN", "MANAGER"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } })
      : Promise.resolve(undefined),
  ]);
  const editable = can.hunt(viewer);
  return (
    <Card>
      <HuntForm vendor={vendor} categories={categories} hunters={hunters} readOnly={!editable} />
      {!editable && <p className="mt-3 text-xs text-slate-500">The hunter fills these in. Your part is on the {viewer.role === "RESEARCHER" ? "Contact & links" : "Calls & status"} tab.</p>}
      {can.deleteVendor(viewer) && (
        <form action={deleteVendor} className="mt-6 border-t border-slate-100 pt-4">
          <Hidden name="id" value={vendor.id} />
          <button className={btnDanger}>Delete vendor</button>
          <span className="ml-2 text-xs text-slate-500">Also deletes its products, lead history, purchasing plan, portals and documents.</span>
        </form>
      )}
    </Card>
  );
}
