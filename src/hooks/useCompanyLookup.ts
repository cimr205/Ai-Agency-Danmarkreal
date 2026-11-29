import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  mergeAutofill,
  parseCompanyQuery,
  searchCompanies,
  toClientFields,
  type ClientFormValues,
  type LookupCompany,
} from '@/lib/companyLookup';

const DEBOUNCE_MS = 400;

/**
 * Searches while the user types. Each term has its own query key, so a slow
 * answer to an older term can never show up as the result for a newer one.
 */
export function useCompanySearch(input: string, enabled = true) {
  const query = parseCompanyQuery(input);
  const term = 'term' in query ? query.term : '';
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    // A complete CVR number needs no debounce: there is nothing left to type.
    const timer = setTimeout(() => setDebounced(term), query.kind === 'cvr' ? 0 : DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [term, query.kind]);

  const isCurrent = term !== '' && debounced === term;
  const { data, error, isFetching } = useQuery({
    queryKey: ['company-lookup', debounced.toLowerCase()],
    queryFn: () => searchCompanies(debounced),
    enabled: enabled && isCurrent,
    staleTime: 10 * 60_000,
    // The server already retries and falls back between sources.
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const active = enabled && isCurrent;
  return {
    query,
    data: active ? data : undefined,
    error: active && !isFetching ? error : null,
    isSearching: enabled && term !== '' && (!isCurrent || isFetching),
  };
}

/** Autofill for a client form that leaves manually typed values alone. */
export function useCompanyAutofill(values: ClientFormValues, onChange: (values: ClientFormValues) => void) {
  const autofilled = useRef<Partial<ClientFormValues>>({});
  return {
    /** Returns the fields that kept the user's own text. */
    apply(company: LookupCompany, overwrite = false) {
      const result = mergeAutofill(values, autofilled.current, toClientFields(company), overwrite);
      autofilled.current = result.autofilled;
      onChange(result.values);
      return result.kept;
    },
    reset() {
      autofilled.current = {};
    },
  };
}
