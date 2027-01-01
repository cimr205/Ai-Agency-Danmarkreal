import { toast } from 'sonner';
import { tx } from '@/lib/inlineI18n';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { roundOre, withLineTotals } from '@/lib/invoiceMath';
import { supabase } from '@/integrations/supabase/client';
import { DuplicateCustomerError, normalizeVat } from '@/lib/companyLookup';
import { invokeFunction } from '@/lib/functions';
import { allRows } from '@/lib/allRows';
import type { Tables, Json, Enums, Database } from '@/integrations/supabase/types';

export type Customer = Tables<'customers'>;
// useCompanyInfo() always goes through the get_company_for_user() RPC (a
// deliberately narrower "safe" column set than the full companies table),
// so Company must match that RPC's actual return shape, not Tables<'companies'>.
export type Company = Database['public']['Functions']['get_company_for_user']['Returns'][number];

export interface InvoiceWithCustomer extends Tables<'invoices'> {
  customers: Pick<Customer, 'name' | 'email' | 'country' | 'customer_type' | 'vat_number'> | null;
  quotes: Pick<Tables<'quotes'>, 'id' | 'title' | 'deal_id'> | null;
}

export interface PaymentWithInvoice extends Tables<'payments'> {
  invoices: (Pick<Tables<'invoices'>, 'invoice_number' | 'amount' | 'currency' | 'status'> & {
    customers: Pick<Customer, 'name'> | null;
  }) | null;
}

// Helper to get profile
async function getProfileWithCompany() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not authenticated');
  const { data: profile } = await supabase
    .from('profiles')
    .select('company_id')
    .eq('user_id', session.user.id)
    .single();
  if (!profile?.company_id) throw new Error('No company');
  return { session, companyId: profile.company_id };
}

// Customers
/**
 * Closes a Stripe link that no longer matches the invoice. The database has
 * already queued it and the scheduler retries, so a failure here is not the
 * user's action failing.
 */
function closePaymentLink(invoiceId: string) {
  return invokeFunction('create-invoice-checkout', { body: { invoice_id: invoiceId, action: 'close' } })
    .catch(() => undefined);
}

export function useCustomers({ enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: ['customers'],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('record_type', 'customer')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    staleTime: 60_000,
  });
}

export function useCreateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; email: string; phone?: string; address?: string; country?: string; customer_type?: string; vat_number?: string }) => {
      const { session, companyId } = await getProfileWithCompany();

      // Checked against the database, not the cached list, which can be stale
      // or cut off. Scoped to the company explicitly as well as by RLS.
      const vatKey = normalizeVat(input.vat_number);
      if (vatKey) {
        // Older rows are stored in mixed formats ("DK 12 34 56 78"), so match
        // loosely here and compare the normalized values below.
        const { data: candidates, error: lookupError } = await supabase
          .from('customers')
          .select('id, name, vat_number')
          .eq('company_id', companyId)
          .eq('record_type', 'customer')
          .ilike('vat_number', `%${vatKey.split('').join('%')}%`);
        if (lookupError) throw lookupError;
        const existing = candidates?.find((c) => normalizeVat(c.vat_number) === vatKey);
        if (existing) throw new DuplicateCustomerError('vat', existing.name);
      }

      const { data, error } = await supabase
        .from('customers')
        .insert({ ...input, company_id: companyId, created_by: session.user.id, record_type: 'customer' })
        .select()
        .single();
      if (error?.code === '23505' && error.message.includes('normalized_email')) {
        throw new DuplicateCustomerError('email');
      }
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  });
}

export function useUpdateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; name?: string; email?: string; phone?: string; address?: string; vat_number?: string }) => {
      const { data, error } = await supabase
        .from('customers')
        .update(updates)
        .eq('id', id)
        .eq('record_type', 'customer')
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['client-graph'] });
    },
  });
}

export function useDeleteCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('customers').delete().eq('id', id).eq('record_type', 'customer');
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  });
}

// Company info for invoice sender
export function useCompanyInfo() {
  return useQuery({
    queryKey: ['company-info'],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const { data: profile } = await supabase
        .from('profiles')
        .select('company_id')
        .eq('user_id', session.user.id)
        .single();
      if (!profile?.company_id) return null;
      // Use safe function to avoid exposing sensitive fields
      const { data, error } = await supabase
        .rpc('get_company_for_user', { _company_id: profile.company_id });
      if (error) throw error;
      return data?.[0] || null;
    },
  });
}

// Generate invoice number
export function useGenerateInvoiceNumber() {
  return useMutation({
    mutationFn: async () => {
      const { companyId } = await getProfileWithCompany();
      const { data, error } = await supabase.rpc('generate_invoice_number', { _company_id: companyId });
      if (error) throw error;
      return data as string;
    },
  });
}

// Invoices
export function useInvoices() {
  return useQuery({
    queryKey: ['invoices'],
    queryFn: async () => {
      const data = await allRows((from, to) => supabase
        .from('invoices')
        .select('*, customers(name, email, country, customer_type, vat_number), quotes!invoices_quote_id_fkey(id, title, deal_id)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      // Supabase's TS inference doesn't resolve nested-select shapes from the
      // select string, so the join is cast once here to a hand-written type
      // instead of leaking `any` through every call site.
      // Invoices converted from a quote have lines without totals.
      return (data as unknown as InvoiceWithCustomer[]).map(i => Array.isArray(i.lines)
        ? { ...i, lines: withLineTotals(i.lines as unknown as InvoiceLine[]) as unknown as InvoiceWithCustomer['lines'] }
        : i);
    },
  });
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  unit_price: number;
  total: number;
}

export interface CreateInvoiceInput {
  customer_id: string;
  lines: InvoiceLine[];
  subtotal: number;
  vat_rate: number;
  vat_amount: number;
  amount: number;
  customer_country: string;
  customer_type: string;
  vat_note?: string;
  vat_treatment?: string;
  prices_include_vat?: boolean;
  due_date?: string;
  notes?: string;
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateInvoiceInput) => {
      const { session, companyId } = await getProfileWithCompany();
      // The invoice number is assigned atomically by a BEFORE INSERT trigger
      // (assign_invoice_number) under a per-company lock, and guarded by a
      // unique index — so two concurrent creates can never share a number.
      // Leaving it unset here is what lets the trigger assign it.
      const { data, error } = await supabase
        .from('invoices')
        .insert({
          ...input,
          invoice_number: '', // blank → the trigger assigns the real number
          lines: input.lines as unknown as Json,
          company_id: companyId,
          created_by: session.user.id,
        })
        .select('*, customers(name)')
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });
}

export function useDeleteInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('delete_draft_invoice', { p_invoice_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

export function useCreateInvoiceCheckout() {
  return useMutation({
    mutationFn: async (invoiceId: string) => {
      const data = await invokeFunction<{ checkout_url?: string; expires_at: string; error?: string }>('create-invoice-checkout', { body: { invoice_id: invoiceId } });
      if (!data?.checkout_url) throw new Error(data?.error || 'Checkout URL was not created');
      return data as { checkout_url: string; expires_at: string };
    },
  });
}

/** Money actually received: completed payments that have not been reversed. */
export const sumReceived = (payments: { amount: number | string; status: string | null; reversed_at?: string | null }[]) =>
  payments.filter((p) => p.status === 'completed' && !p.reversed_at).reduce((sum, p) => sum + Number(p.amount), 0);

export function useUpdateInvoiceStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      if (status === 'paid') {
        const [{ data: invoice, error: invoiceError }, { data: payments, error: paymentsError }] = await Promise.all([
          supabase.from('invoices').select('amount').eq('id', id).single(),
          supabase.from('payments').select('amount, status, reversed_at').eq('invoice_id', id),
        ]);
        if (invoiceError || paymentsError) throw invoiceError || paymentsError;
        const alreadyPaid = sumReceived(payments ?? []);
        const remaining = roundOre(Number(invoice.amount) - alreadyPaid);
        if (remaining <= 0) return invoice;
        const { data, error } = await supabase.rpc('register_invoice_payment', {
          p_invoice_id: id, p_amount: remaining, p_payment_method: 'manual',
          // Stable across retries of this settlement, new after a reversal.
          p_idempotency_key: `manual-paid:${id}:${payments?.length ?? 0}`,
        });
        if (error) throw error;
        return data;
      }
      if (status === 'cancelled') {
        const { data, error } = await supabase.rpc('void_invoice', {
          p_invoice_id: id, p_reason: 'Cancelled from invoice interface',
        });
        if (error) throw error;
        return data;
      }
      let update = supabase.from('invoices').update({ status: status as Enums<'invoice_status'> }).eq('id', id);
      // Sending never moves a paid or cancelled invoice back, even from a stale screen.
      if (status === 'sent') update = update.not('status', 'in', '(paid,cancelled)');
      const { data, error } = await update.select().maybeSingle();
      if (error) throw error;
      // No row means the invoice changed meanwhile (paid or cancelled elsewhere).
      if (!data) throw new Error('Invoice was not updated');
      return data;
    },
    // Marking paid registers a payment row, so the Payments page (and the
    // finance dashboards) must refetch too — they used to keep showing the
    // stale list until a full page reload.
    onError: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
    onSuccess: (_data, { id, status }) => {
      if (status === 'paid' || status === 'cancelled') void closePaymentLink(id);
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

// Bulk-send is intentionally scoped to drafts only (.eq('status', 'draft'))
// so a multi-select can never silently touch a paid/overdue/cancelled
// invoice; no bulk delete is exposed for invoices for the same reason.
export function useBulkMarkInvoicesSent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { data, error } = await supabase
        .from('invoices')
        .update({ status: 'sent' as Enums<'invoice_status'> })
        .in('id', ids)
        .eq('status', 'draft')
        .select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('No invoices were updated');
      return data.length;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  });
}

// Payments
export function usePayments() {
  return useQuery({
    queryKey: ['payments'],
    queryFn: async () => {
      const data = await allRows((from, to) => supabase
        .from('payments')
        .select('*, invoices(invoice_number, amount, currency, status, customers(name))')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data as unknown as PaymentWithInvoice[];
    },
  });
}

// Same key for every repeat of an unanswered attempt, so it cannot be booked twice.
// Removed when the database answers, either way.
function paymentAttemptKey(signature: string): { key: string; repeated: boolean } {
  const storageKey = `payment_attempt:${signature}`;
  const stored = localStorage.getItem(storageKey);
  if (stored) return { key: stored.split('|')[0], repeated: true };
  const key = crypto.randomUUID();
  localStorage.setItem(storageKey, key);
  return { key, repeated: false };
}

export function useCreatePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { invoice_id: string; amount: number; payment_method?: string; status?: string }) => {
      const signature = `${input.invoice_id}:${input.amount}:${input.payment_method || 'manual'}`;
      const { key, repeated } = paymentAttemptKey(signature);
      const { data, error } = await supabase.rpc('register_invoice_payment', {
        p_invoice_id: input.invoice_id,
        p_amount: input.amount,
        p_payment_method: input.payment_method || 'manual',
        p_idempotency_key: key,
      });
      if (error) {
        // A refusal by the payment function itself proves nothing was booked.
        // Network, sign-in, gateway and uniqueness errors keep the key for the next try.
        if (['P0001', 'P0002', '22003', '22023', '55000'].includes(error.code ?? '')) localStorage.removeItem(`payment_attempt:${signature}`);
        throw error;
      }
      // The earlier attempt may be the one that booked it: tell the user to check.
      if (repeated) toast.info(tx('Et tidligere forsøg på samme beløb fik ikke svar. Tjek betalingslisten.', 'An earlier attempt for this amount got no answer. Check the payment list.'), { duration: 12000 });
      return data;
    },
    onSuccess: (_data, input) => {
      const { invoice_id } = input;
      localStorage.removeItem(`payment_attempt:${input.invoice_id}:${input.amount}:${input.payment_method || 'manual'}`);
      void closePaymentLink(invoice_id);
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}
