import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { invokeFunction } from "@/lib/functions";

type Tables = Database["public"]["Tables"];
export type SalesJourney = Tables["sales_journeys"]["Row"] & { customers: { name: string; email: string | null; record_type: string } | null };
export type JourneyStep = Tables["sales_journey_steps"]["Row"];
export type ControlRoomRequest = Tables["control_room_requests"]["Row"];
export type Meeting = Tables["meetings"]["Row"] & { customers: { name: string } | null };
export type BookingSettings = Tables["booking_settings"]["Row"];
export type AutopilotSettings = Tables["sales_autopilot_settings"]["Row"];
export type GrowthStrategy = Tables["growth_strategies"]["Row"];
export type StrategyExperiment = Tables["strategy_experiments"]["Row"];

// RLS scopes every read to the signed-in member's company.
function useCompanyQuery<T>(key: string, fn: () => Promise<T>, refetchInterval?: number) {
  const { profile } = useAuth();
  return useQuery({ queryKey: [key, profile?.company_id], enabled: !!profile?.company_id, queryFn: fn, refetchInterval });
}

async function rows<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as T;
}

export function useControlRoomRequests(status: "open" | "decided") {
  return useCompanyQuery(`control-room-requests-${status}`, () => {
    const q = supabase.from("control_room_requests").select("*").order("created_at", { ascending: false }).limit(100);
    return rows<ControlRoomRequest[]>(status === "open" ? q.eq("status", "open") : q.neq("status", "open"));
  }, 15_000);
}

export function useSalesJourneys() {
  return useCompanyQuery("sales-journeys", () =>
    rows<SalesJourney[]>(supabase.from("sales_journeys").select("*, customers(name, email, record_type)").order("updated_at", { ascending: false }).limit(200)), 30_000);
}

export function useJourneySteps(journeyId: string | null) {
  return useQuery({
    queryKey: ["journey-steps", journeyId],
    enabled: !!journeyId,
    queryFn: () => rows<JourneyStep[]>(supabase.from("sales_journey_steps").select("*").eq("journey_id", journeyId!).order("created_at")),
  });
}

export function useMeetings() {
  return useCompanyQuery("meetings", () =>
    rows<Meeting[]>(supabase.from("meetings").select("*, customers(name)").gte("ends_at", new Date(Date.now() - 7 * 86400_000).toISOString())
      .order("starts_at").limit(100)), 30_000);
}

export function useBookingSettings() {
  return useCompanyQuery("booking-settings", async () => {
    const { data, error } = await supabase.from("booking_settings").select("*").maybeSingle();
    if (error) throw error;
    return data as BookingSettings | null;
  });
}

export function useAutopilotSettings() {
  return useCompanyQuery("sales-autopilot-settings", async () => {
    const { data, error } = await supabase.from("sales_autopilot_settings").select("*").maybeSingle();
    if (error) throw error;
    return data as AutopilotSettings | null;
  });
}

export function useStrategies() {
  return useCompanyQuery("growth-strategies", async () => {
    const [strategies, experiments] = await Promise.all([
      rows<GrowthStrategy[]>(supabase.from("growth_strategies").select("*").order("version", { ascending: false }).limit(20)),
      rows<StrategyExperiment[]>(supabase.from("strategy_experiments").select("*").order("created_at", { ascending: false }).limit(20)),
    ]);
    return { strategies, experiments };
  });
}

function useRpcMutation<A>(fn: (args: A) => PromiseLike<{ error: unknown }>, invalidate: string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: A) => {
      const { error } = await fn(args);
      if (error) throw error;
    },
    onSuccess: () => invalidate.forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  });
}

const AFTER_DECISION = ["control-room-requests-open", "control-room-requests-decided", "sales-journeys", "meetings"];

export type Decision =
  | { requestId: string; decision: "approved_once" | "rejected" }
  | { requestId: string; decision: "rule_granted"; rule: { max_per_day: number; max_amount?: number | null; currency?: string | null; max_discount_pct?: number | null } }
  | { requestId: string; decision: "corrected"; correction: { key?: string; value: Json } };

export function useDecideRequest() {
  return useRpcMutation((d: Decision) => supabase.rpc("decide_control_room_request", {
    _request_id: d.requestId, _decision: d.decision,
    _rule: d.decision === "rule_granted" ? (d.rule as unknown as Json) : undefined,
    _correction: d.decision === "corrected" ? (d.correction as unknown as Json) : undefined,
  }), AFTER_DECISION);
}

export interface QualifyResult { found: number; qualified: number; added_to_mission: number; in_other_mission: number; skipped: number }

/** Approves leads as qualified, optionally for a mission. Gives no right to contact them. */
export function useQualifyLeads() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { customerIds: string[]; missionId?: string }) => {
      const { data, error } = await supabase.rpc("qualify_leads", { _customer_ids: a.customerIds, _mission_id: a.missionId });
      if (error) throw error;
      return data as unknown as QualifyResult;
    },
    onSuccess: () => ["sales-journeys", "journey-steps", "growth-missions", "mission-scorecard"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  });
}

export type ConsentHow = "in_person" | "phone" | "written" | "form";

export function useRecordConsent() {
  return useRpcMutation((a: { customerId: string; how: ConsentHow; obtainedAt: string; statement: string }) =>
    supabase.rpc("record_customer_consent", { _customer_id: a.customerId, _how: a.how, _obtained_at: a.obtainedAt, _statement: a.statement }),
    ["sales-journeys", "journey-steps"]);
}

export function useCompleteMeeting() {
  return useRpcMutation((a: { meetingId: string; outcome: "held" | "no_show" }) =>
    supabase.rpc("complete_meeting", { _meeting_id: a.meetingId, _outcome: a.outcome }), AFTER_DECISION);
}

export function useCancelMeeting() {
  return useRpcMutation((a: { meetingId: string; reason: string }) =>
    supabase.rpc("cancel_meeting", { _meeting_id: a.meetingId, _reason: a.reason, _by: "owner" }), AFTER_DECISION);
}

export function useSaveBookingSettings() {
  return useRpcMutation((s: Partial<Pick<BookingSettings, "timezone" | "slot_minutes" | "buffer_minutes" | "min_notice_hours" | "max_days_ahead">>) =>
    supabase.rpc("save_booking_settings", { _settings: s as unknown as Json }), ["booking-settings"]);
}

export function useSetAutopilot() {
  return useRpcMutation((a: { paused: boolean; followUpDays?: number; maxFollowUps?: number }) =>
    supabase.rpc("set_sales_autopilot", { _paused: a.paused, _follow_up_days: a.followUpDays, _max_follow_ups: a.maxFollowUps }),
    ["sales-autopilot-settings", "sales-journeys"]);
}

export function useRollbackStrategy() {
  return useRpcMutation((_: void) => supabase.rpc("rollback_strategy", { _key: "sales.playbook" }), ["growth-strategies"]);
}

export type MerchantAccount = Pick<Tables["payment_merchant_accounts"]["Row"], "stripe_account_id" | "status" | "charges_enabled">;

export function useMerchantAccount() {
  return useCompanyQuery("merchant-account", async () => {
    const { data, error } = await supabase.from("payment_merchant_accounts").select("stripe_account_id,status,charges_enabled").maybeSingle();
    if (error) throw error;
    return data as MerchantAccount | null;
  });
}

/** Starts Stripe's hosted onboarding for the company's own connected account. */
export function useConnectStripe() {
  return useMutation({
    mutationFn: async () => {
      const r = await invokeFunction<{ url?: string }>("stripe-connect-onboarding", { body: {} });
      if (!r?.url) throw new Error("No onboarding link");
      return r.url;
    },
  });
}

export function useDisconnectStripe() {
  return useRpcMutation((_: void) => supabase.rpc("disconnect_merchant_account"), ["merchant-account"]);
}
