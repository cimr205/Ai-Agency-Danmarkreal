import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invokeFunction } from "@/lib/functions";
import type { Database } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import type { Connection, GoalType } from "@/lib/growthPlan";

export type GrowthMission = Database["public"]["Tables"]["growth_missions"]["Row"];

async function hasRow(query: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await query;
  if (error) return false;
  return (count ?? 0) > 0;
}

/** Which channels are connected for this tenant (RLS scopes every query). */
export function useConnections() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ["growth-connections", profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async (): Promise<Record<Connection, boolean>> => {
      const [gmail, meta, social, calendar, payments, company] = await Promise.all([
        hasRow(supabase.from("email_accounts").select("id", { count: "exact", head: true }).eq("status", "connected")),
        hasRow(supabase.from("meta_connections").select("id", { count: "exact", head: true }).eq("status", "connected")),
        hasRow(supabase.from("social_accounts").select("id", { count: "exact", head: true }).eq("status", "connected")),
        hasRow(supabase.from("integrations").select("id", { count: "exact", head: true }).eq("provider", "googlecalendar").eq("status", "connected")),
        hasRow(supabase.from("integrations").select("id", { count: "exact", head: true }).eq("provider", "stripe").eq("status", "connected")),
        supabase.from("companies").select("website").eq("id", profile!.company_id!).maybeSingle(),
      ]);
      return { gmail, meta, social, calendar, payments, website: !!company.data?.website };
    },
  });
}

export function useGrowthMissions() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ["growth-missions", profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("growth_missions").select("*").order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return data;
    },
  });
}

export function useCreateMission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; goalType: GoalType; target: number; deadline: Date; budget: number; strategy?: string }) => {
      const { data, error } = await supabase.rpc("create_growth_mission", {
        _title: input.title,
        _goal_type: input.goalType,
        _target_value: input.target,
        _deadline: input.deadline.toISOString(),
        _budget_amount: input.budget,
        _strategy: input.strategy,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["growth-missions"] }),
  });
}

export function useSetMissionStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; status: "active" | "paused" | "stopped" }) => {
      const { data, error } = await supabase.rpc("set_growth_mission_status", { _mission_id: input.id, _status: input.status });
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["growth-missions"] }),
  });
}

export interface MissionScorecard {
  leads_created: number; candidates_seen: number; quotes_sent: number; quotes_accepted: number;
  paid_deals: number; paid_revenue: number; paid_revenue_other?: { currency: string; amount: number }[]; spent: number; currency: string;
  cost_per_lead: number | null; revenue_after_mission_spend: number;
}

export function useMissionScorecard(missionId: string) {
  return useQuery({
    queryKey: ["mission-scorecard", missionId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("mission_scorecard", { _mission_id: missionId });
      if (error) throw error;
      return data as unknown as MissionScorecard;
    },
  });
}

export function useRunMissionResearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (missionId: string) => {
      return invokeFunction<{ kind: string; reason?: string }>("mission-research", {
        body: { action: "run", mission_id: missionId },
      });
    },
    onSuccess: (_d, missionId) => {
      qc.invalidateQueries({ queryKey: ["growth-missions"] });
      qc.invalidateQueries({ queryKey: ["mission-scorecard", missionId] });
    },
  });
}
