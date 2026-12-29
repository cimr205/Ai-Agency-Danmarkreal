import { supabase } from '@/integrations/supabase/client';
import { translate, type Locale } from '@/lib/i18n';

export type ContactOutcome = 'ok' | 'rate_limited' | 'error';

/** The only way public forms write to contact_submissions (read in Admin → Contacts). */
export async function submitContact(input: { name: string; email: string; phone?: string; message: string }): Promise<ContactOutcome> {
  try {
    const { error } = await supabase.from('contact_submissions').insert({
      name: input.name,
      email: input.email,
      phone: input.phone || null,
      message: input.message,
    });
    if (!error) return 'ok';
    // Raised by the check_contact_rate_limit() trigger.
    return /rate limit exceeded|temporarily unavailable/i.test(error.message) ? 'rate_limited' : 'error';
  } catch {
    return 'error';
  }
}

/** Industry option → translation key. */
export const CONTACT_INDUSTRIES = {
  trades: 'landing.industryTradesTitle',
  appointments: 'landing.industryAppointmentsTitle',
  retail: 'landing.industryRetailTitle',
  advisers: 'landing.industryAdvisersTitle',
  hospitality: 'landing.industryHospitalityTitle',
  other: 'contactPage.industryOther',
} as const;
export type ContactIndustry = keyof typeof CONTACT_INDUSTRIES;

/**
 * contact_submissions has no columns for company, industry or consent, so they
 * go first in the message, in Danish for the people who call back. The consent
 * line quotes the exact text shown, as proof of what was agreed to.
 * RLS rejects messages over 1000 characters; see the test for the longest case.
 */
export function buildContactMessage(input: { company: string; industry: ContactIndustry; need: string; consent: boolean; locale: Locale }): string {
  return [
    `Virksomhed: ${input.company.replace(/\s+/g, ' ')}`,
    `Branche: ${translate('da', CONTACT_INDUSTRIES[input.industry])}`,
    `Markedsføringssamtykke: ${input.consent ? `JA – "${translate(input.locale, 'contactPage.consent')}"` : 'NEJ'}`,
    `Sprog: ${input.locale}`,
    '',
    input.need,
  ].join('\n');
}
