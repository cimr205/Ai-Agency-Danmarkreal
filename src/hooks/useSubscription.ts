import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { resolveCheckoutCurrency } from '@/lib/currency';
import { invokeFunction } from '@/lib/functions';

export interface SeatMismatch {
  activeUsers: number;
  purchasedSeats: number;
}

export interface SubscriptionState {
  subscribed: boolean;
  status: string;
  trialEndsAt: string | null;
  periodEnd: string | null;
  seatLimit: number;
  seatMismatch: SeatMismatch | null;
  isLoading: boolean;
}

type CheckSubscriptionResponse = {
  subscribed?: boolean;
  status?: string;
  trial_ends_at?: string | null;
  period_end?: string | null;
  seat_limit?: number;
  seat_mismatch?: SeatMismatch | null;
};

const SUBSCRIPTION_KEY = ['subscription-status'] as const;

function toState(data: CheckSubscriptionResponse | undefined): Omit<SubscriptionState, 'isLoading'> {
  return {
    subscribed: data?.subscribed ?? false,
    status: data?.status ?? 'none',
    trialEndsAt: data?.trial_ends_at ?? null,
    periodEnd: data?.period_end ?? null,
    seatLimit: data?.seat_limit ?? 0,
    seatMismatch: data?.seat_mismatch ?? null,
  };
}

/**
 * Subscription status from check-subscription (which asks Stripe). Shared
 * through React Query so every consumer reuses one result for 5 minutes;
 * only pass `{ poll: true }` on screens that must notice changes live
 * (the subscription page). Previously every mount called Stripe and kept
 * calling it every 60s — on the dashboard too.
 */
export function useSubscription(options: { poll?: boolean } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: SUBSCRIPTION_KEY,
    queryFn: () => invokeFunction<CheckSubscriptionResponse>('check-subscription'),
    staleTime: 5 * 60 * 1000,
    refetchInterval: options.poll ? 60_000 : false,
    retry: false,
  });

  const checkSubscription = useCallback(async (body?: Record<string, unknown>) => {
    try {
      const data = await invokeFunction<CheckSubscriptionResponse>('check-subscription', body ? { body } : undefined);
      queryClient.setQueryData(SUBSCRIPTION_KEY, data);
    } catch {
      // Keep the last known status.
    }
  }, [queryClient]);

  // Owner/admin-only — applies a pending seat-count mismatch to the live
  // Stripe subscription. Never happens automatically; the server also
  // re-checks the admin role before touching billing.
  const confirmSeatSync = useCallback(() => checkSubscription({ confirm_seat_sync: true }), [checkSubscription]);

  const state: SubscriptionState = { ...toState(query.data), isLoading: query.isLoading };

  const startCheckout = async (seatLimit?: number) => {
    const localeMatch = window.location.pathname.match(/^\/([a-z]{2})(\/|$)/);
    const locale = localeMatch?.[1] ?? 'da';
    // US → the USD price; everyone else → the DKK price, which Stripe Adaptive
    // Pricing charges in the customer's local currency.
    const currency = await resolveCheckoutCurrency();
    const data = await invokeFunction<{ url?: string }>('create-checkout', {
      body: { seat_limit: seatLimit, currency, locale },
    });
    // Same-tab navigation, not a new tab: create-checkout's success/cancel
    // URLs point back into this app, and the user needs to actually land on
    // that confirmation — opening in a new tab left the original tab (and
    // its subscription state) stale with no indication anything happened.
    if (data?.url) window.location.href = data.url;
    return data;
  };

  const openPortal = async () => {
    const localeMatch = window.location.pathname.match(/^\/([a-z]{2})(\/|$)/);
    const locale = localeMatch?.[1] ?? 'da';
    const data = await invokeFunction<{ url?: string }>('customer-portal', { body: { locale } });
    if (data?.url) window.location.href = data.url;
    return data;
  };

  return { ...state, checkSubscription, confirmSeatSync, startCheckout, openPortal };
}
