// Edits to a document that she hasn't saved as a new version yet, kept in this browser as she makes them.
// If the page is reloaded, closed or left before she saves, opening that document again brings them back.
// (Nov 2026: Jillian lost 30 minutes of itinerary edits to a reload.)

const PREFIX = "mmv.unsaved.";
const KEEP_MS = 30 * 24 * 60 * 60_000;

export interface UnsavedEdits {
  data: unknown;
  /** When she last changed it. */
  at: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Null in a private window or where storage is switched off: the edits just aren't kept. */
function browserStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const keysOf = (store: Store): string[] => {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  return keys;
};

export function keepUnsaved(deliverableId: string, data: unknown, now = Date.now(), store = browserStore()): void {
  if (!store) return;
  const value = JSON.stringify({ data, at: now } satisfies UnsavedEdits);
  try {
    store.setItem(PREFIX + deliverableId, value);
  } catch {
    // Full: make room by forgetting other documents' edits, oldest first, and try once more.
    try {
      const others = keysOf(store)
        .filter((k) => k !== PREFIX + deliverableId)
        .map((k) => ({ k, at: read(store, k)?.at ?? 0 }))
        .sort((a, b) => a.at - b.at);
      for (const { k } of others) store.removeItem(k);
      store.setItem(PREFIX + deliverableId, value);
    } catch {
      /* still no room: this edit isn't kept */
    }
  }
}

function read(store: Store, key: string): UnsavedEdits | null {
  try {
    const parsed = JSON.parse(store.getItem(key) ?? "null") as UnsavedEdits | null;
    return parsed && typeof parsed.at === "number" && parsed.data && typeof parsed.data === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Her unsaved edits to this saved version, if they still fit it: `saved` is the version as saved, and edits
 * of another shape (a document kind that has since changed) or equal to it are dropped instead.
 */
export function readUnsaved(deliverableId: string, saved: unknown, now = Date.now(), store = browserStore()): UnsavedEdits | null {
  if (!store) return null;
  const kept = read(store, PREFIX + deliverableId);
  if (!kept) return null;
  const sameShape = (a: unknown, b: unknown) =>
    typeof b === "object" && b !== null && Object.keys(a as object).sort().join() === Object.keys(b).sort().join();
  if (now - kept.at > KEEP_MS || !sameShape(kept.data, saved) || JSON.stringify(kept.data) === JSON.stringify(saved)) {
    store.removeItem(PREFIX + deliverableId);
    return null;
  }
  return kept;
}

export function dropUnsaved(deliverableId: string, store = browserStore()): void {
  try {
    store?.removeItem(PREFIX + deliverableId);
  } catch {
    /* nothing kept */
  }
}

/** Which saved versions have edits waiting, for the list of documents. */
export function unsavedIds(store = browserStore()): Set<string> {
  if (!store) return new Set();
  try {
    return new Set(keysOf(store).map((k) => k.slice(PREFIX.length)));
  } catch {
    return new Set();
  }
}

/** Signing out on purpose leaves no client details behind in the browser. */
export function dropAllUnsaved(store = browserStore()): void {
  if (!store) return;
  try {
    for (const k of keysOf(store)) store.removeItem(k);
  } catch {
    /* nothing kept */
  }
}
