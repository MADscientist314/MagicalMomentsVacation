// Signing in again without leaving the page. When the server says she's signed out, the app asks for the
// magic words on top of whatever she's doing, then sends the request again, so nothing she typed is lost.

type Asker = () => Promise<void>;

let asker: Asker | null = null;
let asking: Promise<void> | null = null;

/** The app registers how to ask (its sign-in box); null while there's nothing on screen to ask from. */
export function onSignInNeeded(ask: Asker | null): void {
  asker = ask;
}

/** Asks her to sign in again: one box however many requests are waiting. False when there's no way to ask. */
export async function signInAgain(): Promise<boolean> {
  if (!asker) return false;
  asking ??= asker().finally(() => {
    asking = null;
  });
  await asking;
  return true;
}

/**
 * fetch for the app's own API. A "signed out" answer (401) opens the sign-in box and, once she's back in,
 * sends the same request again; the answer the caller sees is the second one.
 */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status !== 401 || init?.signal?.aborted) return res;
  if (!(await signInAgain())) return res;
  return fetch(url, init);
}
