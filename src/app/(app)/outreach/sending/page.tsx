import { saveSendingSettings } from "@/app/outreach-actions";
import { requirePageRole } from "@/lib/session";
import { OutreachNav } from "@/components/outreach-tabs";
import { Card, Field, Flash, PageHeader, btnPrimary, input, one, type SearchParams } from "@/components/ui";
import { redirect } from "next/navigation";
import { pickEntity } from "@/lib/outreach/entities";
import { MAX_FOLLOW_UPS, isPaused, loadProfile, loadSending } from "@/lib/outreach/settings";
import { SubmitButton } from "@/components/submit-button";

export const dynamic = "force-dynamic";

export default async function SendingPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePageRole("ADMIN");
  const sp = await searchParams;
  const picked = await pickEntity(one(sp.e));
  if (!picked) redirect("/clients?error=" + encodeURIComponent("Add a client first; each client sends its own outreach."));
  const entity = picked.id;
  const [s, p] = await Promise.all([loadSending(entity), loadProfile(entity)]);
  const area = `${input} min-h-24`;
  return (
    <div className="max-w-3xl">
      <PageHeader title="Sending settings" subtitle={picked.name} />
      <Flash msg={one(sp.msg)} error={one(sp.error)} />
      <OutreachNav current="sending" entity={entity} />
      {isPaused(s) && <p className="mb-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-rose-200">Paused: {s.pausedReason} Tick “Sending on” and save to start again.</p>}
      <form action={saveSendingSettings} className="space-y-6">
        <input type="hidden" name="entity" value={entity} />
        <input type="hidden" name="returnTo" value={`/outreach/sending?e=${entity}`} />
        <Card title="Sending">
          <label className="mb-4 flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Sending on
          </label>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Warm-up: emails per day in week 1, 2, 3…"><input name="warmUp" defaultValue={s.warmUp.join(", ")} className={input} /></Field>
            <Field label="Daily limit (follow-ups included)"><input name="dailyLimit" type="number" min={1} defaultValue={s.dailyLimit} className={input} /></Field>
            <Field label="Office hours start (recipient's time)"><input name="windowStartHour" type="number" min={0} max={23} defaultValue={s.windowStartHour} className={input} /></Field>
            <Field label="Office hours end"><input name="windowEndHour" type="number" min={1} max={24} defaultValue={s.windowEndHour} className={input} /></Field>
            <Field label="Gap between emails, minimum (minutes)"><input name="minGapMinutes" type="number" min={0} defaultValue={s.minGapMinutes} className={input} /></Field>
            <Field label="Gap between emails, maximum (minutes)"><input name="maxGapMinutes" type="number" min={0} defaultValue={s.maxGapMinutes} className={input} /></Field>
            <Field label="Pause when bounces exceed (%)"><input name="maxBounceRatePercent" type="number" min={1} defaultValue={s.maxBounceRatePercent} className={input} /></Field>
            <Field label="…counted once this many emails went out in 7 days"><input name="bounceCheckAfter" type="number" min={1} defaultValue={s.bounceCheckAfter} className={input} /></Field>
          </div>
          {s.startedOn && <p className="mt-3 text-xs text-slate-500">Warm-up started {s.startedOn}.</p>}
        </Card>
        <Card title="Sender and footer (required before sending)">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="From name"><input name="fromName" defaultValue={s.fromName} className={input} /></Field>
            <Field label="From email (the Gmail address)"><input name="fromEmail" type="email" defaultValue={s.fromEmail} className={input} /></Field>
            <Field label="Postal address" className="md:col-span-2"><textarea name="postalAddress" defaultValue={s.postalAddress} className={area} /></Field>
            <Field label="Phone"><input name="phone" defaultValue={s.phone} className={input} /></Field>
            <Field label="Team alert email (replies, pauses; the first one set is used for all clients)"><input name="alertEmail" type="email" defaultValue={s.alertEmail} className={input} /></Field>
          </div>
        </Card>
        <Card title="Follow-ups">
          <p className="mb-3 text-xs text-slate-500">{"{brand}"} becomes the brand&apos;s name and {"{sender}"} the signature. Leave one empty to stop there.</p>
          <Field label="Days between emails"><input name="followUpGapDays" type="number" min={1} defaultValue={s.followUpGapDays} className={`${input} max-w-32`} /></Field>
          {Array.from({ length: MAX_FOLLOW_UPS }, (_, i) => (
            <Field key={i} label={`Follow-up ${i + 1}`} className="mt-3">
              <textarea name={`follow_up_${i + 1}`} defaultValue={s.followUps[i] ?? ""} className={area} />
            </Field>
          ))}
        </Card>
        <Card title="Outreach profile (used by the AI drafts)">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Company name"><input name="companyName" defaultValue={p.companyName} className={input} /></Field>
            <Field label="Sender name"><input name="senderName" defaultValue={p.senderName} className={input} /></Field>
            <Field label="Sender title"><input name="senderTitle" defaultValue={p.senderTitle} className={input} /></Field>
            <Field label="Call to action"><input name="callToAction" defaultValue={p.callToAction} className={input} /></Field>
            <Field label="What you offer" className="md:col-span-2"><textarea name="offer" defaultValue={p.offer} className={area} /></Field>
            <Field label="Proof points" className="md:col-span-2"><textarea name="proofPoints" defaultValue={p.proofPoints} className={area} /></Field>
            <Field label="Example email (tone and length only)" className="md:col-span-2"><textarea name="exampleEmail" defaultValue={p.exampleEmail} className={area} /></Field>
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" name="autoWriteDrafts" defaultChecked={p.autoWriteDrafts} /> Write drafts automatically for new brands (costs AI credits)
          </label>
        </Card>
        <SubmitButton className={btnPrimary} pendingText="Saving…">Save settings</SubmitButton>
      </form>
    </div>
  );
}
