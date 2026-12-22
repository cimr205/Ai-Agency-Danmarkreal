import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";

export type ActionCatalogEntry = Database["public"]["Tables"]["ai_action_catalog"]["Row"];
export type ActionPolicy = Database["public"]["Tables"]["ai_action_policies"]["Row"];
export type ActionPolicyRevision = Database["public"]["Tables"]["ai_action_policy_revisions"]["Row"];

export interface GrantPolicyInput {
  actionName: string;
  purpose: string;
  allowedResources?: string[];
  maxAmount?: number | null;
  currency?: string | null;
  maxPerDay?: number | null;
  validUntil?: string | null;
}

export function useActionCatalog() {
  return useQuery({
    queryKey: ["ai-action-catalog"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("ai_action_catalog").select("*").order("category").order("action_name");
      if (error) throw error;
      return data;
    },
  });
}

export function useActionPolicies() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ["ai-action-policies", profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("ai_action_policies").select("*").order("updated_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

export function useActionPolicyRevisions(limit = 30) {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ["ai-action-policy-revisions", profile?.company_id, limit],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("ai_action_policy_revisions").select("*")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw error;
      return data;
    },
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["ai-action-policies"] });
  qc.invalidateQueries({ queryKey: ["ai-action-policy-revisions"] });
}

export function useGrantActionPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: GrantPolicyInput) => {
      const { data, error } = await supabase.rpc("grant_ai_action_policy", {
        _action_name: input.actionName,
        _purpose: input.purpose,
        _allowed_resources: input.allowedResources ?? [],
        _max_amount: input.maxAmount ?? undefined,
        _currency: input.currency ?? undefined,
        _max_per_day: input.maxPerDay ?? undefined,
        _valid_until: input.validUntil ?? undefined,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidate(qc),
  });
}

export function useRevokeActionPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ policyId, reason }: { policyId: string; reason?: string }) => {
      const { data, error } = await supabase.rpc("revoke_ai_action_policy", { _policy_id: policyId, _reason: reason });
      if (error) throw error;
      return data;
    },
    onSuccess: () => invalidate(qc),
  });
}
