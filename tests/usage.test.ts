// The AI cost log: every AI call and every new trip leaves a usage_events row, the row outlives a deleted
// trip, and a logging failure never breaks what Jillian is doing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { costUsd, NO_USAGE } from "../shared/pricing";
import { EventParser, type ServerEvent } from "../shared/sse";
import { usageOf } from "../worker/claude";
import { handleConversations, type ConversationDeps } from "../worker/conversations";
import { handleQuoteLines } from "../worker/quotes";
import { monthOf, recordUsage } from "../worker/usage";
import { fakeClaude, textEvents, type Script } from "./helpers/fakeClaude";
import { fakeD1 } from "./helpers/fakeD1";

let env: Env;
let pending: Promise<unknown>[];
beforeEach(() => {
  env = { ANTHROPIC_API_KEY: "test", APP_PASSWORD: "test", DB: fakeD1() } as Env;
  pending = [];
});

function deps(...scripts: Script[]): ConversationDeps {
  return { makeClient: fakeClaude(...scripts).make, now: () => Date.UTC(2026, 10, 28), keepaliveMs: 15_000, waitUntil: (p) => void pending.push(p) };
}

async function api(method: string, path: string, body?: unknown, d: ConversationDeps = deps()) {
  const req = new Request(`https://app.test/api/conversations${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleConversations(req, env, path.split("?")[0].split("/").filter(Boolean), d);
}

async function events(res: Response): Promise<ServerEvent[]> {
  const out = new EventParser().push(await res.text());
  await Promise.all(pending);
  return out;
}

const rows = () =>
  env.DB.prepare("SELECT * FROM usage_events ORDER BY id")
    .all<Record<string, string | number | null>>()
    .then((r) => r.results);

const TRIP = { lastName: "Rivera", destination: "Walt Disney World", dates: "June 8–14, 2027", party: "2 adults, kids 6 and 9" };
const USAGE = {
  input_tokens: 10,
  output_tokens: 7_000,
  cache_read_input_tokens: 37_000,
  cache_creation_input_tokens: 20_000,
  cache_creation: { ephemeral_5m_input_tokens: 20_000, ephemeral_1h_input_tokens: 0 },
  server_tool_use: { web_search_requests: 6 },
};

describe("pricing", () => {
  it("prices an Opus reply from its tokens and searches", () => {
    const u = usageOf({ usage: USAGE as never });
    expect(u).toEqual({ inputTokens: 10, outputTokens: 7_000, cacheReadTokens: 37_000, cacheWriteTokens: 20_000, cacheWrite1hTokens: 0, webSearches: 6 });
    // 10 x $4 + 7,000 x $20 + 37,000 x $0.20 + 20,000 x $5 per million, plus 6 searches at a cent.
    expect(costUsd("claude-opus-5-5", u)).toBeCloseTo(0.30744, 5);
    // A model we don't know is priced as Opus, so the log never under-counts.
    expect(costUsd("some-new-model", u)).toBeCloseTo(0.30744, 5);
    expect(usageOf({ usage: undefined as never })).toEqual(NO_USAGE);
  });

  it("names the month in UTC", () => {
    expect(monthOf(Date.UTC(2026, 10, 30, 23, 59))).toBe("2026-11");
    expect(monthOf(Date.UTC(2026, 11, 1))).toBe("2026-12");
  });
});

describe("what gets logged", () => {
  it("logs a new trip, then each trip reply with its tokens and cost", async () => {
    const id = ((await (await api("POST", "", { kind: "trip", details: TRIP })).json()) as { id: string }).id;
    const d = deps({ events: textEvents("Here's a plan."), final: { model: "claude-opus-5-5", usage: USAGE as never } });
    const evs = await events(await api("POST", `/${id}/plan`, {}, d));
    expect(evs.at(-1)?.event).toBe("done");

    const [started, reply] = await rows();
    expect(started).toMatchObject({ kind: "trip_started", conversation_id: id, month: "2026-11", cost_usd: 0, model: null });
    expect(reply).toMatchObject({
      kind: "trip",
      tool: "adventure-planner",
      conversation_id: id,
      model: "claude-opus-5-5",
      input_tokens: 10,
      output_tokens: 7_000,
      cache_read_tokens: 37_000,
      cache_write_tokens: 20_000,
      web_searches: 6,
    });
    expect(reply.cost_usd).toBeCloseTo(0.30744, 5);
  });

  it("adds up a reply that paused and resumed, and logs a refused reply too", async () => {
    const id = ((await (await api("POST", "", { kind: "trip", details: TRIP })).json()) as { id: string }).id;
    const half = { ...USAGE, output_tokens: 1_000, server_tool_use: { web_search_requests: 2 } };
    const d = deps(
      { events: textEvents("Part one"), final: { stop_reason: "pause_turn", content: [], usage: half as never } },
      { events: textEvents(" and two"), final: { stop_reason: "end_turn", usage: half as never } },
    );
    await events(await api("POST", `/${id}/plan`, {}, d));
    const reply = (await rows())[1];
    expect(reply).toMatchObject({ output_tokens: 2_000, web_searches: 4, cache_write_tokens: 40_000 });

    // Claude bills a refusal too, even though nothing is saved to the trip.
    const refused = deps({ events: textEvents("I"), final: { stop_reason: "refusal", usage: half as never } });
    const evs = await events(await api("POST", `/${id}/messages`, { content: "Hmm" }, refused));
    expect(evs.at(-1)?.event).toBe("error");
    expect(await rows()).toHaveLength(3);
  });

  it("logs a chat reply as chat, and a quote read with no trip", async () => {
    const id = ((await (await api("POST", "", { kind: "chat", title: "Ideas" })).json()) as { id: string }).id;
    await events(await api("POST", `/${id}/messages`, { content: "Hello" }, deps({ events: textEvents("Hi"), final: { usage: USAGE as never } })));
    expect((await rows()).map((r) => [r.kind, r.tool])).toEqual([["chat", "chat"]]);

    const quote = fakeClaude({ final: { content: [{ type: "text", text: '{"lines":[],"amount":1200,"note":""}' }] as never, usage: USAGE as never } });
    const req = new Request("https://app.test/api/quote-lines", { method: "POST", body: JSON.stringify({ text: "Total $1,200", option: "Resort" }) });
    await handleQuoteLines(req, env, { makeClient: quote.make });
    expect((await rows())[1]).toMatchObject({ kind: "quote", tool: "quote-lines", conversation_id: null, output_tokens: 7_000 });
  });
});

describe("keeping the log safe", () => {
  it("keeps a trip's rows after the trip is deleted", async () => {
    const id = ((await (await api("POST", "", { kind: "trip", details: TRIP })).json()) as { id: string }).id;
    await events(await api("POST", `/${id}/plan`, {}, deps({ events: textEvents("Plan"), final: { usage: USAGE as never } })));
    expect((await api("DELETE", `/${id}`)).status).toBe(200);
    expect((await rows()).map((r) => r.conversation_id)).toEqual([id, id]);
  });

  it("still starts trips and answers when the log table is missing", async () => {
    await env.DB.exec("DROP TABLE usage_events");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await api("POST", "", { kind: "trip", details: TRIP });
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { id: string }).id;
    const evs = await events(await api("POST", `/${id}/plan`, {}, deps({ events: textEvents("Plan"), final: { usage: USAGE as never } })));
    expect(evs.at(-1)?.event).toBe("done");
    expect(quiet).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });

  it("records a flat cost with no tokens for a picture", async () => {
    await recordUsage(env.DB, { kind: "image", tool: "gallery", conversationId: "t1" }, { model: "gemini", costUsd: 0.0336 }, Date.UTC(2026, 10, 28));
    expect((await rows())[0]).toMatchObject({ kind: "image", cost_usd: 0.0336, input_tokens: 0, conversation_id: "t1" });
  });
});
