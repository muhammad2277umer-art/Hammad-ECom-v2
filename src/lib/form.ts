import { redirect } from "next/navigation";

export function str(form: FormData, key: string) {
  const v = form.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function back(form: FormData, fallback: string) {
  const r = str(form, "returnTo");
  return r && r.startsWith("/") ? r : fallback;
}

function withParam(path: string, key: string, value: string) {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.delete("msg");
  params.delete("error");
  params.set(key, value);
  return `${base}?${params}`;
}

// Runs a form action and redirects back with ?msg= or ?error=.
export async function runAction(returnTo: string, fn: () => Promise<string | void>, success?: string): Promise<never> {
  let target: string;
  try {
    const msg = (await fn()) || success;
    target = msg ? withParam(returnTo, "msg", msg) : returnTo;
  } catch (err) {
    target = withParam(returnTo, "error", err instanceof Error ? err.message : String(err));
  }
  redirect(target);
}
