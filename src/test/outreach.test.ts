import { describe, expect, it } from "vitest";
import {
  classifyReply, newestPart, nextStepForReply, OPT_OUT_LINE, outreachRefusal, parseOutreachCheck, withOptOut,
} from "../../supabase/functions/_shared/outreach";

describe("parseOutreachCheck", () => {
  it("allows only an explicit allowed answer", () => {
    expect(parseOutreachCheck({ allowed: true, reason: "basis_marketing_consent", basis: "marketing_consent", requires_opt_out: true }))
      .toMatchObject({ allowed: true, requiresOptOut: true });
    expect(parseOutreachCheck({ allowed: "true", reason: "x" }).allowed).toBe(false);
    expect(parseOutreachCheck(null)).toMatchObject({ allowed: false, reason: "check_failed" });
  });

  it("requires an opt-out unless the server says otherwise", () => {
    expect(parseOutreachCheck({ allowed: true, reason: "basis_inbound_inquiry", requires_opt_out: false }).requiresOptOut).toBe(false);
    expect(parseOutreachCheck({ allowed: true, reason: "x" }).requiresOptOut).toBe(true);
  });

  it("explains a refusal with lawful alternatives", () => {
    const text = outreachRefusal(parseOutreachCheck({ allowed: false, reason: "no_marketing_consent", alternatives: ["phone_call_to_business", "letter"] }));
    expect(text).toContain("§ 10");
    expect(text).toContain("telefonopkald");
  });
});

describe("withOptOut", () => {
  it("adds the opt-out line once", () => {
    const once = withOptOut("Hej");
    expect(once.endsWith(OPT_OUT_LINE)).toBe(true);
    expect(withOptOut(once)).toBe(once);
  });
});

describe("classifyReply", () => {
  it("honours stop and unsubscribe with certainty", () => {
    expect(classifyReply("STOP")).toMatchObject({ intent: "unsubscribe", certain: true });
    expect(classifyReply("Venligst afmeld mig")).toMatchObject({ intent: "unsubscribe", certain: true });
    expect(nextStepForReply("unsubscribe")).toBe("withdraw_and_stop");
  });

  it("reads only the newest part of the thread", () => {
    const reply = "Ja, lyder godt, send gerne et tilbud\n\nDen 20. dec. 2026 skrev Firma:\n> svar STOP for at afmelde";
    expect(newestPart(reply)).toBe("Ja, lyder godt, send gerne et tilbud");
    expect(classifyReply(reply).intent).toBe("interested");
  });

  it("recognises auto replies, meetings, objections and questions", () => {
    expect(classifyReply("Automatisk svar: jeg er på ferie indtil 2. januar").intent).toBe("auto_reply");
    expect(classifyReply("Kan vi tage et møde torsdag?").intent).toBe("meeting");
    expect(classifyReply("Det er for dyrt for os").intent).toBe("objection");
    expect(classifyReply("Hvad koster det").intent).toBe("unclear");
    expect(classifyReply("Hvad koster det?").intent).toBe("question");
  });
});
