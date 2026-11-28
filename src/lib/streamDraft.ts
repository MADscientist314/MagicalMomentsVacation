import type { DeliverableKind } from "../../shared/deliverables";
import { EventParser } from "../../shared/sse";
import type { DraftRequest } from "../../shared/tools";
import { apiFetch } from "./reauth";

export interface DraftHandlers {
  text(t: string): void;
  status(phase: "searching" | "writing"): void;
  done(d: { stopReason: string; sources: { title: string; url: string }[] }): void;
  error(message: string): void;
  deliverable?(d: { id: string; kind: DeliverableKind; version: number }): void;
}

const OFFLINE = "Couldn't reach the assistant — check the internet connection.";
const GENERIC = "Something went wrong — try again.";
const SIGNED_OUT = "You've been signed out. Try again to sign back in — what you've typed is still here.";
const NOT_A_REPLY = "Something got in the way of the reply — try again. What you've typed is still here.";
const CUT_OFF = "The reply was cut off — try again.";

export const streamDraft = (body: DraftRequest, on: DraftHandlers, signal: AbortSignal) =>
  streamPost("/api/draft", body, on, signal);

/** POSTs JSON and reads the reply as our SSE stream (drafts, trip and chat replies, deliverables). */
export async function streamPost(url: string, body: unknown, on: DraftHandlers, signal: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await apiFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (!signal.aborted) on.error(OFFLINE);
    return;
  }

  const type = res.headers.get("content-type") ?? "";
  if (!res.ok) {
    const json = type.includes("application/json") ? ((await res.json().catch(() => null)) as { error?: string } | null) : null;
    on.error(json?.error ?? (res.status === 401 ? SIGNED_OUT : GENERIC));
    return;
  }
  // Something in front of the app (a network's own sign-in page, say) may answer in its place.
  if (!type.includes("text/event-stream") || !res.body) {
    on.error(NOT_A_REPLY);
    return;
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = new EventParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        // The server always ends with done or error; anything else means the reply was dropped (e.g. a redeploy).
        if (!signal.aborted) on.error(CUT_OFF);
        return;
      }
      for (const e of parser.push(value)) {
        if (e.event === "text") on.text(e.data);
        else if (e.event === "status") on.status(e.data.phase);
        else if (e.event === "deliverable") on.deliverable?.(e.data);
        else {
          if (e.event === "done") on.done(e.data);
          else on.error(e.data.message);
          return;
        }
        if (signal.aborted) return;
      }
    }
  } catch {
    if (!signal.aborted) on.error(OFFLINE);
  }
}
