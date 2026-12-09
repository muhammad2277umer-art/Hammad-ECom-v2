import { db } from "../db";

// Thin client for DeepSeek's OpenAI-compatible chat API, as the PHP CRM used it.
// Every request asks for JSON, and its token usage is saved for cost tracking.

export class AiRequestFailed extends Error {}

export const isAiConfigured = () => !!process.env.DEEPSEEK_API_KEY;

type Msg = { role: "system" | "user" | "assistant"; content: string };

async function post(model: string, messages: Msg[], think: boolean, temperature?: number) {
  const base = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
  const body = {
    model,
    messages,
    response_format: { type: "json_object" },
    // Thinking is paid output, so it is only on where the writing matters most.
    thinking: { type: think ? "enabled" : "disabled" },
    max_tokens: think ? 8000 : 3000,
    ...(temperature != null ? { temperature } : {}),
  };
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(think ? 240_000 : 120_000),
      });
      if (res.status >= 500 && attempt < 2) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      return res;
    } catch (err) {
      last = err;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new AiRequestFailed(`DeepSeek could not be reached. Try again. ${last instanceof Error ? last.message : ""}`.trim());
}

export async function aiJson(
  messages: Msg[],
  purpose: string,
  opts: { vendorId?: string | null; think?: boolean; temperature?: number } = {},
): Promise<Record<string, unknown>> {
  if (!isAiConfigured()) throw new AiRequestFailed("The DeepSeek API key is not set. Add DEEPSEEK_API_KEY in Vercel's environment variables.");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";
  let res = await post(model, messages, !!opts.think, opts.temperature);
  // A model that cannot think and answer in JSON at once still writes without thinking.
  if (opts.think && res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 402) {
    res = await post(model, messages, false, opts.temperature);
  }
  const json = (await res.json().catch(() => null)) as {
    model?: string;
    error?: { message?: string };
    usage?: { prompt_tokens?: number; prompt_cache_hit_tokens?: number; completion_tokens?: number };
    choices?: { message?: { content?: string } }[];
  } | null;
  if (!res.ok) throw new AiRequestFailed(`DeepSeek refused the request (HTTP ${res.status}): ${(json?.error?.message ?? "").slice(0, 200)}`);
  await db.aiUsage.create({
    data: {
      purpose,
      model: json?.model ?? model,
      promptTokens: json?.usage?.prompt_tokens ?? 0,
      cachedTokens: json?.usage?.prompt_cache_hit_tokens ?? 0,
      completionTokens: json?.usage?.completion_tokens ?? 0,
      vendorId: opts.vendorId ?? null,
    },
  });
  try {
    const data = JSON.parse(json?.choices?.[0]?.message?.content ?? "");
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw new AiRequestFailed("DeepSeek did not answer with valid JSON. Try again.");
}
