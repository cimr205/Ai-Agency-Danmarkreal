import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import type { MemoryClass } from "@/lib/businessInterview";

export type BusinessFact = Database["public"]["Tables"]["ai_company_memory"]["Row"];

const KEY = ["business-memory"];

export function useBusinessFacts() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: [...KEY, profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("ai_company_memory").select("*").order("memory_key");
      if (error) throw error;
      return data;
    },
  });
}

export function useLatestBusinessAnalysis() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["business-analysis-latest", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("business_analyses").select("id,website,status,created_at")
        .eq("status", "done").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

function useMemoryMutation<T>(fn: (input: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
}

export function useProposeFact() {
  return useMemoryMutation(async (input: { key: string; value: Json; memoryClass: MemoryClass }) => {
    const { error } = await supabase.rpc("propose_business_fact", {
      _key: input.key, _value: input.value, _memory_class: input.memoryClass, _source_type: "interview",
    });
    if (error) throw error;
  });
}

export function useConfirmFacts() {
  return useMemoryMutation(async (ids: string[]) => {
    const { data, error } = await supabase.rpc("confirm_business_facts", { _ids: ids });
    if (error) throw error;
    return data;
  });
}

export function useCorrectFact() {
  return useMemoryMutation(async (input: { id: string; value: Json }) => {
    const { error } = await supabase.rpc("correct_business_fact", { _id: input.id, _value: input.value });
    if (error) throw error;
  });
}

export function useRejectFact() {
  return useMemoryMutation(async (id: string) => {
    const { error } = await supabase.rpc("reject_business_fact", { _id: id });
    if (error) throw error;
  });
}

export function useForgetFact() {
  return useMemoryMutation(async (id: string) => {
    const { error } = await supabase.rpc("forget_business_fact", { _id: id });
    if (error) throw error;
  });
}

export function useImportAnalysisFacts() {
  return useMemoryMutation(async (analysisId: string) => {
    const { data, error } = await supabase.rpc("import_business_analysis_facts", { _analysis_id: analysisId });
    if (error) throw error;
    return data;
  });
}
