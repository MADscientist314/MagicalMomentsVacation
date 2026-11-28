import { describe, expect, it } from "vitest";
import { dropAllUnsaved, dropUnsaved, keepUnsaved, readUnsaved, unsavedIds } from "../src/lib/unsavedEdits";

/** A stand-in for the browser's localStorage, optionally with room for only so many characters. */
function fakeStore(room = Infinity) {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const used = [...map].filter(([key]) => key !== k).reduce((n, [, value]) => n + value.length, 0);
      if (used + v.length > room) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
  };
}

const SAVED = { title: "Buono itinerary", intro: "", days: [{ title: "Day 1", items: [] }], tips: [], verifyNotes: [] };
const EDITED = { ...SAVED, intro: "Thirty minutes of typing" };
const DAY = 24 * 60 * 60_000;

describe("unsaved edits kept in the browser", () => {
  it("brings back what she'd typed when the document is opened again", () => {
    const store = fakeStore();
    keepUnsaved("v8", EDITED, 1_000, store);
    expect(readUnsaved("v8", SAVED, 2_000, store)).toEqual({ data: EDITED, at: 1_000 });
    expect(unsavedIds(store)).toEqual(new Set(["v8"]));
    // Another version has nothing waiting.
    expect(readUnsaved("v7", SAVED, 2_000, store)).toBeNull();
  });

  it("forgets them once they're saved or thrown away", () => {
    const store = fakeStore();
    keepUnsaved("v8", EDITED, 1_000, store);
    dropUnsaved("v8", store);
    expect(readUnsaved("v8", SAVED, 2_000, store)).toBeNull();
    expect(unsavedIds(store).size).toBe(0);
  });

  it("drops edits that match what's saved, are over 30 days old, or no longer fit the document", () => {
    const store = fakeStore();
    keepUnsaved("same", SAVED, 1_000, store);
    keepUnsaved("old", EDITED, 1_000, store);
    keepUnsaved("shape", { title: "x", lineItems: [] }, 1_000, store);
    store.setItem("mmv.unsaved.broken", "{not json");
    expect(readUnsaved("same", SAVED, 2_000, store)).toBeNull();
    expect(readUnsaved("old", SAVED, 1_000 + 31 * DAY, store)).toBeNull();
    expect(readUnsaved("shape", SAVED, 2_000, store)).toBeNull();
    expect(readUnsaved("broken", SAVED, 2_000, store)).toBeNull();
    expect(store.map.has("mmv.unsaved.same")).toBe(false);
  });

  it("makes room for the newest edits when the browser's storage is full", () => {
    const one = JSON.stringify({ data: EDITED, at: 1_000 }).length;
    const store = fakeStore(one * 2 + 10);
    keepUnsaved("a", EDITED, 1_000, store);
    keepUnsaved("b", EDITED, 2_000, store);
    keepUnsaved("c", EDITED, 3_000, store);
    expect(readUnsaved("c", SAVED, 4_000, store)?.at).toBe(3_000);
  });

  it("leaves nothing behind after signing out, and touches no other saved settings", () => {
    const store = fakeStore();
    store.setItem("vv.docPanelWidth", "wide");
    keepUnsaved("a", EDITED, 1_000, store);
    keepUnsaved("b", EDITED, 1_000, store);
    dropAllUnsaved(store);
    expect([...store.map.keys()]).toEqual(["vv.docPanelWidth"]);
  });

  it("does nothing, quietly, where the browser won't store anything", () => {
    expect(() => keepUnsaved("a", EDITED, 1_000, null)).not.toThrow();
    expect(readUnsaved("a", SAVED, 1_000, null)).toBeNull();
    expect(unsavedIds(null).size).toBe(0);
  });
});
