"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Outline icons on a 24px grid, drawn with the stroke so they take the text colour.
const ICONS = {
  home: "M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5",
  store: "M3 9l1.5-5h15L21 9M3 9h18M4 9v11h16V9M9.5 20v-6h5v6",
  cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9",
  mail: "M3.5 6h17v12h-17zM3.5 6.5l8.5 6.5 8.5-6.5",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-5",
  briefcase: "M3.5 7.5h17v12h-17zM9 7.5V5h6v2.5M3.5 12.5h17",
  tag: "M3.5 3.5h7.5l9.5 9.5-7.5 7.5-9.5-9.5V3.5zM7.75 7.75h.01",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z",
  users: "M15.5 19.5v-1a4 4 0 00-4-4h-5a4 4 0 00-4 4v1M9 11a3 3 0 100-6 3 3 0 000 6zM21.5 19.5v-1a4 4 0 00-3-3.87M15.5 5.13a3 3 0 010 5.75",
} as const;

export function Icon({ name, className = "size-5" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d={ICONS[name]} />
    </svg>
  );
}

type Item = { href: string; label: string; icon: keyof typeof ICONS; roles?: string[] };

const groups: { label: string; items: Item[] }[] = [
  {
    label: "CRM",
    items: [
      { href: "/", label: "Dashboard", icon: "home" },
      { href: "/vendors", label: "Vendors", icon: "store" },
      { href: "/hunt", label: "AI hunt", icon: "spark", roles: ["ADMIN", "MANAGER", "HUNTER"] },
      { href: "/products", label: "Products", icon: "cube", roles: ["ADMIN", "MANAGER", "HUNTER"] },
      { href: "/clients", label: "Clients", icon: "briefcase", roles: ["ADMIN", "MANAGER", "RESEARCHER", "AGENT"] },
      { href: "/categories", label: "Categories", icon: "tag", roles: ["ADMIN", "MANAGER", "RESEARCHER", "AGENT"] },
    ],
  },
  {
    label: "Outreach",
    items: [
      { href: "/outreach", label: "Outreach", icon: "mail", roles: ["ADMIN", "MANAGER", "AGENT"] },
      { href: "/data-health", label: "Data health", icon: "shield", roles: ["ADMIN", "MANAGER"] },
    ],
  },
  { label: "Settings", items: [{ href: "/users", label: "Team", icon: "users", roles: ["ADMIN"] }] },
];

export function Nav({ role }: { role: string }) {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col md:gap-5 md:overflow-visible">
      {groups.map((g) => {
        const items = g.items.filter((l) => !l.roles || l.roles.includes(role));
        if (!items.length) return null;
        return (
          <div key={g.label} className="flex gap-1 md:flex-col">
            <div className="az-nav-group hidden px-3 pb-1 md:block">{g.label}</div>
            {items.map((l) => {
              const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className={`az-nav-item flex items-center gap-3 whitespace-nowrap px-3 py-2 text-sm font-medium ${active ? "az-active" : ""}`}
                >
                  <Icon name={l.icon} />
                  {l.label}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
