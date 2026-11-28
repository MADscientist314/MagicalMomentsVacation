import { describe, expect, it } from "vitest";
import {
  applyPriceProvenance,
  estimateTotals,
  numbersIn,
  DELIVERABLE_SCHEMAS,
  documentPhotoIds,
  HAS_PICTURES,
  renderDeliverableHtml,
  tidyDeliverable,
  validateDeliverable,
  type Estimate,
  type Extras,
  type Itinerary,
  type Proposal,
} from "../shared/deliverables";

const PROPOSAL: Proposal = {
  title: "Your Walt Disney World options",
  intro: "Three great ways to do your first trip.",
  options: [
    { name: "Pop Century", summary: "Value", highlights: ["Skyliner"], bestFor: "Budget", price: { amount: 4200, note: "7 nights" } },
    { name: "Polynesian", summary: "Deluxe", highlights: ["Monorail"], bestFor: "Splurge", price: { amount: null, note: "" } },
  ],
  recommendation: "Pop Century",
  nextSteps: ["Pick one"],
  verifyNotes: ["Check Skyliner refurb dates"],
};

const ESTIMATE: Estimate = {
  title: "Rivera trip estimate",
  lineItems: [
    { label: "Resort, 7 nights", qty: 1, unitPrice: 2140.5, note: "" },
    { label: "Park tickets", qty: 4, unitPrice: 600, note: "" },
    { label: "Travel insurance", qty: 1, unitPrice: null, note: "" },
  ],
  notes: ["Deposit due at booking"],
  verifyNotes: [],
};

const BRAND = { footer: "As to Disney artwork… © Disney.", signature: "Jillian Jochum\nMagical Moments Vacations" };

describe("validateDeliverable", () => {
  it("accepts a well-formed proposal", () => {
    expect(validateDeliverable("proposal", PROPOSAL)).toEqual({ ok: true, data: PROPOSAL });
  });

  it("takes one to four proposal options, and says so otherwise", () => {
    expect(validateDeliverable("proposal", { ...PROPOSAL, options: [PROPOSAL.options[0]] }).ok).toBe(true);
    expect(validateDeliverable("proposal", { ...PROPOSAL, options: [] })).toEqual({ ok: false, error: "A proposal needs at least one option." });
    const five = Array.from({ length: 5 }, () => PROPOSAL.options[0]);
    expect(validateDeliverable("proposal", { ...PROPOSAL, options: five })).toEqual({ ok: false, error: "A proposal can have up to 4 options." });
  });

  it("says which field to fix", () => {
    const unnamed = { ...PROPOSAL, options: [PROPOSAL.options[0], { ...PROPOSAL.options[1], name: " " }] };
    expect(validateDeliverable("proposal", unnamed)).toEqual({ ok: false, error: "Option 2 needs a name — fill it in or remove the option." });
    expect(validateDeliverable("proposal", { ...PROPOSAL, title: "" })).toEqual({ ok: false, error: "Give the proposal a title." });
    expect(validateDeliverable("proposal", { ...PROPOSAL, intro: "x".repeat(5_001) })).toEqual({
      ok: false,
      error: "The opening note is too long — keep it under 5,000 characters.",
    });
    const day = { title: "Day 1", items: [{ time: "9:00 AM", text: "Rope drop" }, { time: "1:00 PM", text: "" }] };
    expect(validateDeliverable("itinerary", { title: "Trip", intro: "", days: [day], tips: [], verifyNotes: [] })).toEqual({
      ok: false,
      error: "Day 1, activity 2 needs a description — fill it in or remove it.",
    });
    const line = { ...ESTIMATE.lineItems[0], label: "" };
    expect(validateDeliverable("estimate", { ...ESTIMATE, lineItems: [line] })).toEqual({
      ok: false,
      error: "Line 1 needs an item name — fill it in or remove the line.",
    });
  });

  it("rejects the wrong shape", () => {
    expect(validateDeliverable("estimate", { title: "x" }).ok).toBe(false);
    expect(validateDeliverable("estimate", { ...ESTIMATE, lineItems: [{ ...ESTIMATE.lineItems[0], qty: -1 }] }).ok).toBe(false);
    expect(validateDeliverable("itinerary", "nope").ok).toBe(false);
    // The renderer relies on every line having a note (even an empty one).
    const { note: _, ...noNote } = ESTIMATE.lineItems[0];
    expect(validateDeliverable("estimate", { ...ESTIMATE, lineItems: [noNote] }).ok).toBe(false);
    expect(validateDeliverable("estimate", { ...ESTIMATE, lineItems: [{ ...ESTIMATE.lineItems[0], unit: 4 }] }).ok).toBe(false);
  });
});

describe("tidyDeliverable", () => {
  it("drops what an edit left empty, so it can be saved", () => {
    const emptyOption = { name: "", summary: "", highlights: [""], bestFor: "", price: { amount: null, note: "" } };
    const edited = { ...PROPOSAL, options: [PROPOSAL.options[0], emptyOption], nextSteps: ["Pick one", "", "  "] };
    const tidy = tidyDeliverable("proposal", edited) as Proposal;
    expect(tidy.options).toEqual([PROPOSAL.options[0]]);
    expect(tidy.nextSteps).toEqual(["Pick one"]);
    expect(validateDeliverable("proposal", tidy).ok).toBe(true);
  });

  it("drops blank activities and empty days, but keeps half-filled ones for the check to flag", () => {
    const itinerary: Itinerary = {
      title: "Trip",
      intro: "",
      days: [
        { title: "Day 1", items: [{ time: null, text: "Swim" }, { time: null, text: " " }] },
        { title: "", items: [] },
        { title: "Day 3", items: [{ time: "2:00 PM", text: "" }] },
      ],
      tips: [""],
      verifyNotes: [],
    };
    const tidy = tidyDeliverable("itinerary", itinerary) as Itinerary;
    expect(tidy.days.map((d) => d.title)).toEqual(["Day 1", "Day 3"]);
    expect(tidy.days[0].items).toEqual([{ time: null, text: "Swim" }]);
    expect(tidy.tips).toEqual([]);
    expect(validateDeliverable("itinerary", tidy)).toEqual({ ok: false, error: "Day 2, activity 1 needs a description — fill it in or remove it." });
  });

  it("leaves a complete document exactly as it was", () => {
    expect(tidyDeliverable("proposal", PROPOSAL)).toEqual(PROPOSAL);
    expect(tidyDeliverable("estimate", ESTIMATE)).toEqual(ESTIMATE);
  });
});

describe("estimateTotals", () => {
  it("adds up priced lines and lists the ones still missing a price", () => {
    expect(estimateTotals(ESTIMATE)).toEqual({ total: 4540.5, missing: ["Travel insurance"] });
  });
});

describe("price safety", () => {
  it("reads numbers the way people write prices", () => {
    expect(numbersIn("$2,140.50 for 3 nights, or 4200")).toEqual([2140.5, 3, 4200]);
  });

  it("keeps prices Jillian gave and blanks any she didn't", () => {
    const allowed = new Set(numbersIn("Pop is $4,200 for the week"));
    const checked = applyPriceProvenance("proposal", { ...PROPOSAL, options: [PROPOSAL.options[0], { ...PROPOSAL.options[1], price: { amount: 9999, note: "" } }] }, allowed) as Proposal;
    expect(checked.options.map((o) => o.price.amount)).toEqual([4200, null]);
  });

  it("does the same for estimate lines", () => {
    const checked = applyPriceProvenance("estimate", ESTIMATE, new Set([600])) as Estimate;
    expect(checked.lineItems.map((l) => l.unitPrice)).toEqual([null, 600, null]);
  });
});

describe("renderDeliverableHtml", () => {
  it("escapes anything that looks like code", () => {
    const html = renderDeliverableHtml("proposal", { ...PROPOSAL, intro: "<script>alert(1)</script>" }, { ...BRAND, mode: "client" });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("shows what an estimate line counts, e.g. 4 nights", () => {
    const est: Estimate = { ...ESTIMATE, lineItems: [{ label: "Hard Rock Hotel", qty: 4, unit: "nights", unitPrice: 400, note: "" }] };
    const html = renderDeliverableHtml("estimate", est, { ...BRAND, mode: "client" });
    expect(html).toContain(">4 nights<");
    expect(html).toContain("$1,600.00");
  });

  it("still renders older estimate lines that have no unit", () => {
    const html = renderDeliverableHtml("estimate", ESTIMATE, { ...BRAND, mode: "client" });
    expect(html).toContain(">4<");
  });

  it("includes her signature and the legal footer", () => {
    const html = renderDeliverableHtml("proposal", PROPOSAL, { ...BRAND, mode: "client" });
    expect(html).toContain("Magical Moments Vacations");
    expect(html).toContain("© Disney.");
  });

  it("lays out a one-option proposal as a single wide card", () => {
    const one = { ...PROPOSAL, options: [PROPOSAL.options[0]], recommendation: "Close to the parks, easy on the budget." };
    const html = renderDeliverableHtml("proposal", one, { ...BRAND, mode: "client" });
    expect(html).toContain('class="options single"');
    expect(html).toContain("Why it's a great fit");
    expect(html).not.toContain("My recommendation");
    expect(renderDeliverableHtml("proposal", PROPOSAL, { ...BRAND, mode: "client" })).toContain("My recommendation");
  });

  it("shows 'Add price' where a price is missing", () => {
    expect(renderDeliverableHtml("proposal", PROPOSAL, { ...BRAND, mode: "client" })).toContain("Add price");
  });

  it("keeps internal notes out of the client copy but shows them for review", () => {
    expect(renderDeliverableHtml("proposal", PROPOSAL, { ...BRAND, mode: "client" })).not.toContain("Check Skyliner");
    expect(renderDeliverableHtml("proposal", PROPOSAL, { ...BRAND, mode: "review" })).toContain("Check Skyliner");
  });

  it("shows the estimate total in dollars", () => {
    expect(renderDeliverableHtml("estimate", ESTIMATE, { ...BRAND, mode: "client" })).toContain("$4,540.50");
  });

  it("renders an itinerary day by day", () => {
    const html = renderDeliverableHtml(
      "itinerary",
      { title: "Rivera itinerary", intro: "", days: [{ title: "Day 1 — Arrival", items: [{ time: "3:00 PM", text: "Check in" }] }], tips: [], verifyNotes: [] },
      { ...BRAND, mode: "client" },
    );
    expect(html).toContain("Day 1 — Arrival");
    expect(html).toContain("3:00 PM");
  });

  it("gives a long time label its own line, so it never runs into the activity (Nov 15 review)", () => {
    const html = renderDeliverableHtml(
      "itinerary",
      {
        title: "Rivera itinerary",
        intro: "",
        days: [
          {
            title: "Day 3 — Mickey's Very Merry Christmas Party at Magic Kingdom",
            items: [
              { time: "9:00 AM", text: "Rope drop" },
              { time: "Mickey's Very Merry Christmas Party:", text: "Parade at 8:30" },
              { time: null, text: "Rest at the hotel" },
            ],
          },
        ],
        tips: [],
        verifyNotes: [],
      },
      { ...BRAND, mode: "client" },
    );
    expect(html).toContain(`<ul class="items timed">`);
    expect(html).toContain(`<li><span class="time">9:00 AM</span><span class="text">Rope drop</span></li>`);
    expect(html).toContain(
      `<li class="long-time"><span class="time">Mickey&#39;s Very Merry Christmas Party</span><span class="text">Parade at 8:30</span></li>`,
    );
    // No time of its own, in a day that uses times: it lines up with the other activities.
    expect(html).toContain(`<li><span class="text">Rest at the hotel</span></li>`);
  });

  it("lines every activity up, whatever its time looks like", () => {
    const itinerary = (days: Itinerary["days"]) =>
      renderDeliverableHtml("itinerary", { title: "T", intro: "", days, tips: [], verifyNotes: [] }, { ...BRAND, mode: "client" });
    // A phrase for a time ("After the fireworks") widens the time column for the whole itinerary, clock times too.
    const mixed = itinerary([
      { title: "Day 1", items: [{ time: "After the fireworks", text: "Walk back" }, { time: "8:30 PM", text: "Fireworks" }] },
      { title: "Day 2", items: [{ time: "Early afternoon", text: "Pool" }, { time: null, text: "Dinner" }] },
      { title: "Day 3", items: [{ time: "9:00 AM", text: "Breakfast" }] },
      { title: "Day 4", items: [{ time: null, text: "Fly home" }, { time: "  ", text: "Unpack" }] },
    ]);
    expect(mixed.match(/<ul class="items timed wide">/g)).toHaveLength(3);
    expect(mixed).toContain(`<li><span class="time">After the fireworks</span><span class="text">Walk back</span></li>`);
    expect(mixed).toContain(`<li><span class="time">Early afternoon</span><span class="text">Pool</span></li>`);
    expect(mixed).toContain(`<li><span class="text">Dinner</span></li>`);
    // A day with no times at all stays a plain list.
    expect(mixed).toContain(`<ul class="items"><li>Fly home</li><li>Unpack</li></ul>`);
    // Clock times only: the narrow column.
    const clock = itinerary([{ title: "Day 1", items: [{ time: "9:00 AM", text: "Breakfast" }, { time: "10:30 PM", text: "Bed" }] }]);
    expect(clock).toContain(`<ul class="items timed">`);
    expect(clock).not.toContain("timed wide");
  });

  it("says who it's from at the top", () => {
    const html = renderDeliverableHtml("itinerary", { title: "T", intro: "", days: [], tips: [], verifyNotes: [] }, { ...BRAND, mode: "client" });
    expect(html).toContain(`<div class="brand">Jillian with Magical Moments Vacations</div>`);
  });
});

describe("pictures in an itinerary", () => {
  const PHOTO = "0b8f6f2e-3c1d-4c7a-9a39-5d2f1e6a7b8c";
  const DAY_PHOTO = "1c9a7a3f-4d2e-4d8b-8b4a-6e3a2f7b8c9d";
  const TRIP: Itinerary = {
    title: "Your Disney week",
    intro: "Here's the plan.",
    coverPhoto: PHOTO,
    days: [
      { title: "Day 1 — Pool day", items: [{ time: null, text: "Swim" }], photo: DAY_PHOTO },
      { title: "Day 2 — Magic Kingdom", items: [{ time: "9 AM", text: "Rope drop" }] },
    ],
    tips: [],
    verifyNotes: [],
  };
  const brand = { footer: "Legal", signature: "Jillian", mode: "client" as const };

  it("accepts picture ids on the cover and days, and nothing else there", () => {
    expect(validateDeliverable("itinerary", TRIP).ok).toBe(true);
    expect(validateDeliverable("itinerary", { ...TRIP, coverPhoto: "javascript:alert(1)" }).ok).toBe(false);
    expect(validateDeliverable("itinerary", { ...TRIP, days: [{ ...TRIP.days[0], photo: "<img>" }] }).ok).toBe(false);
  });

  it("puts the pictures in the page when they've been loaded, and skips the rest", () => {
    const html = renderDeliverableHtml("itinerary", TRIP, { ...brand, photos: { [PHOTO]: "data:image/jpeg;base64,AAAA" } });
    expect(html).toContain('<figure class="cover"><img src="data:image/jpeg;base64,AAAA" alt=""></figure>');
    expect(html).not.toContain(DAY_PHOTO);
    expect(renderDeliverableHtml("itinerary", TRIP, brand)).not.toContain("<figure");
  });

  it("only takes data: images, so a document can't load anything from elsewhere", () => {
    const html = renderDeliverableHtml("itinerary", TRIP, {
      ...brand,
      photos: { [PHOTO]: "https://example.com/x.jpg", [DAY_PHOTO]: "data:image/png;base64,BBBB" },
    });
    expect(html).not.toContain("example.com");
    expect(html).toContain('<img class="day-photo" src="data:image/png;base64,BBBB" alt="">');
  });

  it("never asks Claude for picture ids", () => {
    expect(JSON.stringify(DELIVERABLE_SCHEMAS.itinerary)).not.toContain("photo");
  });
});

describe("pictures in a proposal", () => {
  const COVER = "2d0b8b4a-5e3f-4e9c-9c5b-7f4b3a8c9d0e";
  const OPTION = "3e1c9c5b-6f4a-4fad-8d6c-8a5c4b9d0e1f";
  const WITH_PICTURES: Proposal = {
    ...PROPOSAL,
    coverPhoto: COVER,
    options: [{ ...PROPOSAL.options[0], photo: OPTION }, PROPOSAL.options[1]],
  };
  const brand = { footer: "Legal", signature: "Jillian", mode: "client" as const };

  it("accepts picture ids on the cover and options only", () => {
    expect(validateDeliverable("proposal", WITH_PICTURES).ok).toBe(true);
    expect(validateDeliverable("proposal", { ...WITH_PICTURES, coverPhoto: "nope" }).ok).toBe(false);
    expect(documentPhotoIds("proposal", WITH_PICTURES)).toEqual([COVER, OPTION]);
    expect(documentPhotoIds("estimate", { title: "x", lineItems: [], notes: [], verifyNotes: [] })).toEqual([]);
  });

  it("shows the cover and each option's picture", () => {
    const html = renderDeliverableHtml("proposal", WITH_PICTURES, {
      ...brand,
      photos: { [COVER]: "data:image/jpeg;base64,CCCC", [OPTION]: "data:image/jpeg;base64,DDDD" },
    });
    expect(html).toContain('<figure class="cover"><img src="data:image/jpeg;base64,CCCC" alt=""></figure>');
    expect(html).toContain('<img class="option-photo" src="data:image/jpeg;base64,DDDD" alt="">');
  });

  it("never asks Claude for picture ids", () => {
    expect(JSON.stringify(DELIVERABLE_SCHEMAS.proposal)).not.toContain("photo");
  });
});

describe("extras (packing list and the like)", () => {
  const EXTRAS: Extras = {
    title: "Packing list for the Rivera family",
    intro: "Everything that isn't a day of the trip.",
    sections: [
      { heading: "Packing list", checklist: ["Sunscreen", "Ponchos <for rain>"] },
      { heading: "Apps to download", checklist: ["The park's official app"] },
    ],
    verifyNotes: ["Check the bag size rule"],
  };
  const brand = { ...BRAND, mode: "client" as const };

  it("validates, and says which section to fix", () => {
    expect(validateDeliverable("extras", EXTRAS)).toEqual({ ok: true, data: EXTRAS });
    expect(validateDeliverable("extras", { ...EXTRAS, sections: [] })).toEqual({ ok: false, error: "Extras need at least one section." });
    const unnamed = { ...EXTRAS, sections: [EXTRAS.sections[0], { heading: " ", checklist: ["Hats"] }] };
    expect(validateDeliverable("extras", unnamed)).toEqual({ ok: false, error: "Section 2 needs a heading — fill it in or remove the section." });
  });

  it("drops blank lines and empty sections before checking", () => {
    const messy = { ...EXTRAS, sections: [{ heading: "Packing list", checklist: ["Hats", "", "  "] }, { heading: "", checklist: [""] }] };
    expect(tidyDeliverable("extras", messy)).toEqual({ ...EXTRAS, sections: [{ heading: "Packing list", checklist: ["Hats"] }] });
  });

  it("renders each section as a checklist, escaped, with no pictures and no notes in the client copy", () => {
    const html = renderDeliverableHtml("extras", EXTRAS, brand);
    expect(html).toContain('<ul class="checklist">');
    expect(html).toContain("Ponchos &lt;for rain&gt;");
    expect(html).toContain("<h2>Apps to download</h2>");
    expect(html).not.toContain("Check the bag size rule");
    expect(renderDeliverableHtml("extras", EXTRAS, { ...brand, mode: "review" })).toContain("Check the bag size rule");
    expect(HAS_PICTURES("extras")).toBe(false);
    expect(documentPhotoIds("extras", EXTRAS)).toEqual([]);
    expect(JSON.stringify(DELIVERABLE_SCHEMAS.extras)).toContain("checklist");
  });
});

describe("pictures across versions (John, Nov 17)", () => {
  it("keeps the cover, options by name and days by title or place", async () => {
    const { carryPictures } = await import("../shared/deliverables");
    const prev = {
      title: "t", intro: "", recommendation: "", nextSteps: [], verifyNotes: [], coverPhoto: "img-cover",
      options: [
        { name: "Portofino Bay", summary: "", highlights: [], bestFor: "", price: { amount: 1, note: "" }, photo: "img-port" },
        { name: "Hard Rock", summary: "", highlights: [], bestFor: "", price: { amount: 1, note: "" }, photo: "img-hr" },
      ],
    } as Proposal;
    const next = { ...prev, coverPhoto: undefined, options: [
      { name: "Hard Rock Hotel", summary: "", highlights: [], bestFor: "", price: { amount: 2, note: "" } },
      { name: "portofino bay", summary: "", highlights: [], bestFor: "", price: { amount: 2, note: "" } },
    ] } as unknown as Proposal;
    const kept = carryPictures("proposal", prev, next);
    expect(kept.coverPhoto).toBe("img-cover");
    expect(kept.options.map((o) => o.photo)).toEqual([undefined, "img-port"]);

    const plan = (titles: string[], photos: (string | undefined)[]) => ({ title: "p", intro: "", tips: [], verifyNotes: [], days: titles.map((title, i) => ({ title, items: [], ...(photos[i] ? { photo: photos[i] } : {}) })) });
    const before = plan(["Day 1 — Arrival", "Day 2 — Magic Kingdom", "Day 3 — Pool day"], ["a", "b", "c"]);
    const after = carryPictures("itinerary", before, plan(["Day 1 — Arrival and swim", "Day 2 — Pool day", "Day 3 — Epcot", "Day 4 — Home"], []));
    expect(after.days.map((d) => d.photo)).toEqual(["a", "c", undefined, undefined]);
    expect(carryPictures("estimate", before as never, { title: "e" } as never)).toEqual({ title: "e" });
  });
});
