import { describe, expect, it } from 'vitest';
import {
  fill,
  formatPhoneForDisplay,
  getCommandDisplayState,
  getVerificationStep,
  lastDigits,
  normalizeVerificationNumber,
  phoneVerificationErrorKey,
  type PhoneVerificationRequest,
  type PhoneVerificationState,
} from './phoneVerification';

const request = (overrides: Partial<PhoneVerificationRequest> = {}): PhoneVerificationRequest => ({
  id: 'r1', device_id: 'd1', status: 'pending', phone_e164: '+4520304050', reference: 'AAD-AB12',
  request_expires_at: new Date().toISOString(), code_expires_at: null, attempts_left: 5,
  codes_left: 2, resend_available_at: null, sms_status: 'queued',
  verified_at: null, end_reason: null, created_at: new Date().toISOString(), ...overrides,
});
const state = (overrides: Partial<PhoneVerificationState> = {}): PhoneVerificationState => ({
  configured: true, gateway_online: true, verification_line: '+4511223344', line_label: 'Flexii', can_place_calls: true,
  open_request: null, verified: null, last_request: null, ...overrides,
});

describe('normalizeVerificationNumber', () => {
  it('normalizes Danish numbers to +45 like the database', () => {
    expect(normalizeVerificationNumber('20 30 40 50')).toBe('+4520304050');
    expect(normalizeVerificationNumber('+45 20 30 40 50')).toBe('+4520304050');
    expect(normalizeVerificationNumber('0045 20304050')).toBe('+4520304050');
  });
  it('rejects anything the server would reject', () => {
    expect(normalizeVerificationNumber('1234')).toBeNull();
    expect(normalizeVerificationNumber('not a number')).toBeNull();
    expect(normalizeVerificationNumber('203040501')).toBeNull();
  });
});

describe('getVerificationStep', () => {
  it('follows Telefon parret → SMS sendt → Indtast kode → Nummer verificeret', () => {
    expect(getVerificationStep(state())).toBe('paired');
    expect(getVerificationStep(state({ open_request: request() }))).toBe('sms');
    expect(getVerificationStep(state({ open_request: request({ sms_status: 'sending' }) }))).toBe('sms');
    expect(getVerificationStep(state({ open_request: request({ sms_status: 'sent' }) }))).toBe('code');
    expect(getVerificationStep(state({ verified: request({ status: 'verified' }) }))).toBe('verified');
  });
  it('shows the open request when a verified seller is changing number', () => {
    expect(getVerificationStep(state({ verified: request({ status: 'verified' }), open_request: request({ id: 'r2' }) }))).toBe('sms');
  });
});

describe('getCommandDisplayState', () => {
  it('keeps click, delivery and dialer opening as separate events', () => {
    expect(getCommandDisplayState({ status: 'queued' })).toBe('sent');
    expect(getCommandDisplayState({ status: 'delivered' })).toBe('delivered');
    expect(getCommandDisplayState({ status: 'dialer_opened' })).toBe('dialer_opened');
  });
  it('only reports an answered call for an observed connected event', () => {
    expect(getCommandDisplayState({ status: 'ringing' })).toBe('dialer_opened');
    expect(getCommandDisplayState({ status: 'completed' })).toBe('ended_manual');
    expect(getCommandDisplayState({ status: 'connected' })).toBe('answered');
  });
  it('explains commands stopped by revoked access', () => {
    expect(getCommandDisplayState({ status: 'cancelled', failure_code: 'not_authorized' })).toBe('blocked');
    expect(getCommandDisplayState({ status: 'cancelled', failure_code: 'verification_revoked' })).toBe('blocked');
    expect(getCommandDisplayState({ status: 'expired' })).toBe('expired');
  });
});

describe('helpers', () => {
  it('maps server errors to translation keys', () => {
    expect(phoneVerificationErrorKey({ message: 'phone_verification_required' })).toBe('phone_verification_required');
    expect(phoneVerificationErrorKey(new Error('verification_line_not_configured'))).toBe('verification_line_not_configured');
    expect(phoneVerificationErrorKey({ message: 'Lead not found' })).toBe('lead_not_found');
    expect(phoneVerificationErrorKey({ message: 'sms_gateway_offline' })).toBe('sms_gateway_offline');
    expect(phoneVerificationErrorKey({ message: 'boom' })).toBe('unknown');
  });
  it('formats and fills', () => {
    expect(formatPhoneForDisplay('+4520304050')).toBe('+45 20 30 40 50');
    expect(lastDigits('+4520304050')).toBe('50');
    expect(fill('Ring fra {line} ({x})', { line: '+45••••50' })).toBe('Ring fra +45••••50 ({x})');
  });
});
