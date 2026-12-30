import { sumByCurrency, withOtherCurrencies } from '@/lib/money';
import { useState, useCallback } from 'react';
import { ErrorState } from '@/components/shared/ErrorState';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DecimalInput } from '@/components/shared/DecimalInput';
import { Label } from '@/components/ui/label';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCustomers } from '@/hooks/api/useFinance';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Search, FileText, Trash2, ArrowRight, CheckCircle2, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';
import { formatDocumentAmount } from '@/contexts/CurrencyContext';
import { useLeads } from '@/hooks/api/useLeads';
import { WorkspaceFrame, WorkspaceGradientSurface } from '@/components/workspace/WorkspacePanel';
import { WorkspaceTile } from '@/components/workspace/Tile';
import type { Json } from '@/integrations/supabase/types';
import { dateLocaleTag, tx } from '@/lib/inlineI18n';
import { localDateString } from '@/lib/localDate';
import { allRows } from '@/lib/allRows';
import { missingBuyerVat, suggestVat, type VatChoice } from '@/lib/vatTreatment';
// The same rounding as invoices, so a converted quote shows the same amounts.
import { roundOre } from '@/lib/invoiceMath';
import { VatTreatmentFields } from '@/components/finance/VatTreatmentFields';

type QuoteLine = { description: string; quantity: number; unit_price: number };

function useQuotes() {
  return useQuery({
    queryKey: ['quotes'],
    queryFn: async () => {
      return allRows((from, to) => supabase.from('quotes').select('*').order('created_at', { ascending: false }).order('id').range(from, to));
    },
  });
}

function useCreateQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; lead_id?: string; lines: QuoteLine[]; subtotal: number; vat_rate: number; vat_amount: number; total: number; valid_until?: string; notes?: string; vat_treatment: string; vat_note?: string }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const { data: profile } = await supabase.from('profiles').select('company_id').eq('user_id', session.user.id).single();
      if (!profile?.company_id) throw new Error('No company');
      const { data, error } = await supabase.from('quotes').insert({
        ...input,
        company_id: profile.company_id,
        created_by: session.user.id,
        lines: input.lines as unknown as Json,
      }).select().single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quotes'] }),
  });
}

export default function QuotesPage() {
  const { t, locale } = useI18n();
  const formatCurrency = formatDocumentAmount;
  const [search, setSearch] = useState('');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [leadId, setLeadId] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<QuoteLine[]>([{ description: '', quantity: 1, unit_price: 0 }]);
  const [vatOverride, setVatOverride] = useState<{ recipientId: string; choice: VatChoice } | null>(null);

  const { data: quotes, isLoading, isError: quotesFailed, refetch: refetchQuotes } = useQuotes();
  const { data: leadsResult } = useLeads({ page: 0 });
  // A converted lead is billed through its customer; listing it again under Leads
  // showed the same name twice (QA RC-023).
  const allLeads = (leadsResult?.data ?? []).filter(l => !l.converted_customer_id);
  // A quote is billed to a customer or a lead (both live in `customers`, linked via lead_id).
  const { data: customersData } = useCustomers();
  const allCustomers = customersData ?? [];
  const createQuote = useCreateQuote();
  const queryClient = useQueryClient();
  const transitionQuote = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase.rpc('transition_quote', { p_quote_id: id, p_target_status: status });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['quotes'] }),
    onError: () => {
      toast.error(tx('Tilbuddets status blev ikke ændret. Prøv igen.', 'The quote status was not changed. Try again.'));
      queryClient.invalidateQueries({ queryKey: ['quotes'] });
    },
  });
  const shareAcceptance = useMutation({
    mutationFn: async (id: string) => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const { error } = await supabase.rpc('issue_quote_acceptance_link', { _quote_id: id, _token_hash: hash });
      if (error) throw error;
      const url = `${window.location.origin}/${locale}/q/${token}`;
      await navigator.clipboard.writeText(url);
      return url;
    },
    onSuccess: () => toast.success(t('quotes.acceptLinkCopied')),
    onError: (e) => toast.error(e instanceof Error ? e.message : t('quotes.acceptLinkFailed')),
  });
  const convertQuote = useMutation({
    mutationFn: async (id: string) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const { data: profile } = await supabase.from('profiles').select('company_id').eq('user_id', user.id).single();
      if (!profile?.company_id) throw new Error('No company');
      // quote_to_invoice assigns the number atomically (blank p_invoice_number
      // → the invoices trigger fills it under a per-company lock), so the old
      // generate-then-insert race is gone.
      const { error } = await supabase.rpc('quote_to_invoice', {
        p_quote_id: id, p_invoice_number: '',
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotes'] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      toast.success(t('pages.invoices.created_success'));
    },
    // The RPC rejects quotes without a billable customer; that used to fail
    // silently (no toast at all).
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : '';
      toast.error(/billable customer/i.test(msg) ? t('quotes.leadRequired') : (msg || t('common.error')));
    },
  });

  const filteredQuotes = (quotes ?? []).filter(q =>
    q.title?.toLowerCase().includes(search.toLowerCase())
  );

  const recipient = [...allCustomers, ...allLeads].find(c => c.id === leadId) as { country?: string | null; customer_type?: string | null; vat_number?: string | null } | undefined;
  // The user's own choice wins; it belongs to one recipient and is dropped with it.
  const vat = vatOverride && vatOverride.recipientId === leadId ? vatOverride.choice : suggestVat(recipient?.country, recipient?.customer_type);
  const vatRate = vat.rate;

  const subtotal = roundOre(lines.reduce((sum, l) => sum + l.quantity * l.unit_price, 0));
  const vatAmount = roundOre(subtotal * (vatRate / 100));
  const total = roundOre(subtotal + vatAmount);

  const addLine = () => setLines(prev => [...prev, { description: '', quantity: 1, unit_price: 0 }]);
  const updateLine = (idx: number, field: keyof QuoteLine, value: string | number) => {
    setLines(prev => prev.map((l, i) => i === idx ? { ...l, [field]: value } : l));
  };
  const removeLine = (idx: number) => setLines(prev => prev.filter((_, i) => i !== idx));

  const handleCreate = async () => {
    if (!title.trim() || lines.length === 0) { toast.error(t('quotes.titleAndLineRequired')); return; }
    // A quote can only become an invoice with a lead/customer attached, so
    // require it up front instead of failing at conversion time.
    if (!leadId) { toast.error(t('quotes.leadRequired')); return; }
    if ((quotes ?? []).some(q => q.title?.trim().toLowerCase() === title.trim().toLowerCase())) { toast.error(t('quotes.duplicateNumber')); return; }
    if (lines.some(l => !l.description.trim() || !(l.quantity > 0) || !(l.unit_price >= 0)) || !(subtotal > 0)) { toast.error(t('pages.invoices.lineInvalid')); return; }
    if (!(vatRate >= 0 && vatRate <= 100)) { toast.error(t('quotes.vatInvalid')); return; }
    if (missingBuyerVat(vat, recipient?.vat_number)) { toast.error(t('vatTreatment.needsVatNumber')); return; }
    try {
      await createQuote.mutateAsync({
        vat_treatment: vat.treatment, vat_note: vat.note || undefined,
        title, lead_id: leadId || undefined, lines, subtotal, vat_rate: vatRate, vat_amount: vatAmount, total,
        valid_until: validUntil || undefined, notes: notes || undefined,
      });
      toast.success(t('quotes.created'));
      setIsCreateOpen(false);
      setTitle(''); setLeadId(''); setLines([{ description: '', quantity: 1, unit_price: 0 }]); setNotes(''); setValidUntil(''); setVatOverride(null);
    } catch { toast.error(t('common.error')); }
  };

  const openTotals = sumByCurrency(filteredQuotes.filter(q => q.status === 'sent' || q.status === 'accepted'), q => q.total, q => q.currency);
  return (
    <div className="workspace-theme space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{t('quotes.title')}</h1>
          <p className="text-muted-foreground">{t('quotes.subtitle')}</p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={open => {
          setIsCreateOpen(open);
          // Prefill the next free quote number (Q-YYYY-NNN) — the title was a
          // free-text placeholder, so two quotes could both be "Q-2026-001".
          if (open && !title) {
            const year = new Date().getFullYear();
            const used = (quotes ?? []).map(q => /^Q-(\d{4})-(\d{3,})$/.exec(q.title ?? '')).filter((m): m is RegExpExecArray => !!m && Number(m[1]) === year).map(m => Number(m[2]));
            setTitle(`Q-${year}-${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0')}`);
          }
        }}>
          <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-2" />{t('quotes.newQuote')}</Button></DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader><DialogTitle>{t('quotes.createTitle')}</DialogTitle><DialogDescription>{t('quotes.createSubtitle')}</DialogDescription></DialogHeader>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label htmlFor="quote-title">{t('quotes.titleLabel')} *</Label><Input id="quote-title" value={title} onChange={e => setTitle(e.target.value)} placeholder="Q-2026-001" /></div>
                <div>
                  <Label htmlFor="quote-recipient">{tx('Kunde eller lead', 'Customer or lead')} *</Label>
                  <Select value={leadId} onValueChange={v => setLeadId(v === 'none' ? '' : v)}>
                    <SelectTrigger id="quote-recipient"><SelectValue placeholder={tx('Vælg kunde eller lead', 'Select a customer or lead')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">—</SelectItem>
                      {allCustomers.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>{tx('Kunder', 'Customers')}</SelectLabel>
                          {allCustomers.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                        </SelectGroup>
                      )}
                      {allLeads.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>{t('nav.leads')}</SelectLabel>
                          {allLeads.map(l => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <Label>{t('quotes.lines')}</Label>
                <div className="space-y-2 mt-2">
                  {lines.map((line, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <Input aria-label={`${t('pages.invoices.description')} ${idx + 1}`} value={line.description} onChange={e => updateLine(idx, 'description', e.target.value)} placeholder={t('quotes.descriptionPlaceholder')} className="flex-1" />
                      <DecimalInput aria-label={`${t('pages.invoices.quantity')} ${idx + 1}`} value={line.quantity} onValueChange={v => updateLine(idx, 'quantity', v)} className="w-20" />
                      <DecimalInput aria-label={`${t('pages.invoices.unitPrice')} ${idx + 1}`} value={line.unit_price} onValueChange={v => updateLine(idx, 'unit_price', v)} className="w-28" />
                      <span className="text-sm font-medium w-24 text-right">{formatCurrency(line.quantity * line.unit_price)}</span>
                      {lines.length > 1 && <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('common.delete')} onClick={() => removeLine(idx)}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>}
                    </div>
                  ))}
                  <Button variant="outline" size="sm" onClick={addLine}><Plus className="h-3.5 w-3.5 mr-1" />{t('quotes.addLine')}</Button>
                </div>
              </div>

              <div className="border-t pt-4 space-y-1 text-sm">
                <div className="flex justify-between"><span>{t('quotes.subtotal')}</span><span>{formatCurrency(subtotal)}</span></div>
                <div className="flex justify-between"><span>{t('quotes.vat')} ({vatRate}%)</span><span>{formatCurrency(vatAmount)}</span></div>
                <div className="flex justify-between font-bold text-lg"><span>{t('quotes.total')}</span><span>{formatCurrency(total)}</span></div>
              </div>

              <div><Label>{t('quotes.validUntil')}</Label><Input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)} /></div>

              <VatTreatmentFields value={vat} onChange={choice => setVatOverride({ recipientId: leadId, choice })} />

              <div><Label>{t('quotes.notes')}</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('quotes.notesPlaceholder')} rows={2} /></div>

              <Button onClick={handleCreate} disabled={createQuote.isPending} className="w-full">
                {createQuote.isPending ? t('common.saving') : t('quotes.createCta')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats */}
      <WorkspaceFrame>
        <WorkspaceGradientSurface className="p-4">
          <div className="grid gap-3 md:grid-cols-4">
            <WorkspaceTile label={t('quotes.totalQuotes')} value={filteredQuotes.length} active />
            <WorkspaceTile label={t('quotes.totalValue')} value={withOtherCurrencies(formatCurrency(openTotals.dkk), openTotals.dkk, openTotals.other)} />
            <WorkspaceTile label={t('quotes.accepted')} value={filteredQuotes.filter(q => q.status === 'accepted').length} />
            <WorkspaceTile label={t('quotes.pending')} value={filteredQuotes.filter(q => q.status === 'sent').length} />
          </div>
        </WorkspaceGradientSurface>
      </WorkspaceFrame>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input placeholder={t('quotes.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
          ) : quotesFailed && !quotes ? (
            <ErrorState bare title={tx('Vi kunne ikke hente dine tilbud.', 'We could not load your quotes.')} onRetry={() => { void refetchQuotes(); }} />
          ) : filteredQuotes.length === 0 ? (
            <div className="text-center py-12">
              <FileText className="h-12 w-12 text-muted-foreground/50 mx-auto mb-4" />
              <p className="text-muted-foreground">{t('quotes.empty')}</p>
              <Button variant="outline" className="mt-4" onClick={() => setIsCreateOpen(true)}><Plus className="h-4 w-4 mr-2" />{t('quotes.createFirst')}</Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('quotes.titleLabel')}</TableHead>
                  <TableHead>{t('quotes.status')}</TableHead>
                  <TableHead>{t('quotes.total')}</TableHead>
                  <TableHead>{t('quotes.validUntil')}</TableHead>
                  <TableHead>{t('common.created')}</TableHead>
                  <TableHead className="text-right">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredQuotes.map((quote) => (
                  <TableRow key={quote.id}>
                    <TableCell className="font-medium">{quote.title}</TableCell>
                    <TableCell><StatusBadge status={quote.status} label={t(`quotes.statusLabels.${quote.status}`) || quote.status} /></TableCell>
                    <TableCell className="font-medium">{formatCurrency(quote.total, quote.currency)}</TableCell>
                    <TableCell className="text-muted-foreground">{quote.valid_until ? new Date(quote.valid_until).toLocaleDateString(dateLocaleTag()) : '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{new Date(quote.created_at).toLocaleDateString(dateLocaleTag())}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {quote.status === 'draft' && <Button size="sm" variant="outline" disabled={transitionQuote.isPending} onClick={() => transitionQuote.mutate({ id: quote.id, status: 'sent' })}><ArrowRight className="h-3.5 w-3.5 mr-1" />{t('quotes.markSent')}</Button>}
                        {/* An expired quote can't be accepted any more — the offer has lapsed. */}
                        {quote.status === 'sent' && quote.valid_until && quote.valid_until < localDateString() && (
                          <span className="text-xs text-muted-foreground self-center">{t('quotes.expired')}</span>
                        )}
                        {quote.status === 'sent' && !(quote.valid_until && quote.valid_until < localDateString()) && <>
                          <Button size="sm" variant="outline" disabled={shareAcceptance.isPending} onClick={() => shareAcceptance.mutate(quote.id)}><Link2 className="h-3.5 w-3.5 mr-1" />{t('quotes.copyAcceptLink')}</Button>
                          <Button size="sm" variant="outline" disabled={transitionQuote.isPending} onClick={() => transitionQuote.mutate({ id: quote.id, status: 'accepted' })}><CheckCircle2 className="h-3.5 w-3.5 mr-1" />{t('quotes.markAccepted')}</Button>
                          <Button size="sm" variant="ghost" disabled={transitionQuote.isPending} onClick={() => transitionQuote.mutate({ id: quote.id, status: 'rejected' })}>{t('quotes.markRejected')}</Button>
                        </>}
                        {quote.status === 'accepted' && !quote.converted_invoice_id && <Button size="sm" onClick={() => convertQuote.mutate(quote.id)}><FileText className="h-3.5 w-3.5 mr-1" />{t('quotes.createInvoice')}</Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
