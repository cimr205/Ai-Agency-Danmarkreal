import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { AppError, invokeFunction } from '@/lib/functions';

// Presenters, videos and posting. Reads are RLS-scoped; writes are database
// functions or the ugc-engine edge function.
const db = supabase as unknown as SupabaseClient;
const KEY = ['ugc-engine'];

export interface Presenter { id: string; name: string; source: 'own' | 'generated'; owner_user_id: string | null; portrait_path: string }
export interface RenderJob { id: string; item_id: string; item_version: number; status: string; output_path: string | null; error: string | null }
export interface UgcPost { id: string; job_id: string; status: string; error: string | null }
export interface EngineStatus {
  engine_ready: boolean;
  instagram_ready: boolean;
  instagram: { username: string | null; expired: boolean } | null;
  cap_cents: number;
  used_cents: number;
}

const rows = async <T,>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T;
};

export function useUgcEngine() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => ({
      presenters: await rows<Presenter[]>(db.from('ugc_presenters').select('id, name, source, owner_user_id, portrait_path').is('revoked_at', null).order('created_at')),
      jobs: await rows<RenderJob[]>(db.from('ugc_render_jobs').select('id, item_id, item_version, status, output_path, error').order('created_at')),
      posts: await rows<UgcPost[]>(db.from('ugc_publications').select('id, job_id, status, error')),
      options: await rows<{ auto_publish: boolean; trend_notes: string } | null>(db.from('ugc_plans').select('auto_publish, trend_notes').maybeSingle()),
    }),
    // finished videos and posts appear without a reload
    refetchInterval: 30_000,
  });
}

export function useEngineStatus() {
  return useQuery({
    queryKey: [...KEY, 'status'],
    queryFn: () => invokeFunction<EngineStatus>('ugc-engine', { body: { action: 'status' } }),
    retry: false,
  });
}

/** Uploads into the caller's own folder and returns the path. */
export async function uploadOwnFile(file: File): Promise<string> {
  const { data: auth } = await supabase.auth.getUser();
  const { data: company, error } = await db.rpc('get_user_company_id', { _user_id: auth.user?.id });
  if (error || !company) throw new Error('ugc_forbidden');
  const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const path = `${company}/uploads/${auth.user!.id}/${crypto.randomUUID()}.${extension}`;
  const upload = await supabase.storage.from('ugc').upload(path, file, { contentType: file.type });
  if (upload.error) throw new Error('ugc_upload_failed');
  return path;
}

export async function signedUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('ugc').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

export function errorCode(e: unknown): string {
  if (e instanceof AppError) return e.serverMessage ?? 'generic';
  return e instanceof Error ? e.message : 'generic';
}

/** Runs a database function or an engine action, then reloads. */
export function useEngineAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { rpc: string; args?: Record<string, unknown> } | { action: string; body?: Record<string, unknown> }) => {
      if ('rpc' in a) {
        await rows(db.rpc(a.rpc, a.args));
        return undefined;
      }
      return invokeFunction<{ url?: string }>('ugc-engine', { body: { action: a.action, ...a.body } });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['ugc-calendar'] });
    },
  });
}
