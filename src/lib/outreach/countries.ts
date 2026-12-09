// Countries the team sells into, with the recipient's office time zone and
// whether a first cold email is allowed there (Germany, Italy and Spain need consent).
export const COUNTRIES: Record<string, { label: string; tz: string }> = {
  US: { label: "United States", tz: "America/New_York" },
  GB: { label: "United Kingdom", tz: "Europe/London" },
  CA: { label: "Canada", tz: "America/Toronto" },
  AU: { label: "Australia", tz: "Australia/Sydney" },
  DE: { label: "Germany", tz: "Europe/Berlin" },
  FR: { label: "France", tz: "Europe/Paris" },
  IT: { label: "Italy", tz: "Europe/Rome" },
  ES: { label: "Spain", tz: "Europe/Madrid" },
  NL: { label: "Netherlands", tz: "Europe/Amsterdam" },
  IE: { label: "Ireland", tz: "Europe/Dublin" },
  AT: { label: "Austria", tz: "Europe/Vienna" },
  BE: { label: "Belgium", tz: "Europe/Brussels" },
  CH: { label: "Switzerland", tz: "Europe/Zurich" },
  PT: { label: "Portugal", tz: "Europe/Lisbon" },
  PL: { label: "Poland", tz: "Europe/Warsaw" },
  SE: { label: "Sweden", tz: "Europe/Stockholm" },
  DK: { label: "Denmark", tz: "Europe/Copenhagen" },
  NO: { label: "Norway", tz: "Europe/Oslo" },
  FI: { label: "Finland", tz: "Europe/Helsinki" },
  CZ: { label: "Czech Republic", tz: "Europe/Prague" },
  GR: { label: "Greece", tz: "Europe/Athens" },
  RU: { label: "Russia", tz: "Europe/Moscow" },
  TR: { label: "Turkey", tz: "Europe/Istanbul" },
  IL: { label: "Israel", tz: "Asia/Jerusalem" },
  AE: { label: "United Arab Emirates", tz: "Asia/Dubai" },
  IN: { label: "India", tz: "Asia/Kolkata" },
  CN: { label: "China", tz: "Asia/Shanghai" },
  HK: { label: "Hong Kong", tz: "Asia/Hong_Kong" },
  TW: { label: "Taiwan", tz: "Asia/Taipei" },
  JP: { label: "Japan", tz: "Asia/Tokyo" },
  KR: { label: "South Korea", tz: "Asia/Seoul" },
  SG: { label: "Singapore", tz: "Asia/Singapore" },
  NZ: { label: "New Zealand", tz: "Pacific/Auckland" },
  MX: { label: "Mexico", tz: "America/Mexico_City" },
  BR: { label: "Brazil", tz: "America/Sao_Paulo" },
  ZA: { label: "South Africa", tz: "Africa/Johannesburg" },
};

export const countryLabel = (code: string | null | undefined) => (code ? (COUNTRIES[code]?.label ?? code) : "");
export const countryTimeZone = (code: string | null | undefined) => (code && COUNTRIES[code]?.tz) || COUNTRIES.US.tz;
export const allowsColdEmail = (code: string) => !["DE", "IT", "ES"].includes(code);

// "glow.de" is in Germany; ".uk" is the United Kingdom.
export function countryFromDomain(domain: string | null | undefined): string | null {
  if (!domain) return null;
  const ending = domain.toLowerCase().split(".").pop() ?? "";
  if (!ending) return null;
  if (ending === "uk") return "GB";
  const code = ending.toUpperCase();
  return code !== "GB" && COUNTRIES[code] ? code : null;
}
