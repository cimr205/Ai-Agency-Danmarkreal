import { describe, expect, it, vi } from "vitest";
import { classifyStatus, renderFollowup, sendDueFollowups, type FollowupJob } from "../../supabase/functions/_shared/speedToLead";
import { duration, reasonKey, winRate } from "@/components/marketing/meta/metaFollowupText";

const job: FollowupJob = {
  id: "1", company_id: "c", channel: "email", address: "mette@kunde.test", name: "Mette Hansen",
  subject: "Tak {name}", body: "Hej {name}\n{booking_url}", booking_url: "https://book.test/x", salesperson_id: "u", sms_from: "+4587654321",
};

const run = async (jobs: FollowupJob[], email = vi.fn().mockResolvedValue({ outcome: "sent", providerId: "p1" }), sms = vi.fn()) => {
  const finished: Record<string, unknown>[] = [];
  const queue = [...jobs];
  const db = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "meta_followup_claim") return { data: queue.splice(0, 1), error: null };
      finished.push(args);
      return { data: null, error: null };
    },
  };
  await sendDueFollowups(db, { email, sms });
  return { email, sms, finished };
};

describe("renderFollowup", () => {
  it("greets by first name and drops a name that is an address or number", () => {
    expect(renderFollowup(job.body, job)).toBe("Hej Mette\nhttps://book.test/x");
    expect(renderFollowup("Hej {name}, tak", { name: "mette@kunde.test", booking_url: "" })).toBe("Hej, tak");
    expect(renderFollowup("Hej {name}, tak", { name: "+4512345678", booking_url: "" })).toBe("Hej, tak");
  });
});

describe("sendDueFollowups", () => {
  it("sends and records the provider id", async () => {
    const { email, finished } = await run([job]);
    expect(email).toHaveBeenCalledWith(job, "mette@kunde.test", "Tak Mette", "Hej Mette\nhttps://book.test/x");
    expect(finished[0]).toMatchObject({ p_outcome: "sent", p_provider_id: "p1" });
  });

  it("never writes a header injected through the lead form", async () => {
    const { email, finished } = await run([{ ...job, address: "a@b.test\r\nBcc: x@y.test" }]);
    expect(email).not.toHaveBeenCalled();
    expect(finished[0]).toMatchObject({ p_outcome: "failed", p_reason: "invalid_email" });
  });

  it("does not retry when the sender crashed", async () => {
    const { finished } = await run([job], vi.fn().mockRejectedValue(new Error("boom")));
    expect(finished[0]).toMatchObject({ p_outcome: "unknown" });
  });

  it("refuses a phone number that is not international", async () => {
    const { sms, finished } = await run([{ ...job, channel: "sms", address: "12345678" }]);
    expect(sms).not.toHaveBeenCalled();
    expect(finished[0]).toMatchObject({ p_outcome: "failed", p_reason: "invalid_phone" });
  });

  it("only retries a clear 'busy'", () => {
    expect(classifyStatus(429, "gmail").outcome).toBe("retry");
    expect(classifyStatus(400, "gmail").outcome).toBe("failed");
    expect(classifyStatus(502, "gmail").outcome).toBe("unknown");
  });
});

describe("followup results", () => {
  it("says nothing about win rate with too few leads", () => {
    expect(winRate(3, 10)).toBeNull();
    expect(winRate(6, 30)).toBe("20 % (6/30)");
    expect(duration(42, { seconds: "sek.", minutes: "min." })).toBe("42 sek.");
    expect(duration(600, { seconds: "sek.", minutes: "min." })).toBe("10 min.");
    expect(reasonKey("unknown", "gmail_no_answer")).toBe("unknown");
    expect(reasonKey("failed", "twilio_refused_400")).toBe("other");
  });
});
