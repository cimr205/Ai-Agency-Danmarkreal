import { normalizePhoneNumber } from '@/lib/deviceDialer';

export type VerificationStatus =
  | 'pending'
  | 'verified'
  | 'cancelled'
  | 'expired'
  | 'failed'
  | 'revoked';

export interface PhoneVerificationRequest {
  id: string;
  device_id: string;
  status: VerificationStatus;
  phone_e164: string;
  reference: string;
  request_expires_at: string;
  code_expires_at: string | null;
  attempts_left: number;
  codes_left: number;
  resend_available_at: string | null;
  sms_status: 'queued' | 'sending' | 'sent' | 'failed' | 'expired' | 'cancelled' | null;
  verified_at: string | null;
  end_reason: string | null;
  created_at: string;
}

export interface PhoneVerificationState {
  configured: boolean;
  gateway_online: boolean;
  verification_line: string | null;
  line_label: string;
  can_place_calls: boolean;
  open_request: PhoneVerificationRequest | null;
  verified: PhoneVerificationRequest | null;
  last_request: PhoneVerificationRequest | null;
}

export type VerificationStep = 'paired' | 'sms' | 'code' | 'verified';

export const VERIFICATION_STEPS: VerificationStep[] = ['paired', 'sms', 'code', 'verified'];

/** Which step of "Telefon parret → SMS sendt → Indtast kode → Nummer verificeret" the seller is on. */
export function getVerificationStep(state: PhoneVerificationState | null | undefined): VerificationStep {
  const open = state?.open_request;
  if (open?.sms_status === 'sent') return 'code';
  if (open) return 'sms';
  if (state?.verified) return 'verified';
  return 'paired';
}

/**
 * Danish-first normalization matching public.normalize_phone_number():
 * 8 digits → +45, 00-prefix → +, already international stays. Returns null
 * for anything the server would reject.
 */
export function normalizeVerificationNumber(input: string): string | null {
  const digits = input.replace(/[^0-9+]/g, '');
  if (/^\+[0-9]{8,15}$/.test(digits)) return digits;
  if (/^00[0-9]{8,15}$/.test(digits)) return `+${digits.slice(2)}`;
  if (/^[0-9]{8}$/.test(digits)) return `+45${digits}`;
  return null;
}

export function formatPhoneForDisplay(e164: string | null | undefined): string {
  if (!e164) return '';
  const match = /^\+45(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  return match ? `+45 ${match[1]} ${match[2]} ${match[3]} ${match[4]}` : e164;
}

export function lastDigits(e164: string | null | undefined, count = 2): string {
  const digits = normalizePhoneNumber(e164 ?? '').replace(/\D/g, '');
  return digits.slice(-count);
}

const KNOWN_ERRORS = [
  'verification_line_not_configured',
  'sms_gateway_offline',
  'resend_too_soon',
  'invalid_phone_number',
  'too_many_requests',
  'device_not_paired',
  'calling_not_permitted',
  'phone_verification_required',
  'phone_offline',
  'verification_request_not_open',
  'lead_has_no_valid_phone',
  'lead_required',
  'too_many_codes',
  'verification_not_configured',
  'not_authorized',
] as const;

export type PhoneVerificationErrorKey = (typeof KNOWN_ERRORS)[number] | 'lead_not_found' | 'unknown';

/** Maps a server error (RPC or edge function) to a translation key suffix. */
export function phoneVerificationErrorKey(error: unknown): PhoneVerificationErrorKey {
  const message = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : typeof error === 'string' ? error : '';
  const known = KNOWN_ERRORS.find((key) => message === key || message.includes(key));
  if (known) return known;
  if (/lead not found/i.test(message)) return 'lead_not_found';
  if (/not authorized/i.test(message)) return 'not_authorized';
  return 'unknown';
}

export type CommandDisplayState =
  | 'sent'
  | 'delivered'
  | 'dialer_opened'
  | 'answered'
  | 'ended_manual'
  | 'ended'
  | 'declined'
  | 'expired'
  | 'blocked'
  | 'failed';

/**
 * Honest desktop status for a call command. "answered" is only shown when a
 * device that can observe the carrier call reported it; a browser companion
 * never can.
 */
export function getCommandDisplayState(command: {
  status: string;
  failure_code?: string | null;
}): CommandDisplayState {
  switch (command.status) {
    case 'queued':
      return 'sent';
    case 'delivered':
    case 'acknowledged':
    case 'awaiting_confirmation':
      return 'delivered';
    case 'dialer_opened':
    case 'ringing':
      return 'dialer_opened';
    case 'connected':
      return 'answered';
    case 'completed':
      return 'ended_manual';
    case 'rejected':
      return 'declined';
    case 'expired':
      return 'expired';
    case 'cancelled':
      return command.failure_code && /authori|revoked|device_revoked/.test(command.failure_code) ? 'blocked' : 'ended';
    default:
      return 'failed';
  }
}

export function isCommandFinal(status: string): boolean {
  return ['completed', 'failed', 'rejected', 'cancelled', 'expired'].includes(status);
}

/** Fills `{name}` placeholders in a translated string. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}
