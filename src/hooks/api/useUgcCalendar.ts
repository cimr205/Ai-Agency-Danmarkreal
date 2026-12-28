import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { invokeFunction } from '@/lib/functions';

// Video calendar. Reads use RLS-scoped tables; every write is a database
// function that checks the caller's company and role.
const db = supabase as unknown as SupabaseClient;
const KEY = ['ugc-calendar'];

export interface UgcPlan {
  /** 0 until the plan has been saved once. */
  version: number;
  videos_per_week: number;
  post_days: number[];
  post_times: string[];
  language: 'da' | 'en' | 'de';
  brief: string;
  paused: boolean;
}

export interface UgcItem {
  id: string;
  scheduled_for: string;
  topic: string;
  script: string;
  status: 'planned' | 'scripted' | 'approved' | 'cancelled';
  version: number;
  /** Recording of the person's own voice, if they added one. */
  voice_path: string | null;
}

async function rpc(name: string, args?: Record<string, unknown>) {
  const { error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
}

export function useUgcCalendar(canRefresh: boolean) {
  return useQuery({
    queryKey: [...KEY, canRefresh],
    queryFn: async (): Promise<{ plan: UgcPlan | null; items: UgcItem[] }> => {
      // Keeps the 28-day window rolling forward.
      if (canRefresh) await rpc('ugc_refresh_calendar');
      const plan = await db.from('ugc_plans').select('version, videos_per_week, post_days, post_times, language, brief, paused').maybeSingle();
      if (plan.error) throw new Error(plan.error.message);
      const items = await db.from('ugc_items').select('id, scheduled_for, topic, script, status, version, voice_path')
        .neq('status', 'cancelled')
        .gte('scheduled_for', new Date(Date.now() - 7 * 86400_000).toISOString())
        .order('scheduled_for');
      if (items.error) throw new Error(items.error.message);
      const row = plan.data as UgcPlan | null;
      return {
        plan: row ? { ...row, post_times: row.post_times.map((t) => t.slice(0, 5)) } : null,
        items: (items.data ?? []) as UgcItem[],
      };
    },
  });
}

export type UgcAction =
  | { type: 'save_plan'; plan: UgcPlan }
  | { type: 'update_item'; id: string; version: number; topic: string; script: string; scheduled_for: string }
  | { type: 'set_status'; id: string; version: number; status: 'approved' | 'cancelled' };

export function useUgcAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: UgcAction) => {
      if (a.type === 'save_plan') {
        const p = a.plan;
        return rpc('ugc_save_plan', {
          p_version: p.version, p_videos_per_week: p.videos_per_week, p_post_days: p.post_days, p_post_times: p.post_times,
          p_language: p.language, p_brief: p.brief, p_paused: p.paused,
        });
      }
      if (a.type === 'update_item') {
        return rpc('ugc_update_item', { p_id: a.id, p_version: a.version, p_topic: a.topic, p_script: a.script, p_scheduled_for: a.scheduled_for });
      }
      return rpc('ugc_set_item_status', { p_id: a.id, p_version: a.version, p_status: a.status });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Asks a free AI model for a draft. Nothing is stored until the video is saved. */
export function useUgcDraft() {
  return useMutation({
    mutationFn: (v: { item_id: string; topic: string }) =>
      invokeFunction<{ topic: string; script: string; model: string }>('ugc-draft', { body: v }),
  });
}
