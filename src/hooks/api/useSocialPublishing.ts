import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { AppError, invokeFunction } from '@/lib/functions';

// Social publishing (UGCdrop → Claude → OpenPost). All writes go through the
// social-* edge functions; the browser never sees OpenPost, Meta, TikTok or
// UGCdrop tokens. Reads use RLS-scoped tables. The tables are newer than the
// generated Database types, hence the untyped client (same as useGrowthOs).
const db = supabase as unknown as SupabaseClient;

export type SocialPlatform = 'instagram' | 'tiktok' | 'facebook' | 'linkedin' | 'youtube' | 'googlebusiness';

export interface BlockedReason { code: string; da: string; en: string }

export interface SocialAccount {
  id: string;
  platform: SocialPlatform;
  username: string | null;
  avatar_url: string | null;
  status: 'connected' | 'disconnected' | 'needs_reauth';
  first_publish_approved_at: string | null;
}

export interface SocialPolicy {
  social_account_id: string;
  mode: 'manual' | 'auto';
  paused: boolean;
  max_posts_per_day: number;
  min_minutes_between_posts: number;
  quiet_hours_start: string;
  quiet_hours_end: string;
  timezone: string;
  monthly_credit_cap: number | null;
}

export interface SocialStatus {
  readiness: { canConnect: boolean; canCompose: boolean; canPublish: Record<SocialPlatform, boolean>; blocked: BlockedReason[] };
  openpost_workspace_id: string | null;
  account_limit: number;
  accounts: SocialAccount[];
  policies: SocialPolicy[];
  settings: { emergency_stop: boolean; brand_language: string };
  ugcdrop: { status: string; expires_at: string | null } | null;
  roles: string[];
}

export interface SocialPost {
  id: string;
  social_account_id: string;
  platform: SocialPlatform;
  status: string;
  caption: string;
  cta: string | null;
  hashtags: string[];
  scheduled_for: string | null;
  media_url: string;
  payload_hash: string;
  approval_required: boolean;
  unverified_claims: string[];
  prompt_version: string;
  model: string;
  external_url: string | null;
  last_error_code: string | null;
  last_error: string | null;
  created_at: string;
}

/** BLOCKED reasons carried by an edge-function error body, if any. */
export function blockedFrom(error: unknown): BlockedReason[] {
  if (error instanceof AppError && Array.isArray(error.body?.blocked)) return error.body!.blocked as BlockedReason[];
  return [];
}

const KEY = ['social'];

export function useSocialStatus() {
  return useQuery({
    queryKey: [...KEY, 'status'],
    queryFn: () => invokeFunction<SocialStatus>('social-connect', { body: { action: 'status' } }),
  });
}

export function useSocialPosts() {
  return useQuery({
    queryKey: [...KEY, 'posts'],
    queryFn: async (): Promise<SocialPost[]> => {
      const { data, error } = await db
        .from('social_posts')
        .select('id, social_account_id, platform, status, caption, cta, hashtags, scheduled_for, media_url, payload_hash, approval_required, unverified_claims, prompt_version, model, external_url, last_error_code, last_error, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as SocialPost[];
    },
    refetchInterval: 30_000,
  });
}

function useSocialMutation<TBody extends Record<string, unknown>, TResult = unknown>(fn: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => invokeFunction<TResult>(fn, { body }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export const useSocialConnect = () => useSocialMutation<Record<string, unknown>, Record<string, unknown>>('social-connect');
export const useSocialCompose = () => useSocialMutation<Record<string, unknown>, Record<string, unknown>>('social-compose');
export const useSocialPublish = () => useSocialMutation<Record<string, unknown>, Record<string, unknown>>('social-publish');
