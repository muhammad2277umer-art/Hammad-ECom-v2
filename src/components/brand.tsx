import { useId } from "react";

// The Seller Edge Agency emblem: an indigo hexagon with an S–E monogram. src/app/icon.svg is the same drawing.
export function BrandMark({ className = "" }: { className?: string }) {
  const id = `az-mark-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#A9B6FF" />
          <stop offset="0.45" stopColor="#5B6CF0" />
          <stop offset="1" stopColor="#2E3A9E" />
        </linearGradient>
      </defs>
      <path d="M22 1.5 40 11.75v20.5L22 42.5 4 32.25v-20.5L22 1.5Z" fill={`url(#${id})`} />
      <path d="M22 4.6 37.3 13.35v17.3L22 39.4 6.7 30.65v-17.3L22 4.6Z" fill="none" stroke="#0A1426" strokeOpacity="0.18" />
      <path d="M22 1.5 40 11.75 22 22 4 11.75 22 1.5Z" fill="#FFFFFF" fillOpacity="0.16" />
      <path d="M20.5 13H13.2L11 15.6v3.8L13.2 22h5.1l2.2 2.6v3.8L18.3 31H11M33 13h-8.5v18H33M24.5 22H31" fill="none" stroke="#FFFFFF" strokeWidth="3.1" strokeLinejoin="bevel" />
    </svg>
  );
}

// Logo and name. `dark` is for the navy frame, where the name is white.
export function BrandLogo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="az-brand flex items-center gap-3">
      <BrandMark className="az-brand-mark size-9 shrink-0" />
      <div className="flex flex-col leading-none">
        <span className={`az-brand-name whitespace-nowrap text-[1.05rem] ${dark ? "text-white" : "text-navy-900"}`}>SELLER EDGE</span>
        <span className={`az-brand-tag mt-1 whitespace-nowrap ${dark ? "text-indigo-300" : "text-indigo-600"}`}>Agency</span>
      </div>
    </div>
  );
}

export function Footer({ dark = false }: { dark?: boolean }) {
  return (
    <footer className={`az-footer mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-2 pb-6 pt-5 text-xs ${dark ? "text-slate-400" : "text-slate-500"}`}>
      <span className={`inline-flex items-center gap-2 font-semibold ${dark ? "text-slate-200" : "text-navy-800"}`}>
        <BrandMark className="size-4" />© {new Date().getFullYear()} Seller Edge Agency
      </span>
      <span>Outreach for AKZamZam and SM Kareem Merchant LLC</span>
    </footer>
  );
}
