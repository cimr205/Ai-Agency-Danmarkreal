import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invokeFunction } from '@/lib/functions';

export interface MetaCapiStatus {
  configured: boolean;
  enabled: boolean;
  datasetId: string;
  pausedReason: string | null;
  lastSentAt: string | null;
  pending: number;
  sent: number;
  failed: number;
}

const call = <T>(body: Record<string, unknown>) => invokeFunction<T>('meta-capi', { body });

const KEY = ['meta-capi'];

export function useMetaCapiStatus() {
  return useQuery({ queryKey: KEY, queryFn: () => call<MetaCapiStatus>({ action: 'status' }), retry: false });
}

export function useSaveMetaCapi() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { datasetId: string; token: string; enabled: boolean; consent: boolean }) =>
      call({ action: 'save', ...input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}

export function useTestMetaCapi() {
  return useMutation({
    mutationFn: (testEventCode: string) => call<{ ok: boolean; message: string | null }>({ action: 'test', testEventCode }),
  });
}
