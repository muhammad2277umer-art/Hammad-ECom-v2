"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { addApprovalDetails, approveVendor } from "@/app/actions";
import { Field, btnPrimary, btnSecondary, btnSuccess, input } from "./ui";

// Portal link, username and password rows; "Add another portal" adds a row.
function PortalRows({ required }: { required: boolean }) {
  const [rows, setRows] = useState([0]);
  return (
    <div className="space-y-3">
      {rows.map((key, i) => (
        <div key={key} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
          <Field label={`Portal link${required ? " *" : ""}`}>
            <input name="portalUrl" type="url" required={required} placeholder="https://portal.vendor.com" className={input} />
          </Field>
          <Field label={`Username${required && i === 0 ? " *" : ""}`}>
            <input name="portalUsername" required={required && i === 0} autoComplete="off" className={input} />
          </Field>
          <Field label={`Password${required && i === 0 ? " *" : ""}`}>
            <input name="portalPassword" type="password" required={required && i === 0} autoComplete="new-password" className={input} />
          </Field>
          <div className="flex items-end">
            {rows.length > 1 && (
              <button type="button" onClick={() => setRows(rows.filter((r) => r !== key))} className="pb-2 text-xs text-rose-600 hover:underline">
                Remove
              </button>
            )}
          </div>
        </div>
      ))}
      <button type="button" onClick={() => setRows([...rows, Math.max(...rows) + 1])} className="text-sm font-medium text-indigo-600 hover:underline">
        + Add another portal
      </button>
    </div>
  );
}

function SubmitButton({ approve }: { approve: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button className={approve ? btnSuccess : btnPrimary} disabled={pending}>
      {pending ? "Saving…" : approve ? "Save and approve" : "Save"}
    </button>
  );
}

// The pop-up shown when outreach marks a vendor Approved. The vendor only
// becomes Approved once the portal links, login and documents are saved.
export function ApproveDialog({ vendorId, vendorName, mode = "approve" }: { vendorId: string; vendorName: string; mode?: "approve" | "add" }) {
  const ref = useRef<HTMLDialogElement>(null);
  const approve = mode === "approve";
  return (
    <>
      <button type="button" className={approve ? btnSuccess : btnSecondary} onClick={() => ref.current?.showModal()}>
        {approve ? "Approve" : "Add portal or documents"}
      </button>
      <dialog ref={ref} className="m-auto w-full max-w-3xl rounded-2xl p-0 shadow-2xl backdrop:bg-slate-900/50">
        <form action={approve ? approveVendor : addApprovalDetails} className="space-y-5 p-6">
          <input type="hidden" name="id" value={vendorId} />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{approve ? `Approve ${vendorName}` : `Add to ${vendorName}`}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {approve
                ? "Fill in the vendor's portal and upload their documents. The vendor becomes Approved when you save, and the hunter gets these details to work on products."
                : "Add another portal login or more documents."}
            </p>
          </div>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Portal link(s) and login</h3>
            <PortalRows required={approve} />
          </section>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Documents{approve ? " *" : ""}</h3>
            <input name="documents" type="file" multiple required={approve} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium" />
            <p className="mt-1 text-xs text-slate-500">Price lists, agreements, certificates and the like. Up to 4 MB per upload; add more files afterwards from the Approval tab.</p>
          </section>
          {approve && (
            <Field label="Note (optional)"><input name="note" placeholder="e.g. Approved after call with Sarah, net 30 terms" className={input} /></Field>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" className={btnSecondary} onClick={() => ref.current?.close()}>Cancel</button>
            <SubmitButton approve={approve} />
          </div>
        </form>
      </dialog>
    </>
  );
}
