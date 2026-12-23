import { db } from "../db";
import { countryLabel } from "../outreach/countries";
import { entityForVendor, entityName, styleForTier, type DraftStyle } from "../outreach/entities";
import { isProfileComplete, loadProfile, signature, type OutreachProfile } from "../outreach/settings";
import { AiRequestFailed, aiJson, isAiConfigured } from "./deepseek";
import { CLICHES, SUBJECT_MAX, WORDS, draftProblems, type Draft } from "./draft-quality";

// Asks DeepSeek for three different first-contact emails to one brand, written
// from the outreach profile of the client it is assigned to. Hot brands get the
// full playbook and thinking mode; Mid and Low (or no tier) get short, simple emails. Drafts with problems are sent back once.

export const DRAFT_COUNT = 3;
const ABOUT_LIMIT = 2500;
const TEMPERATURE = 1.3;

type Msg = { role: "system" | "user" | "assistant"; content: string };

export async function canWriteAutomatically(vendor: { clientId: string | null }) {
  const entity = entityForVendor(vendor);
  if (!entity) return false;
  const p = await loadProfile(entity);
  return p.autoWriteDrafts && isProfileComplete(p) && isAiConfigured();
}

function style(kind: DraftStyle) {
  const [min, max] = WORDS[kind];
  if (kind === "hot")
    return `This is a hot brand, one of the few we most want to work with. Each email must stand out from every
other email in their inbox: elegant, carefully structured and deeply professional, written in the voice
of a senior buyer who knows the brand and respects the team's time.
The three drafts take these three angles, in this order:
1. A long-term growth partnership: how carrying their line helps the brand reach more customers.
2. Care for the brand: selling as an authorized partner that keeps their pricing and listings clean.
3. Ease of working together: simple ordering, steady reorders and a clear point of contact.
Build each angle only on the facts in ABOUT US. Where a fact is missing, stay general rather than invent one.
Each angle also has its own shape, so the three emails look and read differently:
1. Growth: opens with a product or detail of the brand, then who we are, then two to four points on
   what the brand gains, each line starting with "- ", each concrete and short.
2. Brand care: told in flowing paragraphs with no list. Opens with the brand's own story or values,
   then how we protect a brand we carry.
3. Ease: the most direct and concise of the three, near ${min} words, no list. Opens by saying plainly
   what we would like to do together, then how simple working with us is.
Rules for all three:
- Body of ${min} to ${max} words in three or four short paragraphs.
- Open with something true and specific about this brand: the personal note first if there is one,
  otherwise a product, the category or their story. Never a generic compliment.
- Close with one easy, specific next step that asks for very little of their time.
- Subject line: refined and specific to the brand, like a note from a peer. No exclamation marks,
  no capitals for emphasis, no "partnership opportunity".
- Tone: warm, assured and precise. Short sentences. No filler, no flattery, no hype.`;
  return `Keep each email short, plain and friendly, easy to answer in one line:
a body of ${min} to ${max} words in two or three short paragraphs, no lists and no long introduction.
The three drafts take these three angles, in this order, each with its own shape:
1. Quick question: open with one direct question about working together (for example whether they
   sell to resellers like us), add one or two sentences on who we are, and close with the call to
   action as a short question. Subject: a short question.
2. Their product first: open with one specific product, line or detail of this brand from the facts
   below and why it suits our buyers, then what we offer, and tie the call to action to that product.
   Subject: names the product, line or category.
3. What they gain: open with one concrete benefit for the brand, built only on ABOUT US, then one
   sentence on who we are, and close with the call to action as a simple yes-or-no question.
   Subject: states the benefit.`;
}

function messages(
  vendor: { name: string; country: string | null; websites: string[]; aboutText: string | null; personalNote: string | null; category: { name: string } | null },
  kind: DraftStyle,
  p: OutreachProfile,
): Msg[] {
  const system = `You write first-contact business emails from ${p.companyName} to the team behind an Amazon brand.
Write exactly ${DRAFT_COUNT} drafts. Each draft takes a clearly different angle and must read like a different
email: its own first sentence, its own structure, its own wording of the call to action and its own
subject line. The team picks one of the three, so three versions of the same email are useless to them.
Apart from the greeting and the sign-off, never repeat a phrase of more than four words between drafts.

${style(kind)}

Rules for every draft:
- Plain text only: no links, no URLs, no markdown headings or bold, no emojis, no placeholders such as [Name].
  A short list of points, each line starting with "- ", is fine where the style above allows it.
- Greet the brand's team (we do not know a person's name).
- Mention something specific about this brand (its products, category or story), so the email fits no other brand.
  When the team wrote a personal note, open with it.
- Use only the facts given below. Never invent numbers, client names, results or claims.
- End with one clear call to action, worded to fit the draft's angle: ${p.callToAction}.
- Sign off with: ${signature(p, ", ")}.
- Leave out any unsubscribe line and postal address; they are added when the email is sent.
- Subject lines under ${SUBJECT_MAX} characters, specific and not salesy.
- Never use these stock phrases: "${CLICHES.join('", "')}".

Answer with a JSON object only, in this shape:
{"drafts": [{"angle": "short name of the approach", "subject": "...", "body": "..."}]}`;
  const user = [
    `ABOUT US (the sender)\nCompany: ${p.companyName}\nWhat we offer: ${p.offer}${p.proofPoints ? `\nFacts we can mention: ${p.proofPoints}` : ""}`,
    p.exampleEmail ? `AN EMAIL WE LIKED (copy its tone and structure, not its words; keep to the length rule above)\n${p.exampleEmail}` : null,
    `THE BRAND\nName: ${vendor.name}\nAmazon category: ${vendor.category?.name ?? "unknown"}\nCountry: ${countryLabel(vendor.country) || "unknown"}` +
      (vendor.websites[0] ? `\nWebsite: ${vendor.websites[0]}` : "") +
      `\nFrom their About page: ${(vendor.aboutText ?? "").slice(0, ABOUT_LIMIT) || "not available"}`,
    vendor.personalNote?.trim() ? `PERSONAL NOTE FROM OUR TEAM (true; open the email with it, in your own words)\n${vendor.personalNote.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function parseDrafts(answer: Record<string, unknown>): Draft[] {
  const list = Array.isArray(answer.drafts) ? answer.drafts : [];
  return list
    .filter((d): d is Draft => !!d && typeof d === "object" && !!String((d as Draft).subject ?? "").trim() && !!String((d as Draft).body ?? "").trim())
    .slice(0, DRAFT_COUNT);
}

// Replaces the brand's unreviewed drafts with new ones. Approved drafts stay.
export async function writeDrafts(vendorId: string) {
  const vendor = await db.vendor.findUniqueOrThrow({ where: { id: vendorId }, include: { category: true } });
  const entity = entityForVendor(vendor);
  if (!entity) throw new AiRequestFailed(`Assign ${vendor.name} to a client before writing drafts; that client sends the email.`);
  const p = await loadProfile(entity);
  if (!isProfileComplete(p))
    throw new AiRequestFailed(`Fill in the outreach profile for ${await entityName(entity)} (company, sender and offer) on Outreach > Sending settings before writing drafts.`);

  const kind = styleForTier(vendor.tier);
  const msgs = messages(vendor, kind, p);
  const think = kind === "hot";
  let drafts = parseDrafts(await aiJson(msgs, "drafts", { vendorId, think, temperature: TEMPERATURE }));
  if (!drafts.length) throw new AiRequestFailed("DeepSeek answered without any usable drafts. Try again.");

  const problems = draftProblems(drafts, kind);
  if (problems.length) {
    try {
      const rewrite = parseDrafts(
        await aiJson(
          [
            ...msgs,
            { role: "assistant", content: JSON.stringify({ drafts }) },
            { role: "user", content: `Rewrite all ${DRAFT_COUNT} drafts, keeping their angles and fixing these problems:\n- ${problems.join("\n- ")}\nFollow every rule above. Answer with the same JSON shape.` },
          ],
          "drafts",
          { vendorId, think, temperature: TEMPERATURE },
        ),
      );
      if (rewrite.length && draftProblems(rewrite, kind).length <= problems.length) drafts = rewrite;
    } catch (err) {
      console.error(err);
    }
  }

  return db.$transaction(async (tx) => {
    await tx.outreachDraft.deleteMany({ where: { vendorId, status: "PENDING" } });
    return Promise.all(
      drafts.map((d, i) =>
        tx.outreachDraft.create({
          data: {
            vendorId,
            clientId: entity,
            position: i + 1,
            angle: String(d.angle ?? "").trim().slice(0, 100) || null,
            subject: String(d.subject).trim().slice(0, 200),
            body: String(d.body).trim(),
            status: "PENDING",
          },
        }),
      ),
    );
  });
}
