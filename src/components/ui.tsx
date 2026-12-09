import Link from "next/link";
import type { LeadStatus } from "@prisma/client";
import { STATUS_LABELS, STATUS_STYLES } from "@/lib/constants";

export const btn =
  "az-btn inline-flex items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40";
export const btnPrimary = `${btn} az-btn-primary`;
export const btnSecondary = `${btn} az-btn-secondary border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50`;
export const btnDanger = `${btn} az-btn-danger border border-rose-200 bg-white text-rose-600 hover:bg-rose-50`;
export const btnSuccess = `${btn} bg-emerald-600 text-white shadow-sm hover:bg-emerald-700`;
export const input =
  "az-input w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm shadow-sm";

export function StatusBadge({ status }: { status: LeadStatus }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

export function Card({ title, actions, children, className = "" }: {
  title?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`az-card ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <h2 className="az-heading text-sm font-bold text-navy-900">{title}</h2>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="az-heading text-2xl font-extrabold text-navy-900 sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function Flash({ msg, error }: { msg?: string; error?: string }) {
  if (!msg && !error) return null;
  return (
    <div
      className={`mb-4 border px-4 py-2 text-sm ${
        error ? "rounded-xl border-rose-200 bg-rose-50 text-rose-700" : "rounded-xl border-emerald-200 bg-emerald-50 text-emerald-700"
      }`}
    >
      {error ?? msg}
    </div>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

export function Info({ label, value }: { label: string; value?: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="break-words text-sm text-slate-800">{value}</dd>
    </div>
  );
}

export function ExtLink({ href }: { href?: string | null }) {
  if (!href) return null;
  const url = /^https?:\/\//.test(href) ? href : `https://${href}`;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
      {href}
    </a>
  );
}

export function Stat({ label, value, href, tone = "text-slate-900", hint }: {
  label: string;
  value: number | string;
  href?: string;
  tone?: string;
  hint?: React.ReactNode;
}) {
  const inner = (
    <div className="az-stat h-full p-4 pt-5">
      <div className="az-stat-label">{label}</div>
      <div className={`az-heading mt-1.5 text-2xl font-extrabold ${tone === "text-slate-900" ? "text-navy-900" : tone}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

// Dates render on the server, so show them in the team's time zone rather than the server's.
const TZ = process.env.APP_TIMEZONE || undefined;

export function fmtDate(d?: Date | null) {
  if (!d) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TZ });
}

export function fmtDateTime(d?: Date | null) {
  if (!d) return "";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export function one(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

export function money(v: { toString(): string } | number | null | undefined) {
  if (v === null || v === undefined) return "";
  return Number(v.toString()).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function numFmt(v: number | null | undefined, suffix = "") {
  if (v === null || v === undefined) return "";
  return `${v.toLocaleString("en-US")}${suffix}`;
}

