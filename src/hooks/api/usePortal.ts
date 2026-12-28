import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { invokeFunction } from '@/lib/functions';
import type { Tables } from '@/integrations/supabase/types';
import { allRows, type PortalListing } from '@/lib/portal';

/** What visitors can see: published companies and their listed, approved offers. */
export function usePortalListings(slug?: string, offerId?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['portal-listings', slug ?? null, offerId ?? null],
    queryFn: () => allRows<PortalListing>((from, to) => supabase.rpc('portal_listings', { _slug: slug, _offer_id: offerId }).range(from, to)),
  });
}

export interface PortalRequestInput {
  slug: string; offerId: string; quantity: number; expectedTotal: number | null; preferredTime: string;
  submissionId: string; fields: Record<string, string>; utm: Record<string, string>; website: string; elapsedMs: number;
}

export function useSendPortalRequest() {
  return useMutation({
    mutationFn: (i: PortalRequestInput) => invokeFunction<{ received: boolean }>('inbound-form', {
      body: {
        portal: { slug: i.slug, offer_id: i.offerId, quantity: i.quantity, expected_total: i.expectedTotal, preferred_time: i.preferredTime },
        submission_id: i.submissionId, fields: { ...i.fields, utm: i.utm }, consent: { contact: true },
        website: i.website, elapsed_ms: i.elapsedMs,
      },
    }),
  });
}

export type PortalProfile = Tables<'portal_profiles'>;
export type PortalProfileInput = Pick<PortalProfile, 'display_name' | 'description' | 'city' | 'category' | 'privacy_url' | 'contact_email' | 'published' | 'cvr_number' | 'postal_address'> & { privacy_approved: boolean };

export function usePortalProfile() {
  return useQuery({
    queryKey: ['portal-profile'],
    queryFn: async () => {
      const { data, error } = await supabase.from('portal_profiles').select('*').maybeSingle();
      if (error) throw error;
      return data as PortalProfile | null;
    },
  });
}

export function useSavePortalProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: PortalProfileInput) => {
      const { data, error } = await supabase.rpc('set_portal_profile', {
        _display_name: v.display_name, _description: v.description, _city: v.city, _category: v.category,
        _privacy_url: v.privacy_url, _published: v.published, _origin: window.location.origin, _contact_email: v.contact_email,
        _cvr_number: v.cvr_number, _postal_address: v.postal_address, _privacy_approved: v.privacy_approved,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal-profile'] }),
  });
}

export function useSetOfferListed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, listed }: { id: string; listed: boolean }) => {
      const { data, error } = await supabase.from('tenant_offers').update({ public_listed: listed }).eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Offer not found');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tenant-offers'] }),
  });
}
