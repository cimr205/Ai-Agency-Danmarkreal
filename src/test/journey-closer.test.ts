import { describe, expect, it } from "vitest";
import {
  classifyCustomerMessage, decideCloserMove, extractNeeds, firstOutreachMessage, quoteMessage, withOptOutIf, type CloserState,
} from "../../supabase/functions/_shared/journey/closer";

const offer = { id: "o1", name: "Tagrenovering", requiredNeeds: ["location", "timing"], requiresMeeting: true, objectionAnswers: { price: "Prisen dækker materialer og 10 års garanti." } };
const base: CloserState = { stage: "responded", needs: {}, offer, approvedOffers: [{ id: "o1", name: "Tagrenovering" }], hasSentQuote: false, proposedSlots: [] };
const now = new Date("2027-01-04T10:00:00Z");

describe("classifyCustomerMessage", () => {
  it("reads a discount request with its percentage", () => {
    const c = classifyCustomerMessage("Det er lidt for dyrt, kan I give 15 % rabat?", now);
    expect(c.intent).toBe("price_objection");
    expect(c.requestedDiscountPct).toBe(15);
  });
  it("reads a slot choice", () => {
    expect(classifyCustomerMessage("Nr. 2 passer fint", now)).toMatchObject({ intent: "slot_choice", slotChoice: 2 });
  });
  it("treats unsubscribe as opt-out before anything else", () => {
    expect(classifyCustomerMessage("Afmeld mig venligst, for dyrt", now).intent).toBe("opt_out");
  });
  it("schedules a later follow-up for timing objections", () => {
    const c = classifyCustomerMessage("Ikke nu, skriv om 2 måneder", now);
    expect(c.intent).toBe("timing_objection");
    expect(new Date(c.laterDate!).getTime()).toBeGreaterThan(now.getTime() + 50 * 86400_000);
  });
  it("recognises acceptance", () => {
    expect(classifyCustomerMessage("Vi accepterer tilbuddet", now).intent).toBe("accept");
  });
});

describe("extractNeeds", () => {
  it("takes only what the customer wrote", () => {
    const n = extractNeeds("Vi bor i 8000 Aarhus og vil gerne have det lavet i marts. Taget er ca. 140 m2.");
    expect(n.location).toMatch(/8000 Aarhus/);
    expect(n.timing).toMatch(/marts/);
    expect(n.size_m2).toBe("140");
  });
  it("invents nothing from an empty message", () => {
    expect(extractNeeds("Hej, kan I hjælpe?")).toEqual({});
  });
});

describe("decideCloserMove", () => {
  it("asks only for the needs still missing", () => {
    const m = decideCloserMove({ ...base, needs: { location: "8000 Aarhus" } }, "Hej", classifyCustomerMessage("Hej", now));
    expect(m.move).toBe("ask_needs");
    if (m.move === "ask_needs") expect(m.missing).toEqual(["timing"]);
  });
  it("proposes a meeting when needs are known and the offer needs one", () => {
    const m = decideCloserMove({ ...base, stage: "needs_known", needs: { location: "x", timing: "marts" } }, "Lyder godt, hvornår kan I komme?", classifyCustomerMessage("Lyder godt, hvornår kan I komme?", now));
    expect(m.move).toBe("propose_meeting");
  });
  it("books only a slot that was actually proposed", () => {
    const st = { ...base, proposedSlots: ["2027-01-05T08:00:00.000Z", "2027-01-05T10:00:00.000Z"] };
    expect(decideCloserMove(st, "Nr. 2", classifyCustomerMessage("Nr. 2", now))).toEqual({ move: "book_slot", slotIndex: 1 });
    expect(decideCloserMove(st, "Nr. 3", classifyCustomerMessage("Nr. 3", now)).move).not.toBe("book_slot");
  });
  it("negotiates only once a quote is out", () => {
    const msg = "Kan I give 15 % rabat?";
    expect(decideCloserMove({ ...base, hasSentQuote: true, stage: "quote_sent" }, msg, classifyCustomerMessage(msg, now))).toEqual({ move: "negotiate", requestedDiscountPct: 15 });
  });
  it("escalates instead of inventing proof", () => {
    const msg = "Har I referencer?";
    const m = decideCloserMove({ ...base, offer: { ...offer, objectionAnswers: {} } }, msg, classifyCustomerMessage(msg, now));
    expect(m.move).toBe("escalate");
  });
  it("stops on opt-out", () => {
    expect(decideCloserMove(base, "afmeld", classifyCustomerMessage("afmeld", now))).toEqual({ move: "stop" });
  });
  it("a question that carries the needs moves on to booking instead of escalating", () => {
    const msg = "Hej, kan I renovere et badeværelse i 2100 København i april?";
    const st = { ...base, stage: "needs_known", needs: { location: "2100 København", timing: "april" } };
    expect(decideCloserMove(st, msg, classifyCustomerMessage(msg, now)).move).toBe("propose_meeting");
  });
  it("a bare question with nothing actionable still goes to the owner", () => {
    const msg = "Hvad er jeres CVR-nummer?";
    const st = { ...base, stage: "needs_known", needs: { location: "x", timing: "y" } };
    expect(decideCloserMove(st, msg, classifyCustomerMessage(msg, now)).move).toBe("escalate");
  });
  it("escalates when there is no approved offer", () => {
    const m = decideCloserMove({ ...base, offer: null, approvedOffers: [] }, "Hej", classifyCustomerMessage("Hej", now));
    expect(m.move).toBe("escalate");
  });
});

describe("messages", () => {
  it("first outreach follows the playbook and adds the opt-out when required", () => {
    const m = firstOutreachMessage({ opener: "question", cta: "meeting" }, { contactName: "Mette Hansen", companyName: "Tag A/S", offerName: "Tagrenovering", signal: null });
    expect(m.body).toContain("Mette");
    expect(withOptOutIf(m.body, true)).toMatch(/STOP/);
    expect(withOptOutIf(m.body, false)).toBe(m.body);
  });
  it("a revised quote states the counter-offer honestly", () => {
    const m = quoteMessage({ contactName: "Mette", companyName: "Tag A/S", title: "Tag", total: 112500, currency: "DKK", link: "https://x/q/t", revised: { discountPct: 10, requestedPct: 15 } });
    expect(m.body).toContain("10");
    expect(m.body).toContain("https://x/q/t");
  });
});
