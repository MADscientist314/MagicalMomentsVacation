import { forgetLoginAttempt, recordLoginAttempt } from "./store";

// A single shared password ("the magic words") guards the API. Logging in sets a
// signed cookie; the signature is keyed on the password itself, so changing the
// APP_PASSWORD secret signs everyone out.

export const SESSION_COOKIE = "mmv_session";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;
const encoder = new TextEncoder();

/** Case, spaces and punctuation don't matter: "Magic Words!" matches "magic-words". */
export function normalizePassword(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(s)));
}

export async function passwordMatches(given: string, expected: string): Promise<boolean> {
  const want = normalizePassword(expected);
  if (!want) return false;
  // Compare fixed-length digests so the time taken doesn't reveal how much matched.
  const [a, b] = await Promise.all([sha256(normalizePassword(given)), sha256(want)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sign(expiry: number, password: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`mmv-session:${normalizePassword(password)}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(String(expiry))));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const cookie = (value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

/** A fresh session cookie, good for 30 days from `now`. Opening or using the app renews it, so she stays signed in while she uses it. */
export async function sessionCookie(env: Env, now = Date.now()): Promise<string> {
  const expiry = Math.floor(now / 1000) + SESSION_SECONDS;
  return cookie(`${expiry}.${await sign(expiry, env.APP_PASSWORD)}`, SESSION_SECONDS);
}

/** Why a request isn't signed in. Logged (never shown), so a surprise sign-out can be traced afterwards. */
export type SignedOutReason = "no-password-set" | "no-cookie" | "unreadable-cookie" | "expired" | "bad-signature";
export type SessionState = { ok: true; expiry: number } | { ok: false; reason: SignedOutReason };

export async function sessionState(request: Request, env: Env, now = Date.now()): Promise<SessionState> {
  if (!normalizePassword(env.APP_PASSWORD ?? "")) return { ok: false, reason: "no-password-set" };
  const header = request.headers.get("cookie") ?? "";
  if (!new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=`).test(header)) return { ok: false, reason: "no-cookie" };
  // A browser can hold two cookies of this name (say, an old one for a parent address): any good one counts.
  let reason: SignedOutReason = "unreadable-cookie";
  for (const match of header.matchAll(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=(\\d+)\\.([\\w-]+)`, "g"))) {
    const expiry = Number(match[1]);
    if (expiry * 1000 < now) reason = "expired";
    else if (match[2] === (await sign(expiry, env.APP_PASSWORD))) return { ok: true, expiry };
    else reason = "bad-signature";
  }
  return { ok: false, reason };
}

export async function hasValidSession(request: Request, env: Env, now = Date.now()): Promise<boolean> {
  return (await sessionState(request, env, now)).ok;
}

/** A session cookie set more than a day ago is due a fresh 30 days. */
export function dueForRenewal(expiry: number, now = Date.now()): boolean {
  return expiry - Math.floor(now / 1000) < SESSION_SECONDS - 24 * 60 * 60;
}

export async function handleLogin(request: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!normalizePassword(env.APP_PASSWORD ?? "")) {
    return Response.json({ error: "The password isn't set up yet." }, { status: 500 });
  }
  // Saved trips hold client details, so slow down anyone guessing the magic words.
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const attempt = await recordLoginAttempt(env.DB, ip, now, now - FAILURE_WINDOW_MS);
  if (attempt.count > MAX_FAILURES) {
    return Response.json({ error: "Too many tries — wait a few minutes." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const given = typeof body?.password === "string" ? body.password : "";
  if (!(await passwordMatches(given, env.APP_PASSWORD))) {
    return Response.json({ error: "That's not quite the magic word — try again." }, { status: 401 });
  }
  await forgetLoginAttempt(env.DB, attempt.id);
  return Response.json({ ok: true }, { headers: { "set-cookie": await sessionCookie(env, now) } });
}

export function handleLogout(): Response {
  return Response.json({ ok: true }, { headers: { "set-cookie": cookie("", 0) } });
}
