import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface MetaFollowupSettings {
  enabled: boolean;
  email_enabled: boolean;
  sms_enabled: boolean;
  email_subject: string;
  email_body: string;
  sms_body: string;
  booking_url: string;
  salesperson_id: string | null;
  service_only: boolean;
}

export interface MetaFollowupStats {
  leads: number;
  answered: number;
  within_minute: number;
  median_seconds: number | null;
  p90_seconds: number | null;
  fast_won: number;
  slow: number;
  slow_won: number;
}

export interface MetaFollowupData {
  settings: MetaFollowupSettings | null;
  people: { user_id: string; name: string; gmail: boolean }[];
  has_sms_number: boolean;
  stats: MetaFollowupStats;
  problems: { channel: 'email' | 'sms'; status: string; reason: string | null; created_at: string; name: string }[];
}

const KEY = ['meta-followup'];

export function useMetaFollowup() {
  return useQuery({
    queryKey: KEY,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_meta_followup');
      if (error) throw error;
      return data as unknown as MetaFollowupData;
    },
  });
}

export function useSaveMetaFollowup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: MetaFollowupSettings) => {
      const { error } = await supabase.rpc('save_meta_followup', { p: { ...settings } });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
