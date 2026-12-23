import Link from "next/link";
import { listEntities, type Entity } from "@/lib/outreach/entities";

export async function OutreachNav({ current, entity }: { current: "queue" | "drafts" | "replies" | "sending" | "dnc" | "golive"; entity?: Entity }) {
  const e = entity ? `?e=${entity}` : "";
  const tabs = [
    { key: "queue", label: "Emails", href: `/outreach${e}` },
    { key: "drafts", label: "Review drafts", href: "/outreach/drafts" },
    { key: "replies", label: "Replies", href: "/outreach/replies" },
    { key: "sending", label: "Sending settings", href: `/outreach/sending${e}` },
    { key: "dnc", label: "Do not contact", href: "/outreach/do-not-contact" },
    { key: "golive", label: "Go live", href: "/outreach/go-live" },
  ];
  const clients = entity && (current === "queue" || current === "sending") ? await listEntities() : [];
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} className={`rounded-md px-3 py-1.5 text-sm font-medium ${current === t.key ? "bg-indigo-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
          {t.label}
        </Link>
      ))}
      {clients.length > 0 && (
        <span className="ml-auto flex flex-wrap gap-1">
          {clients.map((x) => (
            <Link key={x.id} href={`?e=${x.id}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${x.id === entity ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {x.name}
            </Link>
          ))}
        </span>
      )}
    </div>
  );
}
