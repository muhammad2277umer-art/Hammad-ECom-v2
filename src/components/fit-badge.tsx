// The AI fit score as a coloured pill: green 70+, amber 40-69, red below 40.
export function FitBadge({ score, title }: { score: number | null; title?: string | null }) {
  if (score === null) return <span className="text-slate-400">-</span>;
  const tone = score >= 70 ? "bg-emerald-100 text-emerald-800" : score >= 40 ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-700";
  return <span title={title ?? undefined} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{score}</span>;
}
