import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { invokeFunction } from '@/lib/functions';
import type { PhoneVerificationRequest, PhoneVerificationState } from '@/lib/phoneVerification';

const STATUS_KEY = 'phone-verification-status';
const CALLING_LINE_KEY = 'phone-calling-line';

export interface CallingLine {
  can_place_calls: boolean;
  line: {
    device_id: string;
    device_name: string;
    device_online: boolean;
    phone_masked: string;
    verified_at: string;
  } | null;
}

export interface CompanyPhoneVerification {
  id: string;
  user_id: string;
  seller_name: string | null;
  device_name: string | null;
  phone_masked: string;
  status: string;
  verified_at: string | null;
  created_at: string;
}

export interface VerificationActivityRequest {
  id: string;
  reference: string;
  phone_masked: string;
  company_name: string;
  seller_name: string | null;
  status: string;
  sms_status: string | null;
  sms_error: string | null;
  end_reason: string | null;
  created_at: string;
}

export interface SmsGateway {
  id: string;
  display_name: string;
  app_version: string | null;
  last_seen_at: string | null;
  online: boolean;
  created_at: string;
}

export interface VerificationActivity {
  verification_line: string | null;
  line_label: string;
  gateways: SmsGateway[];
  sms_last_24h: { sent: number; failed: number; waiting: number };
  requests: VerificationActivityRequest[];
}

export type RedeemResult =
  | { result: 'verified'; verification: PhoneVerificationRequest }
  | { result: 'invalid'; attempts_left: number }
  | { result: 'locked' | 'expired' | 'no_code' | 'not_found' | 'wrong_session' }
  | { result: 'not_open'; status?: string };

export function usePhoneVerificationStatus(deviceId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: [STATUS_KEY, deviceId ?? null],
    enabled: enabled && Boolean(deviceId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_phone_verification_status', { p_device_id: deviceId as string });
      if (error) throw error;
      return data as unknown as PhoneVerificationState;
    },
    refetchInterval: 4_000,
    staleTime: 1_000,
  });
}

export function useMyCallingLine(enabled = true) {
  return useQuery({
    queryKey: [CALLING_LINE_KEY],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_my_calling_line');
      if (error) throw error;
      return data as unknown as CallingLine;
    },
    refetchInterval: 10_000,
    staleTime: 3_000,
  });
}

function useInvalidateVerification() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [STATUS_KEY] });
    void queryClient.invalidateQueries({ queryKey: [CALLING_LINE_KEY] });
    void queryClient.invalidateQueries({ queryKey: ['company-phone-verifications'] });
  };
}

/** Creates the request and queues the SMS code on the Flexii gateway phone. */
export function useCreatePhoneVerificationRequest() {
  const invalidate = useInvalidateVerification();
  return useMutation({
    mutationFn: async (input: { deviceId: string; phoneNumber: string }) =>
      invokeFunction<{ request: PhoneVerificationRequest; verification_line: string }>('phone-verification', {
        body: { action: 'start', device_id: input.deviceId, phone_number: input.phoneNumber },
      }),
    onSuccess: invalidate,
  });
}

export function useResendVerificationCode() {
  const invalidate = useInvalidateVerification();
  return useMutation({
    mutationFn: async (requestId: string) =>
      invokeFunction<{ request: PhoneVerificationRequest }>('phone-verification', {
        body: { action: 'resend', request_id: requestId },
      }),
    onSuccess: invalidate,
  });
}

export function useCancelPhoneVerificationRequest() {
  const invalidate = useInvalidateVerification();
  return useMutation({
    mutationFn: async (requestId: string) => {
      const { data, error } = await supabase.rpc('cancel_phone_verification_request', { p_request_id: requestId });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
}

export function useRedeemVerificationCode() {
  const invalidate = useInvalidateVerification();
  return useMutation({
    mutationFn: async (input: { requestId: string; code: string }) =>
      invokeFunction<RedeemResult>('phone-verification', {
        body: { action: 'redeem_code', request_id: input.requestId, code: input.code },
      }),
    onSuccess: invalidate,
  });
}

export function useRevokePhoneNumberVerification() {
  const invalidate = useInvalidateVerification();
  return useMutation({
    mutationFn: async (verificationId: string) => {
      const { data, error } = await supabase.rpc('revoke_phone_number_verification', { p_verification_id: verificationId });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
}

export function useCompanyPhoneVerifications(enabled = true) {
  return useQuery({
    queryKey: ['company-phone-verifications'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('list_company_phone_verifications');
      if (error) throw error;
      return (data ?? []) as unknown as CompanyPhoneVerification[];
    },
    staleTime: 10_000,
  });
}

// ── Platform operator (Flexii SMS gateway setup and monitoring) ───────────

export function useIsPhoneVerificationOperator(enabled = true) {
  return useQuery({
    queryKey: ['phone-verification-operator'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('current_user_is_phone_verification_operator');
      if (error) throw error;
      return Boolean(data);
    },
    staleTime: 60_000,
  });
}

export function usePhoneVerificationActivity(enabled = true) {
  return useQuery({
    queryKey: ['phone-verification-activity'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('list_phone_verification_activity');
      if (error) throw error;
      return data as unknown as VerificationActivity;
    },
    refetchInterval: 10_000,
  });
}

export function useCreateSmsGatewayPairing() {
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('create_sms_gateway_pairing');
      if (error) throw error;
      return data as unknown as { pairing_code: string; expires_at: string };
    },
  });
}

export function useRevokeSmsGateway() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (gatewayId: string) => {
      const { data, error } = await supabase.rpc('revoke_sms_gateway', { p_gateway_id: gatewayId });
      if (error) throw error;
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['phone-verification-activity'] }),
  });
}

export function useSetVerificationLine() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { phoneNumber: string; label: string }) => {
      const { data, error } = await supabase.rpc('set_phone_verification_line', {
        p_phone_number: input.phoneNumber,
        p_label: input.label,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['phone-verification-activity'] }),
  });
}

// ── Call commands ──────────────────────────────────────────────────────────

export interface PhoneCallCommandState {
  id: string;
  status: string;
  failure_code: string | null;
  dialer_opened_at: string | null;
  connected_at: string | null;
  expires_at: string;
}

export function usePhoneCallCommand(commandId: string | null | undefined) {
  return useQuery({
    queryKey: ['phone-call-command', commandId ?? null],
    enabled: Boolean(commandId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('phone_call_commands')
        .select('id,status,failure_code,dialer_opened_at,connected_at,expires_at')
        .eq('id', commandId as string)
        .maybeSingle();
      if (error) throw error;
      return data as PhoneCallCommandState | null;
    },
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && ['completed', 'failed', 'rejected', 'cancelled', 'expired'].includes(status) ? false : 2_000;
    },
  });
}

export function useAuthorizeDirectLeadCall() {
  return useMutation({
    mutationFn: async (leadId: string) => {
      const { data, error } = await supabase.rpc('authorize_direct_lead_call', { p_lead_id: leadId });
      if (error) throw error;
      return data as unknown as { command_id: string; phone: string; verified_line_masked: string };
    },
  });
}

/** A CRM contact opened from elsewhere (?lead=<id>) that is not in the lead queue. */
export function useCallTarget(customerId: string | null) {
  return useQuery({
    queryKey: ['call-target', customerId],
    enabled: Boolean(customerId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('customers')
        .select('id,name,company_name,email,phone,notes')
        .eq('id', customerId as string)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });
}
