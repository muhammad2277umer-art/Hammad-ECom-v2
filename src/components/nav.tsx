"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links: { href: string; label: string; roles?: string[] }[] = [
  { href: "/", label: "Dashboard" },
  { href: "/vendors", label: "Vendors" },
  { href: "/products", label: "Products" },
  { href: "/outreach", label: "Outreach" },
  { href: "/data-health", label: "Data health", roles: ["ADMIN", "MANAGER"] },
  { href: "/clients", label: "Clients" },
  { href: "/categories", label: "Categories" },
  { href: "/users", label: "Team", roles: ["ADMIN"] },
];

export function Nav({ role }: { role: string }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col">
      {links.filter((l) => !l.roles || l.roles.includes(role)).map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={`whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium ${
              active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
