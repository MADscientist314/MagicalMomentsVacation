import { afterEach, describe, expect, it, vi } from "vitest";
import { getDeliverable } from "../src/lib/api";
import { apiFetch, onSignInNeeded, signInAgain } from "../src/lib/reauth";
import { streamPost } from "../src/lib/streamDraft";
import { encodeEvent } from "../shared/sse";

const SIGNED_OUT = () => Response.json({ error: "Sign in again to keep going." }, { status: 401 });

afterEach(() => {
  onSignInNeeded(null);
  vi.unstubAllGlobals();
});

/** A server that turns requests away until she signs in again. */
function server(answer: () => Response) {
  let signedIn = false;
  const fetch = vi.fn(async () => (signedIn ? answer() : SIGNED_OUT()));
  vi.stubGlobal("fetch", fetch);
  return { fetch, signIn: () => (signedIn = true) };
}

describe("signing in again without leaving the page", () => {
  it("asks for the magic words, then sends the same request again", async () => {
    const { fetch, signIn } = server(() => Response.json({ id: "d1" }));
    const ask = vi.fn(async () => void signIn());
    onSignInNeeded(ask);
    const init = { method: "POST", body: JSON.stringify({ data: "her edits" }) };
    const res = await apiFetch("/api/deliverables/d1/edit", init);
    expect(res.status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]).toEqual(["/api/deliverables/d1/edit", init]);
  });

  it("opens one box however many requests are waiting", async () => {
    const { signIn } = server(() => Response.json({ ok: true }));
    let done!: () => void;
    const ask = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
    onSignInNeeded(ask);
    const all = Promise.all([apiFetch("/api/a"), apiFetch("/api/b"), apiFetch("/api/c")]);
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    signIn();
    done();
    expect((await all).map((r) => r.status)).toEqual([200, 200, 200]);
    expect(ask).toHaveBeenCalledTimes(1);
    // A later sign-out asks again.
    const again = signInAgain();
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    done();
    expect(await again).toBe(true);
  });

  it("hands back the signed-out answer when there's nothing to ask from (the sign-in page itself)", async () => {
    const { fetch } = server(() => Response.json({ ok: true }));
    expect((await apiFetch("/api/a")).status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("saves a document's edits once she's back in", async () => {
    const { signIn } = server(() => Response.json({ id: "d1", version: 3 }));
    onSignInNeeded(async () => void signIn());
    expect(await getDeliverable("d1")).toEqual({ id: "d1", version: 3 });
  });

  it("carries on with a reply to the assistant once she's back in", async () => {
    const sse = encodeEvent({ event: "text", data: "Hi" }) + encodeEvent({ event: "done", data: { stopReason: "end_turn", sources: [] } });
    const { signIn } = server(() => new Response(sse, { headers: { "content-type": "text/event-stream" } }));
    onSignInNeeded(async () => void signIn());
    const on = { text: vi.fn(), status: vi.fn(), done: vi.fn(), error: vi.fn() };
    await streamPost("/api/conversations/t1/messages", { text: "hello" }, on, new AbortController().signal);
    expect(on.text).toHaveBeenCalledWith("Hi");
    expect(on.error).not.toHaveBeenCalled();
  });
});
