import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

const KEY = 'voice-inbound';

/** The workspace's phone numbers and who answers each of them. */
export function useVoiceInbound() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: [KEY, profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const [numbers, settings] = await Promise.all([
        supabase.from('phone_provisions').select('phone_number').order('created_at'),
        supabase.from('voice_inbound_numbers').select('*'),
      ]);
      if (numbers.error) throw numbers.error;
      if (settings.error) throw settings.error;
      return {
        numbers: [...new Set(numbers.data.map((n) => n.phone_number))],
        settings: settings.data,
      };
    },
  });
}

export interface VoiceInboundInput {
  phoneNumber: string;
  agentId: string;
  enabled: boolean;
  transferNumber: string;
  greeting: string;
}

export function useSaveVoiceInbound() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: VoiceInboundInput) => {
      const { data, error } = await supabase.rpc('save_voice_inbound_number', {
        _phone_number: input.phoneNumber,
        _agent_id: input.agentId,
        _enabled: input.enabled,
        _transfer_number: input.transferNumber.trim() || undefined,
        _greeting: input.greeting.trim() || undefined,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}
