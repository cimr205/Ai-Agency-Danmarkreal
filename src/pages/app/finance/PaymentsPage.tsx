import { sumByCurrency, withOtherCurrencies } from '@/lib/money';
import { useState, useCallback, useMemo } from 'react';
import { usePayments, useCreatePayment, useInvoices, sumReceived } from '@/hooks/api/useFinance';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/shared/EmptyState';
import { Plus, CreditCard, Building2, Smartphone, Download } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';
import { formatDocumentAmount } from '@/contexts/CurrencyContext';
import { WorkspaceFrame, WorkspaceGradientSurface } from '@/components/workspace/WorkspacePanel';
import { WorkspaceTile } from '@/components/workspace/Tile';
import { SegmentedControl } from '@/components/workspace/SegmentedControl';
import { dateLocaleTag, tx } from '@/lib/inlineI18n';

const paymentMethods = [
  { value: 'bank_transfer', label: 'bankTransfer', icon: Building2 },
  { value: 'stripe', label: 'Stripe', icon: CreditCard, raw: true },
  { value: 'quickpay', label: 'QuickPay', icon: CreditCard, raw: true },
  { value: 'mobilepay', label: 'MobilePay', icon: Smartphone, raw: true },
];

export default function PaymentsPage() {
  const { t, locale } = useI18n();
  const formatCurrency = formatDocumentAmount;

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [statusFilter, setStatusFilter] = useState('all');

  const { data: payments, isLoading, error } = usePayments();
  const { data: invoices } = useInvoices();
  const createPayment = useCreatePayment();

  const statusLabels: Record<string, string> = {
    pending: t('payments.pending'),
    completed: t('payments.completed'),
    failed: t('payments.failed'),
  };

  const methodLabels: Record<string, string> = {
    bank_transfer: t('payments.bankTransfer'),
    stripe: 'Stripe',
    quickpay: 'QuickPay',
    mobilepay: 'MobilePay',
    manual: t('payments.manual'),
  };

  const allPayments = payments ?? [];
  const filteredPayments = statusFilter === 'all' ? allPayments : allPayments.filter(p => p.status === statusFilter);
  const completedPayments = allPayments.filter(p => p.status === 'completed' && !p.reversed_at);
  const pendingPayments = allPayments.filter(p => p.status === 'pending');
  const totalCompleted = sumByCurrency(completedPayments, p => p.amount, p => p.invoices?.currency);

  const unpaidInvoices = invoices?.filter(i => i.status !== 'paid' && i.status !== 'cancelled') ?? [];
  const selectedInvoice = unpaidInvoices.find(i => i.id === selectedInvoiceId);
  const remainingOn = (inv: { id: string; amount: number | string }) =>
    Math.max(0, Math.round((Number(inv.amount) - sumReceived(allPayments.filter(p => p.invoice_id === inv.id))) * 100) / 100);

  const handleCreate = async () => {
    if (!selectedInvoiceId || !amount) {
      toast.error(t('payments.selectError'));
      return;
    }
    try {
      await createPayment.mutateAsync({
        invoice_id: selectedInvoiceId,
        amount: parseFloat(amount),
        payment_method: method,
        status: 'completed',
      });
      toast.success(t('payments.success'));
      setSelectedInvoiceId('');
      setAmount('');
      setMethod('bank_transfer');
      setIsCreateOpen(false);
    } catch {
      toast.error(t('payments.error'));
    }
  };

  const handleExport = useCallback(() => {
    if (allPayments.length === 0) return;
    const csv = ["Invoice,Method,Amount,Currency,Status,Paid", ...allPayments.map(p =>
      `${p.invoices?.invoice_number || ''},${p.payment_method || ''},${p.amount},${p.invoices?.currency || 'DKK'},${p.status},${p.paid_at ? new Date(p.paid_at).toLocaleDateString(dateLocaleTag()) : ''}`
    )].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [allPayments]);

  return (
    <div className="workspace-theme space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('payments.title')}</h1>
          <p className="text-muted-foreground">{t('payments.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {allPayments.length > 0 && (
            <Button variant="outline" size="sm" onClick={handleExport} className="gap-2">
              <Download className="h-4 w-4" /> {t('payments.exportHistory')}
            </Button>
          )}
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger asChild><Button><Plus className="h-4 w-4 mr-2" />{t('payments.registerPayment')}</Button></DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t('payments.registerTitle')}</DialogTitle>
                <DialogDescription>{t('payments.registerDesc')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>{t('payments.invoice')} *</Label>
                  <Select value={selectedInvoiceId} onValueChange={(v) => {
                    setSelectedInvoiceId(v);
                    const inv = unpaidInvoices.find(i => i.id === v);
                    if (inv) setAmount(payments ? String(remainingOn(inv)) : '');
                  }}>
                    <SelectTrigger><SelectValue placeholder={t('payments.selectInvoice')} /></SelectTrigger>
                    <SelectContent>
                      {unpaidInvoices.length === 0 && (
                        <div className="px-3 py-2 text-sm text-muted-foreground">{t('payments.noUnpaidInvoices')}</div>
                      )}
                      {unpaidInvoices.map(inv => (
                        <SelectItem key={inv.id} value={inv.id}>
                          {inv.invoice_number} – {formatCurrency(Number(inv.amount), inv.currency)} ({inv.customers?.name || '–'})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>{t('payments.paymentMethod')} *</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {paymentMethods.map(m => {
                      const Icon = m.icon;
                      return (
                        <button
                          key={m.value}
                          onClick={() => setMethod(m.value)}
                          className={`flex items-center gap-2 p-3 rounded-lg border text-sm font-medium transition-colors ${
                            method === m.value
                              ? 'border-primary bg-primary/5 text-primary'
                              : 'border-border hover:bg-muted/50'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                          {m.raw ? m.label : t(`payments.${m.label}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>{t('payments.amount')} *</Label>
                  <Input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="10000" />
                  {selectedInvoice && (
                    <p className="text-xs text-muted-foreground">{t('payments.invoiceAmount')}: {formatCurrency(Number(selectedInvoice.amount), selectedInvoice.currency)} {payments ? <> · {tx('Udestående', 'Outstanding')}: {formatCurrency(remainingOn(selectedInvoice), selectedInvoice.currency)}</> : null}</p>
                  )}
                </div>

                <Button onClick={handleCreate} disabled={createPayment.isPending || !payments} className="w-full">
                  {createPayment.isPending ? t('payments.registering') : t('payments.registerBtn')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Stats */}
      <WorkspaceFrame>
        <WorkspaceGradientSurface className="p-4">
          <div className="grid gap-3 md:grid-cols-3">
            <WorkspaceTile label={t('payments.completed')} value={withOtherCurrencies(formatCurrency(totalCompleted.dkk), totalCompleted.dkk, totalCompleted.other)} active />
            <WorkspaceTile label={t('payments.pending')} value={pendingPayments.length} />
            <WorkspaceTile label={t('payments.totalPayments')} value={allPayments.length} />
          </div>
        </WorkspaceGradientSurface>
      </WorkspaceFrame>

      {/* Status filter */}
      <SegmentedControl
        layoutId="paymentsStatusPill"
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: 'all', label: `${t('common.all')} (${allPayments.length})` },
          { value: 'completed', label: `${t('payments.completed')} (${completedPayments.length})` },
          { value: 'pending', label: `${t('payments.pending')} (${pendingPayments.length})` },
        ]}
      />

      {/* Table */}
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('payments.invoiceCol')}</TableHead>
              <TableHead>{t('pages.deals.customer')}</TableHead>
              <TableHead>{t('payments.methodCol')}</TableHead>
              <TableHead className="text-right">{t('payments.amountCol')}</TableHead>
              <TableHead>{t('payments.statusCol')}</TableHead>
              <TableHead>{t('payments.paidCol')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? Array.from({ length: 5 }).map((_, i) => (
              <TableRow key={i}>{Array.from({ length: 6 }).map((_, j) => <TableCell key={j}><Skeleton className="h-4 w-20" /></TableCell>)}</TableRow>
            )) : filteredPayments.length === 0 ? (
              <TableRow><TableCell colSpan={6}>
                <EmptyState
                  bare
                  icon={CreditCard}
                  title={error ? t('payments.fetchError') : t('payments.noPayments')}
                  action={!error ? { label: t('payments.registerPayment'), onClick: () => setIsCreateOpen(true), icon: Plus } : undefined}
                />
              </TableCell></TableRow>
            ) : filteredPayments.map(payment => (
              <TableRow key={payment.id}>
                <TableCell className="font-mono font-medium">{payment.invoices?.invoice_number || '–'}</TableCell>
                <TableCell className="text-muted-foreground">{payment.invoices?.customers?.name || '–'}</TableCell>
                <TableCell>
                  <Badge variant="outline">{methodLabels[payment.payment_method || ''] || payment.payment_method || '–'}</Badge>
                </TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(Number(payment.amount), payment.invoices?.currency)}</TableCell>
                <TableCell><StatusBadge status={payment.status} label={statusLabels[payment.status]} /></TableCell>
                <TableCell className="text-muted-foreground">{payment.paid_at ? new Date(payment.paid_at).toLocaleDateString(dateLocaleTag()) : '–'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}
