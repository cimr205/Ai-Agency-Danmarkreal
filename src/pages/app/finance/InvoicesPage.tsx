import { sumByCurrency, withOtherCurrencies } from '@/lib/money';
import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useInvoices, useCreateInvoice, useUpdateInvoiceStatus, useBulkMarkInvoicesSent, useDeleteInvoice, useCustomers, useCreateCustomer, useCompanyInfo, useCreateInvoiceCheckout, usePayments, sumReceived, type InvoiceLine, type InvoiceWithCustomer, type Company } from '@/hooks/api/useFinance';
import { duplicateCustomerMessage, type LookupCompany } from '@/lib/companyLookup';
import { useCompanyAutofill } from '@/hooks/useCompanyLookup';
import { CvrLookupField } from '@/components/shared/CvrLookupField';
import { useModuleAvailability, useSyncFinancePayments } from '@/hooks/api/useIntegrations';
import { useGmailAccount, useConnectGmail, useSendEmail } from '@/hooks/api/useEmail';
import { supabase } from '@/integrations/supabase/client';
import { uploadInvoicePdf } from '@/lib/invoiceEmail';
import { openCheckout } from '@/lib/openCheckout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DecimalInput } from '@/components/shared/DecimalInput';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/shared/EmptyState';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Search, FileText, DollarSign, Printer, Trash2, Send, Mail, AlertCircle, ExternalLink, Upload, Download, UserPlus, Building2, User, Palette, Users, Check, Plug, RefreshCw, Briefcase, CreditCard } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { WorkspaceFrame, WorkspaceGradientSurface } from '@/components/workspace/WorkspacePanel';
import { WorkspaceTile } from '@/components/workspace/Tile';
import { SegmentedControl } from '@/components/workspace/SegmentedControl';
import { useLeads } from '@/hooks/api/useLeads';
import type { LeadWithOwner } from '@/hooks/api/useLeads';
import { useDeals } from '@/hooks/api/useDeals';
import { RelationshipChip } from '@/components/shared/RelationshipChip';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { toast } from 'sonner';
import { useI18n, type Locale } from '@/lib/i18n';
import { formatDocumentAmount } from '@/contexts/CurrencyContext';
import { generateInvoicePdf, downloadPdf, getTemplateOptions, type InvoiceTemplate, type InvoicePdfData } from '@/lib/invoicePdf';
import type { Tables } from '@/integrations/supabase/types';
import { getErrorMessage } from '@/lib/errors';
import { reportError } from '@/lib/sentry';
import { dateLocaleTag, t3, tl, tx } from '@/lib/inlineI18n';
import { localDateString } from '@/lib/localDate';
import { missingBuyerVat, storedVat, suggestVat, type VatChoice } from '@/lib/vatTreatment';
import { VatTreatmentFields } from '@/components/finance/VatTreatmentFields';
import { isInvoicePastDue } from '@/lib/invoiceStatus';
import { roundOre, invoiceTotals, linesIncludeVat, sameAmounts, withLineTotals } from '@/lib/invoiceMath';
import { useQueryClient } from '@tanstack/react-query';

type Lead = LeadWithOwner;

interface EditingInvoice extends InvoiceWithCustomer {
  editLines: InvoiceLine[];
  editDueDate: string;
  editNotes: string;
  /** Set only when the user changes the VAT treatment. */
  editVat: VatChoice | null;
}

function useFormatCurrency() {
  return useCallback((amount: number, currency?: string) => formatDocumentAmount(amount, currency), []);
}

function buildPdfData(invoice: InvoiceWithCustomer, company: Company | null | undefined, formatCurrency: (n: number, currency?: string) => string, locale: string, statusLabels: Record<string, string>): InvoicePdfData {
  return {
    invoiceNumber: invoice.invoice_number,
    issuedAt: invoice.issued_at,
    dueDate: invoice.due_date,
    status: statusLabels[invoice.status] || invoice.status,
    companyName: company?.name || '',
    companyCvr: company?.cvr || '',
    companyAddress: company?.address || '',
    companyEmail: company?.email || '',
    companyPhone: company?.phone || '',
    companyLogoUrl: company?.logo_url || '',
    customerName: invoice.customers?.name || '',
    customerEmail: invoice.customers?.email || '',
    customerCountry: invoice.customers?.country || '',
    customerVat: invoice.customers?.vat_number || '',
    lines: (invoice.lines as unknown as InvoiceLine[]) || [],
    subtotal: Number(invoice.subtotal || 0),
    vatRate: invoice.vat_rate || 0,
    vatAmount: Number(invoice.vat_amount || 0),
    total: Number(invoice.amount),
    vatNote: invoice.vat_note || '',
    notes: invoice.notes || '',
    formatCurrency: (n: number) => formatCurrency(n, invoice.currency),
    locale,
  };
}

// Without a due date an invoice can never become "overdue", so default to
// the usual Danish 14 days net when none is picked.
const defaultDueDate = () => {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  return localDateString(d);
};

export default function InvoicesPage() {
  const [confirmPaid, setConfirmPaid] = useState<InvoiceWithCustomer | null>(null);
  const queryClient = useQueryClient();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const formatCurrency = useFormatCurrency();
  const { data: moduleAvailability } = useModuleAvailability();
  const financeSyncModule = moduleAvailability?.modules.find((m) => m.module === 'finance');
  const financeSyncAvailable = !!financeSyncModule?.available;
  const financeSyncProvider = financeSyncModule?.resolvedConnections[0]?.provider;
  const syncFinancePayments = useSyncFinancePayments();
  const financeAutoSyncedRef = useRef(false);
  useEffect(() => {
    if (financeSyncAvailable && !financeAutoSyncedRef.current) {
      financeAutoSyncedRef.current = true;
      syncFinancePayments.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [financeSyncAvailable]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceWithCustomer | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingInvoice, setEditingInvoice] = useState<EditingInvoice | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [lines, setLines] = useState<InvoiceLine[]>([{ description: '', quantity: 1, unit_price: 0, total: 0 }]);
  // Prefilled with the 14-day default so the user sees the date that will be saved.
  const [dueDate, setDueDate] = useState(defaultDueDate);
  const [notes, setNotes] = useState('');
  const [priceMode, setPriceMode] = useState<'excl' | 'incl'>('excl');
  const [createStep, setCreateStep] = useState<'details' | 'lines'>('details');
  const [pdfTemplate, setPdfTemplate] = useState<InvoiceTemplate>('modern');

  // Inline customer creation
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCust, setNewCust] = useState({ name: '', email: '', country: 'DK', customer_type: 'business', vat_number: '', phone: '', address: '' });
  const autofill = useCompanyAutofill(newCust, (values) => setNewCust((prev) => ({ ...prev, ...values })));
  const handleCompanyFound = (found: LookupCompany, overwrite?: boolean) => {
    const kept = autofill.apply(found, overwrite);
    // These decide the VAT on the invoice, so they must match the CVR number.
    if (!kept.includes('vat_number')) setNewCust((prev) => ({ ...prev, country: 'DK', customer_type: 'business' }));
    return kept;
  };
  const [searchParams, setSearchParams] = useSearchParams();

  // Lead search (to invoice from a lead)
  const [leadPickerOpen, setLeadPickerOpen] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');

  // Customer search (to invoice an existing client directly)
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const { data: leadsData } = useLeads({ search: leadSearch, page: 0 });
  const leads = leadsData?.data ?? [];

  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setIsCreateOpen(true);
      // Client page → "Faktura" passes ?customer=<id>; preselect it instead
      // of making the user pick the same client again.
      const customerParam = searchParams.get('customer');
      if (customerParam) setSelectedCustomerId(customerParam);
      searchParams.delete('create');
      searchParams.delete('customer');
      setSearchParams(searchParams, { replace: true });
    }
  }, []);

  // Logo upload
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Email send state
  const [emailDialogInvoice, setEmailDialogInvoice] = useState<InvoiceWithCustomer | null>(null);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailMessage, setEmailMessage] = useState('');
  const [sendingWithPdf, setSendingWithPdf] = useState(false);

  const { data: gmailAccount, isLoading: gmailLoading } = useGmailAccount();
  const sendEmail = useSendEmail();

  const statusLabels: Record<string, string> = {
    draft: t('pages.invoices.statusDraft'), sent: t('pages.invoices.statusSent'),
    paid: t('pages.invoices.statusPaid'), overdue: t('pages.invoices.statusOverdue'), cancelled: t('pages.invoices.statusCancelled'),
  };

  const { data, isLoading, error } = useInvoices();
  const { data: allDeals } = useDeals();
  const { data: allPayments } = usePayments();
  // "Mark as paid" books only what is still owed.
  const owedOn = (inv: InvoiceWithCustomer) =>
    Math.max(0, roundOre(Number(inv.amount) - sumReceived((allPayments ?? []).filter((p) => p.invoice_id === inv.id))));
  const { data: customers, refetch: refetchCustomers } = useCustomers();
  const { data: company, refetch: refetchCompany } = useCompanyInfo();
  const createInvoice = useCreateInvoice();
  const createCustomer = useCreateCustomer();
  const updateStatus = useUpdateInvoiceStatus();
  const bulkMarkSent = useBulkMarkInvoicesSent();
  const createCheckout = useCreateInvoiceCheckout();
  const deleteInvoice = useDeleteInvoice();

  // Open a specific invoice's detail sheet if navigated with ?invoiceId=... (e.g. from the command palette)
  useEffect(() => {
    const invoiceId = searchParams.get('invoiceId');
    if (!invoiceId || !data || data.length === 0) return;
    const target = data.find((invoice) => invoice.id === invoiceId);
    if (target) setSelectedInvoice(target);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('invoiceId');
    setSearchParams(nextParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, data]);

  const templateOptions = useMemo(() => getTemplateOptions(locale), [locale]);

  // Logo upload handler
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !company) return;
    setUploadingLogo(true);
    try {
      const ext = file.name.split('.').pop();
      const path = `${company.id}/logo.${ext}`;
      const { error: uploadErr } = await supabase.storage.from('company-logos').upload(path, file, { upsert: true });
      if (uploadErr) throw uploadErr;
      const { data: urlData } = supabase.storage.from('company-logos').getPublicUrl(path);
      const { error: saveErr } = await supabase.from('companies').update({ logo_url: urlData.publicUrl }).eq('id', company.id).select('id').single();
      if (saveErr) throw saveErr;
      refetchCompany();
      toast.success(t('pages.invoices.logoUploaded'));
    } catch {
      toast.error(t('pages.invoices.logoUploadError'));
    } finally {
      setUploadingLogo(false);
    }
  };

  // Inline customer creation
  const handleCreateCustomerInline = async () => {
    if (!newCust.name || !newCust.email) return;
    try {
      const created = await createCustomer.mutateAsync(newCust);
      toast.success(t('pages.invoices.customerCreated'));
      setSelectedCustomerId(created.id);
      setShowNewCustomer(false);
      setNewCust({ name: '', email: '', country: 'DK', customer_type: 'business', vat_number: '', phone: '', address: '' });
      autofill.reset();
      refetchCustomers();
    } catch (error) {
      toast.error(duplicateCustomerMessage(error) ?? t('pages.invoices.created_error'));
    }
  };

  // PDF generation
  const handleDownloadPdf = async (invoice: InvoiceWithCustomer) => {
    try {
      const pdfData = buildPdfData(invoice, company, formatCurrency, locale, statusLabels);
      const blob = await generateInvoicePdf(pdfData, pdfTemplate);
      downloadPdf(blob, `${invoice.invoice_number}.pdf`);
    } catch (err) {
      console.error('PDF generation error:', err);
      reportError(err, { module: 'invoices', action: 'generate_invoice_pdf' });
      toast.error(t('common.error'));
    }
  };

  // The ref blocks a second click that arrives before the button re-renders.
  const checkoutOpening = useRef(false);
  const openStripeCheckout = async (invoiceId: string) => {
    if (checkoutOpening.current) return;
    checkoutOpening.current = true;
    try {
      await openCheckout(async () => (await createCheckout.mutateAsync(invoiceId)).checkout_url);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      checkoutOpening.current = false;
    }
  };

  const openEmailDialog = (invoice: InvoiceWithCustomer) => {
    const customerEmail = invoice.customers?.email || '';
    if (!customerEmail) { toast.error(t('pages.invoices.noCustomerEmail')); return; }
    setEmailTo(customerEmail);
    const companyName = company?.name || 'Company';
    setEmailSubject(t('pages.invoices.emailSubjectDefault').replace('{{invoiceNo}}', invoice.invoice_number).replace('{{company}}', companyName));
    setEmailMessage(t('pages.invoices.emailMessageDefault').replace('{{invoiceNo}}', invoice.invoice_number).replace('{{amount}}', formatCurrency(Number(invoice.amount), invoice.currency)).replace('{{dueDate}}', invoice.due_date ? new Date(invoice.due_date).toLocaleDateString(dateLocaleTag()) : '–').replace('{{company}}', companyName));
    setEmailDialogInvoice(invoice);
  };

  const handleSendEmail = async () => {
    if (!emailTo || !emailSubject || !emailMessage || !emailDialogInvoice) return;
    setSendingWithPdf(true);
    try {
      // The list can be stale, and the mail cannot be taken back: read the invoice
      // again and apply the rule the database only checks after the mail is out.
      const { data: fresh, error: freshError } = await supabase.from('invoices')
        .select('*, customers(name, email, country, customer_type, vat_number), quotes!invoices_quote_id_fkey(id, title, deal_id)')
        .eq('id', emailDialogInvoice.id).single();
      if (freshError) throw freshError;
      // Recipient and message were filled in from the invoice as the dialog opened.
      const shown = emailDialogInvoice;
      const changed = (['customer_id', 'amount', 'currency', 'due_date', 'invoice_number', 'status'] as const)
        .some((k) => fresh[k] !== shown[k]) || fresh.customers?.email !== shown.customers?.email;
      if (changed) {
        toast.error(t('pages.invoices.changedReopen'));
        setEmailDialogInvoice(null);
        await queryClient.invalidateQueries({ queryKey: ['invoices'] });
        return;
      }
      if (missingBuyerVat(storedVat(fresh), fresh.customers?.vat_number)) { toast.error(t('vatTreatment.needsVatNumber')); return; }

      // Generate PDF and upload to storage for download link
      const pdfData = buildPdfData(fresh as unknown as InvoiceWithCustomer, company, formatCurrency, locale, statusLabels);
      const blob = await generateInvoicePdf(pdfData, pdfTemplate);

      // No PDF link, no mail: this throws when the upload or the link fails.
      const pdfUrl = await uploadInvoicePdf(supabase.storage.from('invoice-documents'), emailDialogInvoice, blob);

      // Build HTML email with PDF link
      const escaped = emailMessage.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const htmlBody = escaped.replace(/\n/g, '<br/>') +
        `<br/><br/><a href="${pdfUrl}" style="display:inline-block;padding:12px 24px;background:#1e40af;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">📄 ${tl(locale, 'Download faktura PDF', 'Download Invoice PDF')}</a>`;

      await sendEmail.mutateAsync({ to: emailTo, subject: emailSubject, message: `${emailMessage}\n\n${pdfUrl}`, html: htmlBody });
      // The mail is out. A failed status change must not look like a failed
      // send, or the customer gets the invoice twice.
      toast.success(t('pages.invoices.emailSent'));
      setEmailDialogInvoice(null);
      if (emailDialogInvoice.status === 'draft') {
        await updateStatus.mutateAsync({ id: emailDialogInvoice.id, status: 'sent' })
          .catch((err) => { reportError(err, { module: 'invoices', action: 'mark_invoice_sent' }); toast.error(t('pages.invoices.statusNotUpdated')); });
      }
    } catch {
      toast.error(t('pages.invoices.emailSentError'));
    } finally {
      setSendingWithPdf(false);
    }
  };

  const invoices = data ?? [];
  // A sent, unpaid invoice past its due date is overdue. The DB never
  // flips status to 'overdue' (the dashboard computes it the same way from
  // due_date), so we derive it at display time rather than relying on a stored
  // status that is never set — otherwise overdue invoices would be invisible here.
  const isOverdue = (inv: { status: string; due_date?: string | null }) =>
    isInvoicePastDue(inv);
  // A stored 'overdue' with a due date still ahead is only 'sent'.
  const effStatus = (inv: { status: string; due_date?: string | null }) =>
    (isOverdue(inv) ? 'overdue' : inv.status === 'overdue' && inv.due_date ? 'sent' : inv.status);

  const searchFiltered = invoices.filter(inv =>
    inv.invoice_number.toLowerCase().includes(search.toLowerCase()) ||
    inv.customers?.name?.toLowerCase().includes(search.toLowerCase())
  );
  const filteredInvoices = statusFilter === 'all' ? searchFiltered : searchFiltered.filter(inv => effStatus(inv) === statusFilter);
  const draftIdsVisible = filteredInvoices.filter((inv) => inv.status === 'draft').map((inv) => inv.id);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [search, statusFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAllVisibleDrafts = () => {
    setSelectedIds((prev) => prev.size === draftIdsVisible.length ? new Set() : new Set(draftIdsVisible));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleBulkMarkSent = async () => {
    try {
      const requested = selectedIds.size;
      const updated = await bulkMarkSent.mutateAsync(Array.from(selectedIds));
      if (updated < requested) toast.warning(tx(`${updated} af ${requested} blev markeret som sendt. Kun kladder kan markeres.`, `${updated} of ${requested} were marked as sent. Only drafts can be marked.`));
      else toast.success(t('pages.invoices.markedSent'));
      clearSelection();
    } catch { toast.error(t('common.error')); }
  };

  const selectedCustomer = useMemo(() => customers?.find(c => c.id === selectedCustomerId), [customers, selectedCustomerId]);
  // The user's own choice wins; it belongs to one customer and is dropped with it.
  const [vatOverride, setVatOverride] = useState<{ customerId: string; choice: VatChoice } | null>(null);
  const vatInfo = vatOverride && vatOverride.customerId === selectedCustomerId
    ? vatOverride.choice
    : suggestVat(selectedCustomer?.country, selectedCustomer?.customer_type);

  // All money is rounded to øre (2 decimals) so stored subtotal + vat_amount
  // always equals amount — previously vat_amount was saved unrounded
  // (e.g. 24.9975) and drifted from the total in exports/accounting sync.
  const { lineSum: lineSubtotal, subtotal, vatAmount, total: totalAmount } = invoiceTotals(lines, vatInfo.rate, priceMode === 'incl');

  const updateLine = (index: number, field: keyof InvoiceLine, value: string | number) => {
    const updated = [...lines];
    updated[index] = { ...updated[index], [field]: value };
    if (field === 'quantity' || field === 'unit_price') updated[index].total = Number(updated[index].quantity) * Number(updated[index].unit_price);
    setLines(updated);
  };

  const addLine = () => setLines([...lines, { description: '', quantity: 1, unit_price: 0, total: 0 }]);
  const removeLine = (i: number) => setLines(lines.filter((_, idx) => idx !== i));
  const resetForm = () => { setSelectedCustomerId(''); setLines([{ description: '', quantity: 1, unit_price: 0, total: 0 }]); setDueDate(defaultDueDate()); setNotes(''); setPriceMode('excl'); setVatOverride(null); setCreateStep('details'); setShowNewCustomer(false); setLeadSearch(''); };

  // Create invoice directly from a lead — auto-creates a customer if needed
  const handleSelectLead = async (lead: Lead) => {
    setLeadPickerOpen(false);
    if (!lead?.email || !lead?.name) {
      toast.error(t('pages.invoices.selectError'));
      return;
    }
    // Try match existing customer by email
    const existing = customers?.find(c => c.email?.toLowerCase() === lead.email.toLowerCase());
    if (existing) {
      setSelectedCustomerId(existing.id);
      toast.success(t('pages.invoices.customerCreated'));
      return;
    }
    // Pre-fill inline form with lead data (address/city are optional)
    setShowNewCustomer(true);
    autofill.reset();
    setNewCust({
      name: lead.company_name || lead.name,
      email: lead.email,
      country: 'DK',
      customer_type: lead.company_name ? 'business' : 'private',
      vat_number: lead.vat_number || '',
      phone: lead.phone || '',
      address: [lead.address, lead.city].filter(Boolean).join(', '),
    });
  };

  const handleCreate = async () => {
    if (!selectedCustomerId || lines.length === 0) { toast.error(t('pages.invoices.selectError')); return; }
    // Say which line is wrong instead of the generic "select a customer"
    // message, which showed even when a customer was already chosen.
    if (lines.some(l => !l.description.trim() || l.total <= 0)) { toast.error(t('pages.invoices.lineInvalid')); return; }
    try {
      if (missingBuyerVat(vatInfo, selectedCustomer?.vat_number)) { toast.error(t('vatTreatment.needsVatNumber')); return; }
      await createInvoice.mutateAsync({ vat_treatment: vatInfo.treatment, prices_include_vat: priceMode === 'incl', customer_id: selectedCustomerId, lines, subtotal, vat_rate: vatInfo.rate, vat_amount: vatAmount, amount: totalAmount, customer_country: selectedCustomer?.country || 'DK', customer_type: selectedCustomer?.customer_type || 'business', vat_note: vatInfo.note || undefined, due_date: dueDate || defaultDueDate(), notes: notes || undefined });
      toast.success(t('pages.invoices.created_success'));
      resetForm(); setIsCreateOpen(false);
    } catch { toast.error(t('pages.invoices.created_error')); }
  };

  const invoiceStats = useMemo(() => ({
    total: invoices.length,
    paid: sumByCurrency(invoices.filter(i => i.status === 'paid'), i => i.amount, i => i.currency),
    totalAmount: sumByCurrency(invoices, i => i.amount, i => i.currency),
    overdue: invoices.filter(isOverdue).length,
  }), [invoices]);

  return (
    <div className="workspace-theme space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('pages.invoices.title')}</h1>
          <p className="text-muted-foreground">{t('pages.invoices.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {financeSyncAvailable ? (
            <Button
              variant="ghost" size="sm"
              className="gap-1.5 text-muted-foreground"
              disabled={syncFinancePayments.isPending}
              onClick={() => syncFinancePayments.mutate()}
              title={`Synkroniseret via ${financeSyncProvider}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncFinancePayments.isPending ? 'animate-spin' : ''}`} /> Synkronisér nu
            </Button>
          ) : (
            <Button
              variant="ghost" size="sm"
              className="gap-1.5 text-muted-foreground"
              onClick={() => navigate(`/${locale}/app/workspace/connected-apps`)}
            >
              <Plug className="h-3.5 w-3.5" /> {t('pages.invoices.connectPayments')}
            </Button>
          )}
          {/* Template selector with visual color preview */}
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-muted-foreground shrink-0" />
            <Select value={pdfTemplate} onValueChange={(v) => setPdfTemplate(v as InvoiceTemplate)}>
              <SelectTrigger className="w-40 sm:w-52 h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {templateOptions.map(o => {
                  const swatch: Record<string, string> = {
                    modern: 'rgb(30,64,175)', classic: 'rgb(30,30,46)', minimal: 'rgb(0,0,0)', bold: 'rgb(5,150,105)', elegant: 'rgb(109,40,217)',
                  };
                  return (
                    <SelectItem key={o.value} value={o.value}>
                      <span className="flex items-center gap-2">
                        <span className="inline-block h-3 w-3 rounded-full ring-1 ring-border" style={{ background: swatch[o.value] }} />
                        {o.label}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <Dialog open={isCreateOpen} onOpenChange={(open) => { setIsCreateOpen(open); if (!open) resetForm(); }}>
            <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-2" />{t('pages.invoices.newInvoice')}</Button></DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t('pages.invoices.createTitle')}</DialogTitle>
                <DialogDescription>{t('pages.invoices.createSubtitle')}</DialogDescription>
              </DialogHeader>

              <Tabs value={createStep} onValueChange={(v) => setCreateStep(v as 'details' | 'lines')}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="details" className="flex items-center gap-2">
                    <User className="h-4 w-4" />
                    {t('pages.invoices.sender')} & {t('pages.invoices.receiver')}
                  </TabsTrigger>
                  <TabsTrigger value="lines" className="flex items-center gap-2">
                    <FileText className="h-4 w-4" />
                    {t('pages.invoices.invoiceLines')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="details" className="space-y-6 mt-4">
                  {/* Visual template gallery */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <Palette className="h-4 w-4" />
                      {tl(locale, 'Vælg fakturadesign', 'Choose invoice design')}
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {templateOptions.map(o => {
                        const colors: Record<string, { primary: string; bg: string; accent: string }> = {
                          modern: { primary: 'rgb(30,64,175)', bg: 'rgb(248,250,252)', accent: 'rgb(59,130,246)' },
                          classic: { primary: 'rgb(30,30,46)', bg: 'rgb(255,255,255)', accent: 'rgb(100,116,139)' },
                          minimal: { primary: 'rgb(0,0,0)', bg: 'rgb(255,255,255)', accent: 'rgb(107,114,128)' },
                          bold: { primary: 'rgb(5,150,105)', bg: 'rgb(240,253,244)', accent: 'rgb(16,185,129)' },
                          elegant: { primary: 'rgb(109,40,217)', bg: 'rgb(250,245,255)', accent: 'rgb(139,92,246)' },
                        };
                        const c = colors[o.value];
                        const isSelected = pdfTemplate === o.value;
                        return (
                          <button
                            key={o.value}
                            type="button"
                            onClick={() => setPdfTemplate(o.value)}
                            className={`relative rounded-lg border-2 p-2 text-left transition-all hover:scale-[1.02] ${isSelected ? 'border-primary ring-2 ring-primary/20' : 'border-border'}`}
                            style={{ background: c.bg }}
                          >
                            {isSelected && (
                              <div className="absolute top-1 right-1 h-4 w-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                                <Check className="h-3 w-3" />
                              </div>
                            )}
                            <div className="h-1.5 rounded-sm mb-1.5" style={{ background: c.primary }} />
                            <div className="space-y-0.5">
                              <div className="h-1 rounded-sm w-3/4" style={{ background: c.accent, opacity: 0.6 }} />
                              <div className="h-1 rounded-sm w-1/2" style={{ background: c.accent, opacity: 0.4 }} />
                              <div className="h-1 rounded-sm w-2/3" style={{ background: c.accent, opacity: 0.4 }} />
                            </div>
                            <div className="h-1 rounded-sm mt-2" style={{ background: c.primary }} />
                            <p className="text-[10px] font-medium mt-1.5 truncate" style={{ color: c.primary }}>{o.label}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Sender section */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <Building2 className="h-4 w-4" />
                      {t('pages.invoices.sender')}
                    </div>
                    <div className="p-4 rounded-xl border border-border bg-card/50 space-y-3">
                      <div className="flex items-center gap-4">
                        {company?.logo_url ? (
                          <div className="relative group">
                            <img src={company.logo_url} alt="Logo" className="h-16 w-auto max-w-[160px] object-contain rounded-lg border border-border p-1" />
                            <Button variant="ghost" size="sm" className="absolute inset-0 opacity-0 group-hover:opacity-100 bg-background/80 text-xs" onClick={() => logoInputRef.current?.click()}>
                              {t('pages.invoices.changeLogo')}
                            </Button>
                          </div>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => logoInputRef.current?.click()} disabled={uploadingLogo}>
                            <Upload className="h-4 w-4 mr-2" />
                            {uploadingLogo ? '...' : t('pages.invoices.uploadLogo')}
                          </Button>
                        )}
                        <input ref={logoInputRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                        <div>
                          <p className="font-semibold text-foreground">{company?.name || '–'}</p>
                          <p className="text-sm text-muted-foreground">CVR: {company?.cvr || '–'}</p>
                          <p className="text-sm text-muted-foreground">{company?.address || '–'}</p>
                          {company?.email && <p className="text-sm text-muted-foreground">{company.email}</p>}
                        </div>
                      </div>
                      {/* A Danish invoice must show the seller's CVR and address. */}
                      {(!company?.cvr || !company?.address) && (
                        <p className="mt-3 flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          {t('pages.invoices.senderIncomplete')}
                          <a className="ml-auto underline" href={`/${locale}/app/settings/company`}>{t('pages.invoices.senderIncompleteLink')}</a>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Receiver section */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <User className="h-4 w-4" />
                      {t('pages.invoices.receiver')}
                    </div>
                    <div className="p-4 rounded-xl border border-border bg-card/50 space-y-4">
                      {!showNewCustomer ? (
                        <>
                          {/* Lead picker — search and pick a lead to invoice */}
                          <div className="space-y-2">
                            <Label className="flex items-center gap-2"><Users className="h-3.5 w-3.5" />{tl(locale, 'Find lead', 'Find lead')}</Label>
                            <Popover open={leadPickerOpen} onOpenChange={setLeadPickerOpen}>
                              <PopoverTrigger asChild>
                                <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                                  <span className="flex items-center gap-2 text-muted-foreground">
                                    <Search className="h-3.5 w-3.5" />
                                    {tl(locale, 'Søg efter et lead at fakturere…', 'Search a lead to invoice…')}
                                  </span>
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                                <Command shouldFilter={false}>
                                  <CommandInput placeholder={tl(locale, 'Søg navn, email, firma…', 'Search name, email, company…')} value={leadSearch} onValueChange={setLeadSearch} />
                                  <CommandList>
                                    <CommandEmpty>{tl(locale, 'Ingen leads fundet', 'No leads found')}</CommandEmpty>
                                    <CommandGroup>
                                      {leads.slice(0, 25).map((lead: Lead) => (
                                        <CommandItem key={lead.id} value={lead.id} onSelect={() => handleSelectLead(lead)} className="flex items-start justify-between gap-3">
                                          <div className="flex-1 min-w-0">
                                            <div className="font-medium truncate">{lead.name}</div>
                                            <div className="text-xs text-muted-foreground truncate">{lead.email}{lead.company_name ? ` · ${lead.company_name}` : ''}</div>
                                          </div>
                                          <Plus className="h-4 w-4 text-primary shrink-0" />
                                        </CommandItem>
                                      ))}
                                    </CommandGroup>
                                  </CommandList>
                                </Command>
                              </PopoverContent>
                            </Popover>
                            <p className="text-xs text-muted-foreground">{tl(locale, 'Vælger du et lead, oprettes en kunde automatisk.', 'Picking a lead auto-creates a customer.')}</p>
                          </div>

                          <Separator />

                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <Label>{t('pages.invoices.customer')} *</Label>
                              <Popover open={customerPickerOpen} onOpenChange={setCustomerPickerOpen}>
                                <PopoverTrigger asChild>
                                  <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                                    <span className="flex items-center gap-2 text-muted-foreground truncate">
                                      <Building2 className="h-3.5 w-3.5 shrink-0" />
                                      <span className="truncate">
                                        {selectedCustomer ? `${selectedCustomer.name}${selectedCustomer.country ? ` (${selectedCustomer.country})` : ''}` : t('pages.invoices.selectCustomer')}
                                      </span>
                                    </span>
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                                  <Command>
                                    <CommandInput placeholder={tl(locale, 'Søg klient…', 'Search client…')} value={customerSearch} onValueChange={setCustomerSearch} />
                                    <CommandList>
                                      <CommandEmpty>{tl(locale, 'Ingen klienter fundet', 'No clients found')}</CommandEmpty>
                                      <CommandGroup>
                                        {(customers ?? []).map(c => (
                                          <CommandItem
                                            key={c.id}
                                            value={`${c.name} ${c.email ?? ''}`}
                                            onSelect={() => { setSelectedCustomerId(c.id); setCustomerPickerOpen(false); setCustomerSearch(''); }}
                                            className="flex items-center justify-between gap-3"
                                          >
                                            <div className="flex-1 min-w-0">
                                              <div className="font-medium truncate">{c.name} {c.country ? `(${c.country})` : ''}</div>
                                              {c.email && <div className="text-xs text-muted-foreground truncate">{c.email}</div>}
                                            </div>
                                            {selectedCustomerId === c.id && <Check className="h-4 w-4 text-primary shrink-0" />}
                                          </CommandItem>
                                        ))}
                                      </CommandGroup>
                                    </CommandList>
                                  </Command>
                                </PopoverContent>
                              </Popover>
                            </div>
                            <div className="space-y-2">
                              <Label>{t('pages.invoices.dueDate')}</Label>
                              <Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
                            </div>
                          </div>
                          <Button variant="ghost" size="sm" className="text-primary" onClick={() => setShowNewCustomer(true)}>
                            <UserPlus className="h-4 w-4 mr-2" />{t('pages.invoices.createCustomerInline')}
                          </Button>
                        </>
                      ) : (
                        <div className="space-y-3 p-3 rounded-lg border border-primary/20 bg-primary/5">
                          <CvrLookupField onResult={handleCompanyFound} />
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <Label className="text-xs">{t('pages.invoices.newCustomerName')} *</Label>
                              <Input value={newCust.name} onChange={e => setNewCust({ ...newCust, name: e.target.value })} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">{t('pages.invoices.newCustomerEmail')} *</Label>
                              <Input type="email" value={newCust.email} onChange={e => setNewCust({ ...newCust, email: e.target.value })} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">{t('pages.invoices.newCustomerCountry')}</Label>
                              <Input value={newCust.country} onChange={e => setNewCust({ ...newCust, country: e.target.value })} placeholder="DK" />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">{t('pages.invoices.newCustomerType')}</Label>
                              <Select value={newCust.customer_type} onValueChange={v => setNewCust({ ...newCust, customer_type: v })}>
                                <SelectTrigger><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="business">{t('pages.invoices.business')}</SelectItem>
                                  <SelectItem value="private">{t('pages.invoices.private')}</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">{tl(locale, 'Telefon', 'Phone')} <span className="text-muted-foreground">({tl(locale, 'valgfri', 'optional')})</span></Label>
                              <Input value={newCust.phone} onChange={e => setNewCust({ ...newCust, phone: e.target.value })} />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">{t('pages.invoices.newCustomerVat')} <span className="text-muted-foreground">({tl(locale, 'valgfri', 'optional')})</span></Label>
                              <Input value={newCust.vat_number} onChange={e => setNewCust({ ...newCust, vat_number: e.target.value })} />
                            </div>
                            <div className="space-y-1 sm:col-span-2">
                              <Label className="text-xs">{tl(locale, 'Adresse', 'Address')} <span className="text-muted-foreground">({tl(locale, 'valgfri', 'optional')})</span></Label>
                              <Input value={newCust.address} onChange={e => setNewCust({ ...newCust, address: e.target.value })} placeholder={tl(locale, 'Hovedgaden 1, 1000 København', 'Main St 1, 1000 Copenhagen')} />
                            </div>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {tl(locale, 'Bekræft kunden nedenfor, før du kan fortsætte til fakturalinjer.', 'Confirm the customer below before you can continue to invoice lines.')}
                          </p>
                          <div className="flex gap-2">
                            <Button size="sm" onClick={handleCreateCustomerInline} disabled={createCustomer.isPending || !newCust.name || !newCust.email}>
                              {createCustomer.isPending ? t('pages.invoices.creatingCustomer') : t('pages.invoices.customerCreated').split(' ')[0]}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setShowNewCustomer(false)}>{t('common.cancel')}</Button>
                          </div>
                        </div>
                      )}

                      {selectedCustomer && (
                        <div className="p-3 rounded-lg border border-primary/20 bg-primary/5 text-sm">
                          <p className="font-medium">{selectedCustomer.name}</p>
                          <p className="text-muted-foreground">{selectedCustomer.email}</p>
                          <p className="text-muted-foreground">{t('pages.invoices.country')}: {selectedCustomer.country || 'DK'} · {t('pages.invoices.type')}: {selectedCustomer.customer_type === 'business' ? t('pages.invoices.business') : t('pages.invoices.private')}</p>
                          <p className="font-medium mt-1">{t('pages.invoices.vat')}: {vatInfo.rate}% {vatInfo.note && `– ${vatInfo.note}`}</p>
                        </div>
                      )}

                      {selectedCustomer && (
                        <VatTreatmentFields value={vatInfo} onChange={choice => setVatOverride({ customerId: selectedCustomer.id, choice })} />
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button onClick={() => {
                      if (!selectedCustomerId) { toast.error(t('pages.invoices.selectError')); return; }
                      setCreateStep('lines');
                    }}>
                      {t('auth.nextStep')} →
                    </Button>
                  </div>
                </TabsContent>

                <TabsContent value="lines" className="space-y-6 mt-4">
                  <div className="space-y-2">
                    <Label>{t('pages.invoices.priceType')}</Label>
                    <Select value={priceMode} onValueChange={(v) => setPriceMode(v as 'excl' | 'incl')}>
                      <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="excl">{t('pages.invoices.priceExcl')}</SelectItem>
                        <SelectItem value="incl">{t('pages.invoices.priceIncl')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-3">
                    <Label>{t('pages.invoices.invoiceLines')}</Label>
                    {lines.map((line, i) => (
                      <div key={i} className="grid gap-2 grid-cols-[1fr_80px_100px_100px_32px] items-end">
                        <div>{i === 0 && <Label className="text-xs text-muted-foreground">{t('pages.invoices.description')}</Label>}<Input aria-label={`${t('pages.invoices.description')} ${i + 1}`} value={line.description} onChange={e => updateLine(i, 'description', e.target.value)} placeholder={t('pages.invoices.productPlaceholder')} /></div>
                        <div>{i === 0 && <Label className="text-xs text-muted-foreground">{t('pages.invoices.quantity')}</Label>}<DecimalInput aria-label={`${t('pages.invoices.quantity')} ${i + 1}`} min={0} value={line.quantity} onValueChange={v => updateLine(i, 'quantity', v)} /></div>
                        <div>{i === 0 && <Label className="text-xs text-muted-foreground">{t('pages.invoices.unitPrice')}</Label>}<DecimalInput aria-label={`${t('pages.invoices.unitPrice')} ${i + 1}`} min={0} value={line.unit_price} onValueChange={v => updateLine(i, 'unit_price', v)} /></div>
                        <div>{i === 0 && <Label className="text-xs text-muted-foreground">{t('pages.invoices.lineTotal')}</Label>}<Input value={formatCurrency(line.total)} readOnly className="bg-muted/50" /></div>
                        <Button variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => removeLine(i)} disabled={lines.length <= 1} className="h-10 w-10"><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    ))}
                    <Button variant="outline" size="sm" onClick={addLine}><Plus className="h-3 w-3 mr-1" />{t('pages.invoices.addLine')}</Button>
                  </div>

                  <Separator />

                  <div className="space-y-2 text-sm max-w-xs ml-auto">
                    {priceMode === 'incl' && <div className="flex justify-between text-muted-foreground"><span>{t('pages.invoices.lineSubtotalIncl')}</span><span>{formatCurrency(lineSubtotal)}</span></div>}
                    <div className="flex justify-between"><span>{t('pages.invoices.subtotal')}</span><span className="font-medium">{formatCurrency(subtotal)}</span></div>
                    <div className="flex justify-between"><span>{t('pages.invoices.vatAmount')} ({vatInfo.rate}%)</span><span className="font-medium">{formatCurrency(vatAmount)}</span></div>
                    <Separator />
                    <div className="flex justify-between text-base font-bold text-primary"><span>{t('pages.invoices.totalInclVat')}</span><span>{formatCurrency(totalAmount)}</span></div>
                  </div>

                  <div className="space-y-2"><Label>{t('pages.invoices.notes')}</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('pages.invoices.notesPlaceholder')} rows={2} /></div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setCreateStep('details')}>← {t('auth.back')}</Button>
                    <Button onClick={handleCreate} disabled={createInvoice.isPending} className="flex-1">{createInvoice.isPending ? t('pages.invoices.creating') : t('pages.invoices.createCta')}</Button>
                  </div>
                </TabsContent>
              </Tabs>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Stats */}
      <WorkspaceFrame>
        <WorkspaceGradientSurface className="p-4">
          <div className="grid gap-3 md:grid-cols-4">
            <WorkspaceTile label={t('pages.invoices.totalInvoices')} value={invoiceStats.total} active />
            <WorkspaceTile label={t('pages.invoices.paid')} value={withOtherCurrencies(formatCurrency(invoiceStats.paid.dkk), invoiceStats.paid.dkk, invoiceStats.paid.other)} />
            <WorkspaceTile label={t('pages.invoices.totalAmount')} value={withOtherCurrencies(formatCurrency(invoiceStats.totalAmount.dkk), invoiceStats.totalAmount.dkk, invoiceStats.totalAmount.other)} />
            <WorkspaceTile label={t('pages.invoices.overdue')} value={invoiceStats.overdue} />
          </div>
        </WorkspaceGradientSurface>
      </WorkspaceFrame>

      {/* Search & Filter */}
      <div className="flex items-center gap-4 flex-wrap">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder={t('pages.invoices.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
        </div>
        <SegmentedControl
          layoutId="invoicesStatusPill"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: 'all', label: t('common.all') },
            { value: 'draft', label: t('pages.invoices.statusDraft') },
            { value: 'sent', label: t('pages.invoices.statusSent') },
            { value: 'paid', label: t('pages.invoices.statusPaid') },
            { value: 'overdue', label: t('pages.invoices.statusOverdue') },
          ]}
        />
      </div>

      {draftIdsVisible.length > 0 && (
        <div className="flex items-center gap-3">
          <Checkbox
            checked={selectedIds.size > 0 && selectedIds.size === draftIdsVisible.length}
            onCheckedChange={selectAllVisibleDrafts}
            aria-label={t('common.selectAllVisible').replace('{count}', String(draftIdsVisible.length))}
          />
          <span className="text-xs text-muted-foreground">
            {t('common.selectAllVisible').replace('{count}', String(draftIdsVisible.length))}
          </span>
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2 ml-auto">
              <span className="text-xs text-muted-foreground">
                {t('common.selected').replace('{count}', String(selectedIds.size))}
              </span>
              <Button size="sm" variant="outline" onClick={handleBulkMarkSent}>{t('pages.invoices.markSelectedSent')}</Button>
              <Button size="sm" variant="ghost" onClick={clearSelection}>{t('common.cancel')}</Button>
            </div>
          )}
        </div>
      )}

      {/* Table */}
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>{t('pages.invoices.invoiceNo')}</TableHead>
              <TableHead>{t('pages.invoices.customer')}</TableHead>
              <TableHead className="text-right">{t('pages.invoices.subtotal')}</TableHead>
              <TableHead className="text-right">{t('pages.invoices.vatAmount')}</TableHead>
              <TableHead className="text-right">{t('pages.invoices.lineTotal')}</TableHead>
              <TableHead>{t('pages.invoices.status')}</TableHead>
              <TableHead>{t('pages.invoices.issued')}</TableHead>
              <TableHead className="text-right">{t('pages.invoices.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? Array.from({ length: 5 }).map((_, i) => (
              <TableRow key={i}>{Array.from({ length: 9 }).map((_, j) => <TableCell key={j}><Skeleton className="h-4 w-20" /></TableCell>)}</TableRow>
            )) : filteredInvoices.length === 0 ? (
              <TableRow><TableCell colSpan={9}>
                <EmptyState
                  bare
                  icon={FileText}
                  title={error ? t('pages.invoices.fetchError') : t('pages.invoices.empty')}
                  action={!error ? { label: t('pages.invoices.newInvoice'), onClick: () => setIsCreateOpen(true), icon: Plus } : undefined}
                />
              </TableCell></TableRow>
            ) : filteredInvoices.map(invoice => (
              <TableRow key={invoice.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelectedInvoice(invoice)}>
                <TableCell onClick={(e) => e.stopPropagation()}>
                  {invoice.status === 'draft' && (
                    <Checkbox
                      checked={selectedIds.has(invoice.id)}
                      onCheckedChange={() => toggleSelect(invoice.id)}
                      aria-label={invoice.invoice_number}
                    />
                  )}
                </TableCell>
                <TableCell className="font-mono font-medium">{invoice.invoice_number}</TableCell>
                <TableCell>{invoice.customers?.name || '–'}</TableCell>
                <TableCell className="text-right">{formatCurrency(Number(invoice.subtotal || 0), invoice.currency)}</TableCell>
                <TableCell className="text-right">{formatCurrency(Number(invoice.vat_amount || 0), invoice.currency)}</TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(Number(invoice.amount), invoice.currency)}</TableCell>
                <TableCell><StatusBadge status={effStatus(invoice)} label={statusLabels[effStatus(invoice)]} /></TableCell>
                <TableCell className="text-muted-foreground">{invoice.issued_at ? new Date(invoice.issued_at).toLocaleDateString(dateLocaleTag()) : '–'}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1" onClick={e => e.stopPropagation()}>
                    {invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                      <Button variant="ghost" size="icon" title={tl(locale, 'Åbn Stripe-betaling', 'Open Stripe payment')} disabled={createCheckout.isPending} onClick={() => openStripeCheckout(invoice.id)}>
                        <ExternalLink className="h-4 w-4" />
                      </Button>
                    )}
                    {invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                      // Registers a payment for the full remaining amount, so ask
                      // first — it used to happen on a single stray click, even
                      // on drafts that were never sent.
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="icon" title={t('profile.markAsPaid')}>
                            <DollarSign className="h-4 w-4 text-success" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>{t('pages.invoices.confirmMarkPaidTitle')}</AlertDialogTitle>
                            <AlertDialogDescription>
                              {t('pages.invoices.confirmMarkPaidDesc')} ({invoice.invoice_number} · {allPayments ? formatCurrency(owedOn(invoice), invoice.currency) : '…'}){invoice.status === 'draft' ? ' — ' + t('pages.invoices.confirmMarkPaidDraft') : ''}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                            <AlertDialogAction disabled={!allPayments} onClick={async () => {
                              try { await updateStatus.mutateAsync({ id: invoice.id, status: 'paid' }); toast.success(t3('Markeret som betalt', 'Marked as paid', 'Als bezahlt markiert')); } catch { toast.error(t('common.error')); }
                            }}>{t('profile.markAsPaid')}</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                    <Button variant="ghost" size="icon" title={t('pages.invoices.sendEmail')} onClick={() => openEmailDialog(invoice)}>
                      <Send className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" title={t('pages.invoices.generatePdf')} onClick={() => handleDownloadPdf(invoice)}>
                      <Download className="h-4 w-4" />
                    </Button>
                    {/* An issued invoice is an accounting record: only drafts
                        can be deleted, the rest are cancelled or credited. */}
                    {invoice.status === 'draft' && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon" title={t('common.delete') || 'Slet'} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t('common.confirmDelete') || t3("Slet faktura?", "Delete invoice?", "Rechnung löschen?")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {(t('common.confirmDeleteDesc') || t3("Denne handling kan ikke fortrydes.", "This action cannot be undone.", "Diese Aktion kann nicht rückgängig gemacht werden."))} ({invoice.invoice_number})
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={async () => {
                              try {
                                await deleteInvoice.mutateAsync(invoice.id);
                                toast.success(t('common.deleted') || 'Slettet');
                              } catch (err) {
                                toast.error(getErrorMessage(err) || t('common.error'));
                              }
                            }}
                          >
                            {t('common.delete') || 'Slet'}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>

      {/* Email send dialog */}
      <Dialog open={!!emailDialogInvoice} onOpenChange={(open) => { if (!open) setEmailDialogInvoice(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />{t('pages.invoices.sendEmailTitle')}</DialogTitle>
            <DialogDescription>{t('pages.invoices.sendEmailSubtitle')}</DialogDescription>
          </DialogHeader>
          {gmailLoading ? (
            <div className="py-8 flex justify-center"><Skeleton className="h-8 w-48" /></div>
          ) : !gmailAccount ? (
            <div className="py-6 space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-lg bg-destructive/10 border border-destructive/20">
                <AlertCircle className="h-5 w-5 text-destructive mt-0.5 shrink-0" />
                <div>
                  <p className="font-medium text-foreground">{t('pages.invoices.noEmailConnected')}</p>
                  <p className="text-sm text-muted-foreground mt-1">{t('pages.invoices.noEmailConnectedDesc')}</p>
                </div>
              </div>
              <Button className="w-full" onClick={() => { setEmailDialogInvoice(null); window.location.href = `/${window.location.pathname.split('/')[1]}/app/email/emails`; }}>
                <ExternalLink className="h-4 w-4 mr-2" />{t('pages.invoices.goToEmail')}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-xs text-muted-foreground">
                  {t('pages.invoices.sendEmail')}: <span className="font-medium text-foreground">{gmailAccount.email_address}</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <FileText className="h-3.5 w-3.5" />
                  {tl(locale, 'PDF vedhæftes som link', 'PDF attached as link')}
                </div>
              </div>

              {/* Template selector for email PDF */}
              <div className="flex items-center gap-2">
                <Label className="text-xs whitespace-nowrap">{tl(locale, 'PDF skabelon', 'PDF Template')}:</Label>
                <Select value={pdfTemplate} onValueChange={(v) => setPdfTemplate(v as InvoiceTemplate)}>
                  <SelectTrigger className="h-8 text-xs flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {templateOptions.map(o => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2"><Label>{t('pages.invoices.recipientEmail')}</Label><Input value={emailTo} onChange={e => setEmailTo(e.target.value)} /></div>
              <div className="space-y-2"><Label>{t('pages.invoices.emailSubject')}</Label><Input value={emailSubject} onChange={e => setEmailSubject(e.target.value)} /></div>
              <div className="space-y-2"><Label>{t('pages.invoices.emailMessage')}</Label><Textarea value={emailMessage} onChange={e => setEmailMessage(e.target.value)} rows={8} /></div>
              <Button onClick={handleSendEmail} disabled={sendingWithPdf || !emailTo} className="w-full">
                {sendingWithPdf ? t('pages.invoices.sending') : <><Send className="h-4 w-4 mr-2" />{t('pages.invoices.sendCta')}</>}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmPaid} onOpenChange={(open) => { if (!open) setConfirmPaid(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('pages.invoices.confirmMarkPaidTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('pages.invoices.confirmMarkPaidDesc')} ({confirmPaid?.invoice_number} · {confirmPaid && allPayments ? formatCurrency(owedOn(confirmPaid), confirmPaid.currency) : '…'}){confirmPaid?.status === 'draft' ? ' — ' + t('pages.invoices.confirmMarkPaidDraft') : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={!allPayments} onClick={async () => {
              const invoice = confirmPaid;
              if (!invoice) return;
              try {
                await updateStatus.mutateAsync({ id: invoice.id, status: 'paid' });
                setSelectedInvoice(current => current && current.id === invoice.id ? { ...current, status: 'paid' } : current);
                toast.success(t3('Markeret som betalt', 'Marked as paid', 'Als bezahlt markiert'));
              } catch { toast.error(t('common.error')); }
            }}>{t('profile.markAsPaid')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Invoice detail Sheet with edit */}
      <Sheet open={!!selectedInvoice} onOpenChange={(open) => { if (!open) { setSelectedInvoice(null); setEditingInvoice(null); } }}>
        <SheetContent className="sm:max-w-lg overflow-y-auto">
          {selectedInvoice && !editingInvoice && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  {t('pages.invoices.invoiceNo')} {selectedInvoice.invoice_number}
                </SheetTitle>
              </SheetHeader>
              <div className="space-y-6 mt-6">
                {/* Status & actions */}
                <div className="flex items-center gap-3">
                  <StatusBadge status={effStatus(selectedInvoice)} label={statusLabels[effStatus(selectedInvoice)]} />
                  {selectedInvoice.status !== 'paid' && selectedInvoice.status !== 'cancelled' && (
                    <Select value={effStatus(selectedInvoice)} onValueChange={async (v) => {
                      // Marking paid registers a payment: same confirmation as in the list.
                      if (v === 'paid') { setConfirmPaid(selectedInvoice); return; }
                      try {
                        await updateStatus.mutateAsync({ id: selectedInvoice.id, status: v });
                        setSelectedInvoice({ ...selectedInvoice, status: v as InvoiceWithCustomer['status'] });
                        toast.success(t('pipeline.leadUpdated'));
                      } catch { toast.error(t('common.error')); }
                    }}>
                      <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {selectedInvoice.status === 'draft' && <SelectItem value="draft">{statusLabels.draft}</SelectItem>}
                        <SelectItem value="sent">{statusLabels.sent}</SelectItem>
                        <SelectItem value="paid">{statusLabels.paid}</SelectItem>
                        {effStatus(selectedInvoice) === 'overdue' && <SelectItem value="overdue">{statusLabels.overdue}</SelectItem>}
                        <SelectItem value="cancelled">{statusLabels.cancelled}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>

                {/* Customer info */}
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground uppercase">{t('pages.invoices.customer')}</Label>
                  <div className="p-3 rounded-lg border border-border bg-card/50">
                    <p className="font-medium">{selectedInvoice.customers?.name || '–'}</p>
                    <p className="text-sm text-muted-foreground">{selectedInvoice.customers?.email || ''}</p>
                  </div>
                </div>

                {/* Source: quote and deal this invoice traces back to */}
                {(selectedInvoice.quotes || selectedInvoice.quotes?.deal_id) && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedInvoice.quotes && (
                      <RelationshipChip icon={FileText} label={tl(locale, 'Tilbud', 'Quote')} value={selectedInvoice.quotes.title} />
                    )}
                    {selectedInvoice.quotes?.deal_id && (() => {
                      const deal = allDeals?.find((d) => d.id === selectedInvoice.quotes!.deal_id);
                      return deal ? (
                        <RelationshipChip icon={Briefcase} label={t('pages.deals.title')} value={deal.title} href={`/${locale}/app/crm/deals`} />
                      ) : null;
                    })()}
                  </div>
                )}

                {/* Dates */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('pages.invoices.issued')}</Label>
                    <p className="text-sm font-medium">{selectedInvoice.issued_at ? new Date(selectedInvoice.issued_at).toLocaleDateString(dateLocaleTag()) : '–'}</p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('pages.invoices.dueDate')}</Label>
                    <p className="text-sm font-medium">{selectedInvoice.due_date ? new Date(selectedInvoice.due_date).toLocaleDateString(dateLocaleTag()) : '–'}</p>
                  </div>
                </div>

                <Separator />

                {/* Lines */}
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground uppercase">{t('pages.invoices.invoiceLines')}</Label>
                  <div className="space-y-1">
                    {((selectedInvoice.lines as unknown as InvoiceLine[]) || []).map((l, i) => (
                      <div key={i} className="flex justify-between text-sm py-1.5 border-b border-border/50 last:border-0">
                        <span>{l.description} <span className="text-muted-foreground">×{l.quantity}</span></span>
                        <span className="font-medium">{formatCurrency(l.total, selectedInvoice.currency)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <Separator />

                {/* Totals */}
                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between"><span className="text-muted-foreground">{t('pages.invoices.subtotal')}</span><span>{formatCurrency(Number(selectedInvoice.subtotal || 0), selectedInvoice.currency)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">{t('pages.invoices.vatAmount')} ({selectedInvoice.vat_rate || 0}%)</span><span>{formatCurrency(Number(selectedInvoice.vat_amount || 0), selectedInvoice.currency)}</span></div>
                  {selectedInvoice.vat_note && <p className="text-xs text-muted-foreground italic">{selectedInvoice.vat_note}</p>}
                  <div className="flex justify-between font-bold text-base text-primary pt-2 border-t border-border">
                    <span>{t('pages.invoices.totalInclVat')}</span>
                    <span>{formatCurrency(Number(selectedInvoice.amount), selectedInvoice.currency)}</span>
                  </div>
                </div>

                {selectedInvoice.notes && (
                  <>
                    <Separator />
                    <div>
                      <Label className="text-xs text-muted-foreground">{t('pages.invoices.notes')}</Label>
                      <p className="text-sm mt-1">{selectedInvoice.notes}</p>
                    </div>
                  </>
                )}

                {/* Payment history — payments.invoice_id already exists and
                    usePayments() is already loaded elsewhere in the app; this
                    was previously fetched but never shown here. */}
                {(() => {
                  const invoicePayments = (allPayments ?? []).filter((p) => p.invoice_id === selectedInvoice.id);
                  if (invoicePayments.length === 0) return null;
                  return (
                    <>
                      <Separator />
                      <div className="space-y-2">
                        <Label className="text-xs text-muted-foreground uppercase">{t('payments.title')}</Label>
                        {invoicePayments.map((p) => (
                          <div key={p.id} className="flex items-center gap-2 text-sm">
                            <CreditCard className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            <span className="flex-1">{formatCurrency(Number(p.amount), selectedInvoice.currency)}</span>
                            <span className="text-xs text-muted-foreground">{p.paid_at ? new Date(p.paid_at).toLocaleDateString(dateLocaleTag()) : '–'}</span>
                            <StatusBadge status={p.status} />
                          </div>
                        ))}
                      </div>
                    </>
                  );
                })()}

                {/* Action buttons */}
                <div className="flex gap-2 pt-4 flex-wrap">
                  {selectedInvoice.status === 'draft' && (
                    <Button variant="outline" className="flex-1" onClick={() => {
                      setEditingInvoice({
                        ...selectedInvoice,
                        editLines: withLineTotals((selectedInvoice.lines as unknown as InvoiceLine[]) || []),
                        editDueDate: selectedInvoice.due_date || '',
                        editNotes: selectedInvoice.notes || '',
                        editVat: null,
                      });
                    }}>
                      <FileText className="h-4 w-4 mr-2" />{t('common.edit') || 'Rediger'}
                    </Button>
                  )}
                  <Button variant="outline" className="flex-1" onClick={() => handleDownloadPdf(selectedInvoice)}>
                    <Download className="h-4 w-4 mr-2" />{t('pages.invoices.generatePdf')}
                  </Button>
                  <Button variant="outline" className="flex-1" onClick={() => { openEmailDialog(selectedInvoice); setSelectedInvoice(null); }}>
                    <Send className="h-4 w-4 mr-2" />{t('pages.invoices.sendEmail')}
                  </Button>
                </div>
              </div>
            </>
          )}
          {editingInvoice && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  {t('common.edit') || 'Rediger'}: {editingInvoice.invoice_number}
                </SheetTitle>
              </SheetHeader>
              <div className="space-y-4 mt-6">
                <div className="space-y-2">
                  <Label>{t('pages.invoices.dueDate')}</Label>
                  <Input type="date" value={editingInvoice.editDueDate} onChange={e => setEditingInvoice({ ...editingInvoice, editDueDate: e.target.value })} />
                </div>

                <div className="space-y-2">
                  <Label>{t('pages.invoices.invoiceLines')}</Label>
                  {editingInvoice.editLines.map((line, i) => (
                    <div key={i} className="grid gap-2 grid-cols-[1fr_60px_80px_32px] items-end">
                      <Input value={line.description} onChange={e => {
                        const updated = [...editingInvoice.editLines];
                        updated[i] = { ...updated[i], description: e.target.value };
                        setEditingInvoice({ ...editingInvoice, editLines: updated });
                      }} />
                      <DecimalInput aria-label={`${t('pages.invoices.quantity')} ${i + 1}`} min={0} value={line.quantity} onValueChange={qty => {
                        const updated = [...editingInvoice.editLines];
                        updated[i] = { ...updated[i], quantity: qty, total: qty * updated[i].unit_price };
                        setEditingInvoice({ ...editingInvoice, editLines: updated });
                      }} />
                      <DecimalInput aria-label={`${t('pages.invoices.unitPrice')} ${i + 1}`} min={0} value={line.unit_price} onValueChange={price => {
                        const updated = [...editingInvoice.editLines];
                        updated[i] = { ...updated[i], unit_price: price, total: updated[i].quantity * price };
                        setEditingInvoice({ ...editingInvoice, editLines: updated });
                      }} />
                      <Button variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => {
                        setEditingInvoice({ ...editingInvoice, editLines: editingInvoice.editLines.filter((_, idx) => idx !== i) });
                      }} disabled={editingInvoice.editLines.length <= 1}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <Button variant="outline" size="sm" onClick={() => {
                    setEditingInvoice({ ...editingInvoice, editLines: [...editingInvoice.editLines, { description: '', quantity: 1, unit_price: 0, total: 0 }] });
                  }}><Plus className="h-3 w-3 mr-1" />{t('pages.invoices.addLine')}</Button>
                </div>

                <div className="space-y-2">
                  <VatTreatmentFields value={editingInvoice.editVat ?? storedVat(editingInvoice)} onChange={editVat => setEditingInvoice({ ...editingInvoice, editVat })} />
                </div>

                <div className="space-y-2">
                  <Label>{t('pages.invoices.notes')}</Label>
                  <Textarea value={editingInvoice.editNotes} onChange={e => setEditingInvoice({ ...editingInvoice, editNotes: e.target.value })} rows={3} />
                </div>

                <div className="flex gap-2 pt-4">
                  <Button variant="outline" onClick={() => setEditingInvoice(null)}>{t('common.cancel') || 'Annuller'}</Button>
                  <Button className="flex-1" disabled={savingEdit} onClick={async () => {
                    setSavingEdit(true);
                    try {
                      const editLines = editingInvoice.editLines;
                      if (editLines.length === 0 || editLines.some(l => !l.description?.trim() || !(l.total >= 0)) || !(editLines.reduce((s, l) => s + l.total, 0) > 0)) { toast.error(t('pages.invoices.lineInvalid')); return; }
                      const editVat = editingInvoice.editVat;
                      if (editVat && missingBuyerVat(editVat, editingInvoice.customers?.vat_number)) { toast.error(t('vatTreatment.needsVatNumber')); return; }
                      const editVatRate = editVat?.rate ?? editingInvoice.vat_rate ?? 25;
                      const rateChanged = editVatRate !== (editingInvoice.vat_rate ?? 25);
                      const inclusive = linesIncludeVat({ ...editingInvoice, lines: withLineTotals((editingInvoice.lines as unknown as InvoiceLine[]) || []) });
                      const totals = invoiceTotals(editLines, editVatRate, inclusive);

                      const { error } = await supabase.from('invoices').update({
                        // Untouched lines are not rewritten: someone else may have changed them.
                        ...(JSON.stringify(editLines) === JSON.stringify(withLineTotals((editingInvoice.lines as unknown as InvoiceLine[]) || []))
                          ? {} : { lines: editLines as unknown as Tables<'invoices'>['lines'] }),
                        // A note or date edit must not move the agreed price by rounding.
                        ...(!rateChanged && sameAmounts(editLines, withLineTotals((editingInvoice.lines as unknown as InvoiceLine[]) || []))
                          ? {} : { subtotal: totals.subtotal, vat_amount: totals.vatAmount, amount: totals.total, prices_include_vat: inclusive }),
                        ...(editVat ? { vat_treatment: editVat.treatment, vat_rate: editVat.rate, vat_note: editVat.note || null } : {}),
                        due_date: editingInvoice.editDueDate || defaultDueDate(),
                        notes: editingInvoice.editNotes || null,
                      }).eq('id', editingInvoice.id).eq('status', 'draft').select('id').single();
                      if (error) throw error;
                      toast.success(t('common.saved') || 'Gemt');
                      setEditingInvoice(null);
                      setSelectedInvoice(null);
                      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
                    } catch (err) {
                      toast.error(getErrorMessage(err) || t('common.error'));
                    } finally {
                      setSavingEdit(false);
                    }
                  }}>{savingEdit ? t('common.loading') : (t('common.save') || 'Gem')}</Button>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
