import Link from "next/link";
import {
  addVendorContact, deleteVendorContact, findContacts, requestDrafts, saveVendorOutreach, trustGuessedEmail, vendorDoNotContact,
} from "@/app/outreach-actions";
import { Card, Field, btnDanger, btnPrimary, btnSecondary, fmtDateTime, input } from "@/components/ui";
import { REPLY_INTENT_LABELS } from "@/lib/ai/reply-classifier";
import { db } from "@/lib/db";
import { SEARCHING_NOTE } from "@/lib/enrichment/enricher";
import { formatPhone } from "@/lib/enrichment/contacts";
import { bestEmail } from "@/lib/outreach/contacts";
import { COUNTRIES } from "@/lib/outreach/countries";
import { entityForVendor } from "@/lib/outreach/entities";
import { OUTREACH_STATUS_LABELS, OUTREACH_STATUS_STYLES } from "@/lib/outreach/status";
import { suppressedSet } from "@/lib/outreach/vendor";
import { SubmitButton } from "@/components/submit-button";

const BUSINESS_TYPES = ["brand", "supplier", "manufacturer", "wholesaler", "vendor", "distributor", "reseller"];
const CONFIDENCE_STYLE = { HIGH: "text-emerald-700", MEDIUM: "text-indigo-700", LOW: "text-rose-600", UNVERIFIED: "text-slate-500" } as const;

export function OutreachStatusBadge({ status }: { status: keyof typeof OUTREACH_STATUS_LABELS }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${OUTREACH_STATUS_STYLES[status]}`}>{OUTREACH_STATUS_LABELS[status]}</span>;
}

// The Outreach tab of a vendor: who emails it, its contacts, AI drafts and the emails and replies so far.
export async function VendorOutreach({ vendorId }: { vendorId: string }) {
  const v = await db.vendor.findUniqueOrThrow({
    where: { id: vendorId },
    include: {
      contacts: { orderBy: [{ type: "asc" }, { createdAt: "asc" }] },
      outreachMessages: { orderBy: [{ step: "asc" }, { createdAt: "asc" }] },
      outreachReplies: { orderBy: { receivedAt: "desc" } },
      drafts: { where: { status: "PENDING" }, select: { id: true } },
      client: { select: { name: true } },
    },
  });
  const entity = entityForVendor(v);
  const all = [...v.emails, ...v.contacts.map((c) => c.value)];
  const suppressed = await suppressedSet(all);
  const recipient = bestEmail(v, v.contacts, suppressed);
  const here = `/vendors/${v.id}?tab=outreach`;
  const searching = v.enrichmentStatus === "QUEUED" || v.enrichmentNote === SEARCHING_NOTE;

  return (
    <div className="space-y-6">
      <Card
        title="Outreach"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OutreachStatusBadge status={v.outreachStatus} />
            <form action={findContacts}>
              <input type="hidden" name="vendorId" value={v.id} />
              <input type="hidden" name="returnTo" value={here} />
              <SubmitButton className={btnSecondary} disabled={searching} pendingText="Starting…">{searching ? "Searching…" : "Find website & contacts"}</SubmitButton>
            </form>
            {v.drafts.length > 0 && <Link href="/outreach/drafts" className={btnSecondary}>Review {v.drafts.length} drafts</Link>}
            <form action={requestDrafts}>
              <input type="hidden" name="vendorId" value={v.id} />
              <input type="hidden" name="returnTo" value={here} />
              <SubmitButton className={btnPrimary} disabled={!entity} pendingText="Starting…">Write AI drafts</SubmitButton>
            </form>
            {v.outreachStatus !== "DO_NOT_CONTACT" && (
              <form action={vendorDoNotContact}>
                <input type="hidden" name="id" value={v.id} />
                <input type="hidden" name="returnTo" value={here} />
                <button className={btnDanger}>Do not contact</button>
              </form>
            )}
          </div>
        }
      >
        <p className="mb-4 text-sm text-slate-600">
          {entity ? <>Emailed by <b>{v.client?.name}</b></> : "Assign this brand to a client to decide who emails it"}
          {" · "}Next email goes to <b className={recipient ? "" : "text-rose-600"}>{recipient ?? "no sendable address"}</b>
          {v.enrichmentStatus === "QUEUED" && <span className="block text-slate-500">Waiting for the website and contact search (runs within a few minutes).</span>}
          {v.enrichmentNote && <span className="block text-amber-700">{v.enrichmentNote}</span>}
          {v.enrichedAt && <span className="block text-xs text-slate-400">Last searched {fmtDateTime(v.enrichedAt)}</span>}
        </p>
        <form action={saveVendorOutreach} className="grid gap-4 md:grid-cols-4">
          <input type="hidden" name="id" value={v.id} />
          <input type="hidden" name="returnTo" value={here} />
          <Field label="Tier">
            <select name="tier" defaultValue={v.tier ?? ""} className={input}>
              <option value="">Not chosen</option>
              <option value="HOT">Hot (long, polished emails)</option>
              <option value="MID">Mid (short emails)</option>
              <option value="LOW">Low (short emails)</option>
            </select>
          </Field>
          <Field label="Country">
            <select name="country" defaultValue={v.country ?? ""} className={input}>
              <option value="">Unknown</option>
              {Object.entries(COUNTRIES).map(([code, c]) => <option key={code} value={code}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Business type">
            <select name="businessType" defaultValue={v.businessType ?? ""} className={input}>
              <option value="">Not chosen</option>
              {BUSINESS_TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
            </select>
          </Field>
          <Field label="Outreach status">
            <select name="outreachStatus" defaultValue={v.outreachStatus} className={input}>
              {Object.entries(OUTREACH_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Personal note (the AI opens the email with it)" className="md:col-span-2">
            <textarea name="personalNote" defaultValue={v.personalNote ?? ""} rows={3} className={input} />
          </Field>
          <Field label="About the brand (from its website)" className="md:col-span-2">
            <textarea name="aboutText" defaultValue={v.aboutText ?? ""} rows={3} className={input} />
          </Field>
          <div className="md:col-span-4"><button className={btnPrimary}>Save</button></div>
        </form>
      </Card>

      <Card title="Contacts">
        <ul className="mb-4 divide-y divide-slate-100 text-sm">
          {v.contacts.length === 0 && <li className="py-2 text-slate-500">No contacts with a source yet. Emails typed on the Contact tab still count.</li>}
          {v.contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="w-12 text-xs text-slate-400">{c.type === "EMAIL" ? "Email" : "Phone"}</span>
              <span className={`font-medium ${suppressed.has(c.value) ? "line-through text-slate-400" : ""}`}>{c.type === "PHONE" ? formatPhone(c.value) : c.value}</span>
              {c.confidence && <span className={`text-xs ${CONFIDENCE_STYLE[c.confidence]}`}>{c.confidence.toLowerCase()}</span>}
              <span className="text-xs text-slate-400">{c.source.toLowerCase()}</span>
              {c.sourceUrl && <a href={c.sourceUrl} target="_blank" rel="noreferrer" className="text-xs text-indigo-600 hover:underline">found here</a>}
              {suppressed.has(c.value) && <span className="text-xs text-rose-600">do not contact</span>}
              {c.type === "EMAIL" && c.source === "GUESSED" && (
                <form action={trustGuessedEmail}>
                  <input type="hidden" name="id" value={c.id} />
                  <button className="text-xs text-indigo-600 hover:underline">Use this email</button>
                </form>
              )}
              <form action={deleteVendorContact} className="ml-auto">
                <input type="hidden" name="id" value={c.id} />
                <button className="text-xs text-rose-600 hover:underline">Remove</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={addVendorContact} className="grid gap-2 md:grid-cols-[8rem_1fr_9rem_auto]">
          <input type="hidden" name="vendorId" value={v.id} />
          <input type="hidden" name="returnTo" value={here} />
          <select name="type" className={input}><option value="EMAIL">Email</option><option value="PHONE">Phone</option></select>
          <input name="value" placeholder="sales@brand.com" className={input} required />
          <select name="confidence" className={input} defaultValue="HIGH">
            <option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option><option value="UNVERIFIED">Unverified</option>
          </select>
          <button className={btnSecondary}>Add contact</button>
        </form>
      </Card>

      <Card title="Outreach emails">
        {v.outreachMessages.length === 0 && <p className="text-sm text-slate-500">No outreach emails yet.</p>}
        <ul className="divide-y divide-slate-100 text-sm">
          {v.outreachMessages.map((m) => (
            <li key={m.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{m.subject}</span>
                <span className="text-xs text-slate-500">{m.step === 0 ? "First email" : `Follow-up ${m.step}`} · {m.status.toLowerCase()}{m.isTest ? " (test)" : ""}</span>
                <span className="ml-auto text-xs text-slate-400">
                  {m.sentAt ? `Sent ${fmtDateTime(m.sentAt)}` : m.scheduledFor ? `Not before ${fmtDateTime(m.scheduledFor)}` : ""}
                  {m.openedAt && " · opened"}{m.repliedAt && " · replied"}{m.bouncedAt && " · bounced"}
                </span>
              </div>
              <div className="text-xs text-slate-500">To {m.toEmail}{m.failureReason && ` · ${m.failureReason}`}</div>
              {m.body && <details><summary className="cursor-pointer text-xs text-slate-400">Show email</summary><pre className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{m.body}</pre></details>}
            </li>
          ))}
        </ul>
      </Card>

      {v.outreachReplies.length > 0 && (
        <Card title="Replies">
          <ul className="divide-y divide-slate-100 text-sm">
            {v.outreachReplies.map((r) => (
              <li key={r.id} className="py-2">
                <div className="flex flex-wrap gap-2">
                  <span className="font-medium">{r.fromEmail}</span>
                  <span className="text-xs text-slate-500">{r.kind.toLowerCase().replace("_", " ")}{r.intent ? ` · ${REPLY_INTENT_LABELS[r.intent]}` : ""}</span>
                  <span className="ml-auto text-xs text-slate-400">{fmtDateTime(r.receivedAt)}</span>
                </div>
                {r.summary && <p className="text-slate-700">{r.summary}</p>}
                <details><summary className="cursor-pointer text-xs text-slate-400">{r.subject ?? "(no subject)"}</summary><pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{r.body}</pre></details>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
