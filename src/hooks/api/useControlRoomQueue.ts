import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

/** Everything that waits for the owner, from get_control_room_queue. */
export const QUEUE_KINDS = ['ai_action', 'sales_request', 'growth_approval', 'overdue_invoice', 'blocked_journey', 'workflow_failure'] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];
/** Where each kind is decided. Mirrors the hrefs get_control_room_queue returns. */
export const KIND_HREF: Record<QueueKind, string> = {
  ai_action: 'workspace/operating-manager',
  sales_request: 'workspace/sales-engine',
  growth_approval: 'growth-os/approvals',
  overdue_invoice: 'finance/invoices',
  blocked_journey: 'workspace/sales-engine',
  workflow_failure: 'workspace/studio',
};

export type QueueSeverity = 'high' | 'medium' | 'low';

export interface QueueItem {
  kind: QueueKind;
  source_id: string;
  action_id: string | null;
  title: string;
  created_at: string;
  severity: QueueSeverity;
  amount: number | null;
  currency: string | null;
  /** Path below /:locale/app, e.g. "finance/invoices" or "workspace/operating-manager?action=<id>". */
  href: string;
}

export interface ControlRoomQueue {
  items: QueueItem[];
  total: number;
  /** Per kind across the whole queue (kind_count from the server), not just the rows loaded. */
  counts: Record<QueueKind, number>;
}

const isKind = (k: string): k is QueueKind => (QUEUE_KINDS as readonly string[]).includes(k);
const asSeverity = (s: string): QueueSeverity => (s === 'high' || s === 'low' ? s : 'medium');

export function emptyCounts(): Record<QueueKind, number> {
  return Object.fromEntries(QUEUE_KINDS.map(k => [k, 0])) as Record<QueueKind, number>;
}

export interface QueueRow { kind: string; source_id: string; action_id: string | null; title: string; created_at: string; severity: string; amount: number | null; currency: string | null; href: string; total_count: number; kind_count: number }

export function toQueue(rows: QueueRow[]): ControlRoomQueue {
  const items: QueueItem[] = [];
  const counts = emptyCounts();
  for (const r of rows) {
    // A kind this build does not know yet is skipped rather than shown without a label.
    if (!isKind(r.kind)) continue;
    counts[r.kind] = Number(r.kind_count);
    items.push({ kind: r.kind, source_id: r.source_id, action_id: r.action_id, title: r.title, created_at: r.created_at,
      severity: asSeverity(r.severity), amount: r.amount == null ? null : Number(r.amount), currency: r.currency, href: r.href });
  }
  return { items, total: rows.length ? Number(rows[0].total_count) : 0, counts };
}

export const QUEUE_LIMIT = 200;

export function useControlRoomQueue() {
  const { user } = useAuth();
  const userId = user?.user_id ?? user?.id;
  const companyId = user?.company_id;
  return useQuery({
    // User and company in the key: switching account never shows the previous inbox.
    queryKey: ['control-room-queue', userId, companyId],
    enabled: !!userId && !!companyId,
    queryFn: async (): Promise<ControlRoomQueue> => {
      const { data, error } = await supabase.rpc('get_control_room_queue', { _limit: QUEUE_LIMIT, _offset: 0 });
      if (error) throw error;
      return toQueue(data ?? []);
    },
    refetchInterval: 60_000,
  });
}
