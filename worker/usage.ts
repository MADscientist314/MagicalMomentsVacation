// The AI cost log: every AI call and every new trip is a usage_events row (see migrations/0010).
// It only records; nothing in the app reads it or limits anything from it. Recording must never
// break what Jillian is doing, so callers swallow its errors (see `quietly`).
import { costUsd, type TokenUsage } from "../shared/pricing";

export type UsageKind = "trip_started" | "trip" | "chat" | "deliverable" | "draft" | "quote" | "image";

/** What a usage row is for. */
export interface Meter {
  kind: UsageKind;
  tool?: string | null;
  conversationId?: string | null;
}

/** "YYYY-MM" in UTC. */
export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7);

export async function recordUsage(
  db: D1Database,
  meter: Meter,
  call: { model: string | null; usage?: TokenUsage; costUsd?: number },
  now: number,
): Promise<number> {
  const u = call.usage;
  const cost = call.costUsd ?? (u && call.model ? costUsd(call.model, u) : 0);
  await db
    .prepare(
      `INSERT INTO usage_events (month, kind, tool, conversation_id, model, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, web_searches, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      monthOf(now),
      meter.kind,
      meter.tool ?? null,
      meter.conversationId ?? null,
      call.model,
      u?.inputTokens ?? 0,
      u?.outputTokens ?? 0,
      u?.cacheReadTokens ?? 0,
      u?.cacheWriteTokens ?? 0,
      u?.webSearches ?? 0,
      cost,
      now,
    )
    .run();
  return cost;
}

/** Records a row and never throws: a missing table or a full database must not fail the request. */
export const quietly = (label: string, work: Promise<unknown>): Promise<void> =>
  work.then(
    () => undefined,
    (err) => console.error(`${label} usage not recorded:`, err instanceof Error ? err.name : typeof err),
  );
