import { useQuery } from '@tanstack/react-query';
import { lookupQuery } from '@/hooks/useCompanyLookup';
import { adProtectionFromLookup, adProtectionLookup, type AdProtection, type AdProtectionLead } from '@/lib/advertisingProtection';

/**
 * Looks the lead's company up in the CVR register while `check` is true. With
 * `check` false it only uses an answer that is already cached, so a long list
 * never sends one lookup per row.
 */
export function useAdvertisingProtection(lead: AdProtectionLead | null | undefined, check: boolean): AdProtection | null {
  const lookup = lead ? adProtectionLookup(lead) : null;
  const query = useQuery({
    ...lookupQuery(lookup?.term ?? ''),
    enabled: check && lookup !== null,
  });

  if (!lead) return null;
  if (!lookup) return { state: 'unknown', reason: 'no_company' };
  if (query.data) return adProtectionFromLookup(lead, lookup, query.data);
  if (query.error) return { state: 'unknown', reason: 'lookup_failed' };
  return check ? { state: 'checking' } : null;
}
