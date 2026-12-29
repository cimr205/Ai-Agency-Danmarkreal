import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { reportError } from '@/lib/sentry';

export function createAppQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    // Central error reporting for every query/mutation in the app. Only the
    // first key segment is sent — later segments hold ids and search terms.
    // Expected failures (validation, 4xx, RLS denials) are dropped in reportError.
    queryCache: new QueryCache({
      onError: (error, query) =>
        reportError(error, { action: 'query', extra: { queryKey: String(query.queryKey[0] ?? '') } }),
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) =>
        reportError(error, {
          action: 'mutation',
          extra: { mutationKey: String(mutation.options.mutationKey?.[0] ?? '') },
        }),
      // The dashboard totals leads, deals, invoices, payments and tasks, so any
      // write can change it. Only a mounted dashboard refetches right away.
      onSuccess: () => { void client.invalidateQueries({ queryKey: ['dashboard-summary'] }); },
    }),
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,      // 5 min — don't refetch fresh data
        gcTime: 10 * 60 * 1000,         // 10 min cache
        refetchOnWindowFocus: false,     // no flicker on tab switch
        retry: 1,                        // fast fail
      },
    },
  });
  return client;
}
