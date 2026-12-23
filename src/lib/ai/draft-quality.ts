import type { DraftStyle } from "../outreach/entities";

// Checks DeepSeek's drafts before anyone sees them: no links, no placeholders,
// no stock cold-email phrases, the right length, and three drafts that really differ.

export const WORDS: Record<DraftStyle, [number, number]> = { hot: [170, 260], simple: [70, 120] };
const WORD_TOLERANCE = 0.1;
export const SUBJECT_MAX = 60;
const SAMENESS_LIMIT = 0.3;

export const CLICHES = [
  "i hope this email finds you well", "i hope this finds you well", "i hope you are doing well", "i hope you're doing well",
  "i came across", "reach out", "touch base", "circle back", "synergy", "game-changer", "game changer",
  "win-win", "revolutionary", "cutting-edge", "look no further", "don't hesitate", "do not hesitate",
  "to whom it may concern", "dear sir", "i am writing to", "i wanted to reach", "exciting opportunity",
];

export type Draft = { angle?: string; subject: string; body: string };

const wordsOf = (t: string) => t.match(/[\p{L}\p{N}']+/gu) ?? [];
const wordCount = (t: string) => (t.replace(/<[^>]+>/g, "").match(/[A-Za-z'-]+/g) ?? []).length;

export function draftProblems(drafts: Draft[], style: DraftStyle): string[] {
  const [min, max] = WORDS[style];
  const problems: string[] = [];
  drafts.forEach((d, i) => {
    const label = `Draft ${i + 1}`;
    const text = `${d.subject}\n${d.body}`;
    const words = wordCount(d.body);
    if (/https?:\/\/|www\.|\.com\//i.test(text)) problems.push(`${label} contains a link; remove it.`);
    if (/\[[^\]]{1,40}\]|\{[^}]{1,40}\}|<[^>]{1,40}>/.test(text)) problems.push(`${label} has a placeholder such as [Name]; write the real words or leave it out.`);
    for (const c of CLICHES) if (text.toLowerCase().includes(c)) problems.push(`${label} uses the stock phrase "${c}"; say it in a fresh, specific way.`);
    if (words < min * (1 - WORD_TOLERANCE) || words > max * (1 + WORD_TOLERANCE)) problems.push(`${label} has ${words} words; the body must be ${min} to ${max} words.`);
    if ([...d.subject].length > SUBJECT_MAX) problems.push(`${label}'s subject is longer than ${SUBJECT_MAX} characters.`);
  });
  return [...problems, ...sameness(drafts)];
}

function phrases(text: string) {
  const w = wordsOf(text);
  const set = new Set<string>();
  for (let i = 0; i + 4 <= w.length; i++) set.add(w.slice(i, i + 4).join(" "));
  return set;
}

const firstWords = (t: string, n: number) => {
  const w = wordsOf(t);
  return w.length < n ? "" : w.slice(0, n).join(" ");
};

// Lines every draft shares (greeting, sign-off) are left out; the rest is compared by four-word phrases.
function sameness(drafts: Draft[]): string[] {
  if (drafts.length < 2) return [];
  const lines = drafts.map((d) => d.body.toLowerCase().split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const shared = lines.reduce((acc, l) => acc.filter((x) => l.includes(x)));
  const own = lines.map((l) => l.filter((x) => !shared.includes(x)));
  const ph = own.map((l) => phrases(l.join(" ")));
  const out: string[] = [];
  for (let a = 0; a < drafts.length; a++)
    for (let b = a + 1; b < drafts.length; b++) {
      const [A, B] = [`Draft ${a + 1}`, `draft ${b + 1}`];
      const all = new Set([...ph[a], ...ph[b]]).size;
      const overlap = all === 0 ? 0 : [...ph[a]].filter((x) => ph[b].has(x)).length / all;
      if (overlap > SAMENESS_LIMIT)
        out.push(`${A} and ${B} read almost the same (${Math.round(overlap * 100)}% of their wording matches). Rewrite ${B} with its own opening, structure and wording.`);
      else if (firstWords(own[a][0] ?? "", 6) === firstWords(own[b][0] ?? "", 6)) out.push(`${A} and ${B} open with the same sentence. Give ${B} a different first sentence.`);
      if (firstWords(drafts[a].subject.toLowerCase(), 3) === firstWords(drafts[b].subject.toLowerCase(), 3))
        out.push(`${A} and ${B} have subjects that start the same way. Give ${B} a subject of its own.`);
    }
  return out;
}
