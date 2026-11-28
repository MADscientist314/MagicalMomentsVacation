// What each AI call costs, in US dollars, from the token counts and web searches on the final message.
// First-party Claude API list prices (checked Nov 2026); Gemini images are priced per image in images.ts.
// The app runs on Opus; the other models are here because a fallback can answer instead.

export interface ModelPrice {
  /** Dollars per million tokens. */
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache writes (1.25x input); 1-hour writes cost 2x input. */
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4 },
  // Prompts up to 100K tokens (longer prompts cost 5x; the planner's never get near that).
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2 },
};

/** Web search: $10 per 1,000 searches. */
export const WEB_SEARCH_USD = 0.01;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** All cache writes; `cacheWrite1hTokens` is the part written with the 1-hour lifetime. */
  cacheWriteTokens: number;
  cacheWrite1hTokens?: number;
  webSearches: number;
}

export const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, webSearches: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    cacheWrite1hTokens: (a.cacheWrite1hTokens ?? 0) + (b.cacheWrite1hTokens ?? 0),
    webSearches: a.webSearches + b.webSearches,
  };
}

/** The cost of one call. An unknown model is priced as the most expensive one we use, so a cap never under-counts. */
export function costUsd(model: string, u: TokenUsage): number {
  const p = MODEL_PRICES[model] ?? MODEL_PRICES["claude-opus-5-5"];
  const oneHour = Math.min(u.cacheWrite1hTokens ?? 0, u.cacheWriteTokens);
  const tokens =
    u.inputTokens * p.input +
    u.outputTokens * p.output +
    u.cacheReadTokens * p.cacheRead +
    (u.cacheWriteTokens - oneHour) * p.cacheWrite5m +
    oneHour * p.cacheWrite1h;
  return tokens / 1_000_000 + u.webSearches * WEB_SEARCH_USD;
}
