import { startTransition, useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { parseDelimited, mapCsvHeaders } from '@/lib/csv';
import { useSearchParams, useNavigate, useParams } from 'react-router-dom';
import { isLocale } from '@/lib/i18n';
import { contactEmail } from '@/lib/contactEmail';
import { AIEmailWriter } from '@/components/leads/AIEmailWriter';
import { LeadAiSummaryPanel } from '@/components/leads/LeadAiSummaryPanel';
import { LeadFollowupAction } from '@/components/leads/LeadFollowupAction';
import { useAuth } from '@/hooks/useAuth';
import { useVisibleSelection } from '@/hooks/useVisibleSelection';
import { useLeads, useCreateLead, useUpdateLeadScore, useDeleteLead, useUpdateLead, useConvertLeadToDeal, useSavedLeadFilters, useCreateSavedFilter, useDeleteSavedFilter, useAllLeadTags, useLeadFolders, useCreateLeadFolder, useDeleteLeadFolder, useMoveLeadToFolder, useBulkDeleteLeads, useBulkUpdateLeads, type LeadWithOwner } from '@/hooks/api/useLeads';
import { useCompanyAutofill } from '@/hooks/useCompanyLookup';
import { isValidVat } from '@/lib/companyLookup';
import { CvrLookupField } from '@/components/shared/CvrLookupField';
import { AdProtectionLabel, AdProtectionNotice } from '@/components/shared/AdProtectionNotice';
import { useAdvertisingProtection } from '@/hooks/useAdvertisingProtection';
import { useDeals } from '@/hooks/api/useDeals';
import { useModuleAvailability, useSyncCrmContacts } from '@/hooks/api/useIntegrations';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DebouncedInput } from '@/components/shared/DebouncedInput';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/shared/EmptyState';
import { Plus, Search, Mail, Upload, Trash2, ChevronLeft, ChevronRight, FileSpreadsheet, Phone, Save, Briefcase, Sparkles, X, BookmarkPlus, FolderPlus, FolderOpen, Download, MoreHorizontal, SlidersHorizontal, Plug, RefreshCw } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { CsvImportWizard } from '@/components/import/CsvImportWizard';
import { supabase } from '@/integrations/supabase/client';
import { useI18n } from '@/lib/i18n';
import type { Tables, Enums } from '@/integrations/supabase/types';
import { AppError, invokeFunction } from '@/lib/functions';
import { showError } from '@/lib/showError';
import { WorkspaceFrame, WorkspaceGradientSurface } from '@/components/workspace/WorkspacePanel';
import { dateLocaleTag, t3, tx } from '@/lib/inlineI18n';
import { usePipelineStages } from '@/hooks/api/usePipelineStages';
import { getStageLabelFor } from '@/lib/deals/stages';

type Lead = LeadWithOwner;

/** The lead's name, in bold with a warning when its company is known to be reklamebeskyttet. Sends no lookup. */
function LeadNameWithProtection({ lead }: { lead: Lead }) {
  const protection = useAdvertisingProtection(lead, false);
  const isProtected = protection?.state === 'protected';
  return (
    <>
      <span className={isProtected ? 'font-black tracking-[-0.01em] text-destructive' : 'font-semibold tracking-[-0.01em] text-workspace-ink'}>{lead.name}</span>
      <AdProtectionLabel protection={protection} className="mt-1" />
    </>
  );
}
type SavedFilter = Tables<'saved_lead_filters'>;
type LeadFolder = Tables<'lead_folders'>;
type Deal = Tables<'deals'>;

const statusColors: Record<string, string> = {
  new: 'bg-primary/20 text-primary border border-primary/30',
  contacted: 'bg-warning/20 text-warning border border-warning/30',
  qualified: 'bg-success/20 text-success border border-success/30',
  unqualified: 'bg-muted text-muted-foreground border border-border',
  customer: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
};

const INDUSTRY_OPTIONS = [
  { value: 'craftsman', labelKey: 'industryHandwerk' },
  { value: 'marketing', labelKey: 'industryMarketing' },
  { value: 'it_software', labelKey: 'industryIT' },
  { value: 'retail', labelKey: 'industryRetail' },
  { value: 'restaurant', labelKey: 'industryRestaurant' },
  { value: 'legal_accounting', labelKey: 'industryLegal' },
  { value: 'other', labelKey: 'industryOther' },
];

const TAG_COLORS = [
  'bg-blue-500/15 text-blue-700 dark:text-blue-400',
  'bg-green-500/15 text-green-700 dark:text-green-400',
  'bg-purple-500/15 text-purple-700 dark:text-purple-400',
  'bg-orange-500/15 text-orange-700 dark:text-orange-400',
  'bg-pink-500/15 text-pink-700 dark:text-pink-400',
  'bg-teal-500/15 text-teal-700 dark:text-teal-400',
  'bg-red-500/15 text-red-700 dark:text-red-400',
  'bg-yellow-500/15 text-yellow-700 dark:text-yellow-400',
];

function getTagColor(tag: string) {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) hash = tag.charCodeAt(i) + ((hash << 5) - hash);
  return TAG_COLORS[Math.abs(hash) % TAG_COLORS.length];
}

const DAY_MS = 86400000;

function getPriorityInfo(score: number | null | undefined, t: (k: string) => string) {
  if (!score) return { label: t('pages.leads.priorityUnrated'), className: 'bg-muted text-muted-foreground' };
  if (score <= 2) return { label: t('pages.leads.priorityLow'), className: 'bg-muted text-muted-foreground' };
  if (score === 3) return { label: t('pages.leads.priorityNormal'), className: 'bg-primary/15 text-primary' };
  return { label: t('pages.leads.priorityHigh'), className: 'bg-warning/20 text-warning' };
}

function getNextAction(lead: Lead, t: (k: string) => string): string {
  if (lead.next_followup_at) {
    const days = Math.ceil((new Date(lead.next_followup_at).getTime() - Date.now()) / DAY_MS);
    if (days <= 0) return t('pages.leads.actionCallToday');
    if (days === 1) return t('pages.leads.actionFollowUpTomorrow');
    return `${t('pages.leads.actionFollowUpIn')} ${days} ${t('pages.leads.days')}`;
  }
  if (lead.status === 'contacted') return t('pages.leads.actionAwaitingReply');
  const lastActivity = lead.last_touched_at || lead.created_at;
  if (lastActivity) {
    const days = Math.floor((Date.now() - new Date(lastActivity).getTime()) / DAY_MS);
    if (days >= 14) return `${t('pages.leads.actionNoActivityIn')} ${days} ${t('pages.leads.days')}`;
  }
  return t('pages.leads.actionAddNextStep');
}

function isNeedsContact(lead: Lead): boolean {
  if (lead.status === 'new') return true;
  if (lead.next_followup_at) return new Date(lead.next_followup_at).getTime() <= Date.now();
  return false;
}

function isStale(lead: Lead): boolean {
  const lastActivity = lead.last_touched_at || lead.created_at;
  if (!lastActivity) return false;
  return Math.floor((Date.now() - new Date(lastActivity).getTime()) / DAY_MS) >= 14;
}

type QuickView = 'all' | 'new' | 'followup' | 'stale' | 'mine';

export default function LeadsPage() {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const navigate = useNavigate();
  const params = useParams();
  const { user } = useAuth();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  const { data: pipelineStages } = usePipelineStages();
  const { data: moduleAvailability } = useModuleAvailability();
  const crmSyncModule = moduleAvailability?.modules.find((m) => m.module === 'crmSync');
  const crmSyncAvailable = !!crmSyncModule?.available;
  const crmSyncProvider = crmSyncModule?.resolvedConnections[0]?.provider;
  const syncCrmContacts = useSyncCrmContacts();
  const crmAutoSyncedRef = useRef(false);
  useEffect(() => {
    if (crmSyncAvailable && !crmAutoSyncedRef.current) {
      crmAutoSyncedRef.current = true;
      syncCrmContacts.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crmSyncAvailable]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  // Converted leads (status 'customer') live under Customers; hide them from the
  // default list and KPIs so the lead list only shows open leads.
  const [showConverted, setShowConverted] = useState(false);
  const [industryFilter, setIndustryFilter] = useState<string>('all');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [quickView, setQuickView] = useState<QuickView>('all');
  const [density, setDensity] = useState<'compact' | 'comfortable'>('compact');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagLogic, setTagLogic] = useState<'and' | 'or'>('or');
  const [page, setPage] = useState(0);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [autoImporting, setAutoImporting] = useState(false);
  const [autoImportProgress, setAutoImportProgress] = useState('');
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [editNotes, setEditNotes] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editVat, setEditVat] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editIndustry, setEditIndustry] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [newFilterTagInput, setNewFilterTagInput] = useState('');
  const [newLead, setNewLead] = useState({ name: '', email: '', phone: '', company_name: '', address: '', vat_number: '' });
  const autofill = useCompanyAutofill(newLead, (values) => {
    setNewLead((prev) => ({ ...prev, ...values }));
    setCreateErrors({});
  });
  const [createErrors, setCreateErrors] = useState<{ name?: string; email?: string; phone?: string; vat_number?: string }>({});
  const [isDragging, setIsDragging] = useState(false);
  const [aiEmailOpen, setAiEmailOpen] = useState(false);
  const [aiEmailLead, setAiEmailLead] = useState<{ id: string; name: string; email: string } | null>(null);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [saveListOpen, setSaveListOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [sortCol, setSortCol] = useState<string>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortCol(col); setSortDir('asc'); }
  };
  const SortIcon = ({ col }: { col: string }) => sortCol === col ? <span className="ml-1 text-[10px]">{sortDir === 'asc' ? '▲' : '▼'}</span> : null;

  // Open create dialog if navigated with ?create=true
  useEffect(() => {
    if (searchParams.get('create') === 'true') {
      setIsCreateOpen(true);
      searchParams.delete('create');
      setSearchParams(searchParams, { replace: true });
    }
  }, []);

  // Open a specific lead's detail sheet if navigated with ?leadId=... (e.g. from the dashboard follow-up feed)
  const deepLinkId = searchParams.get('leadId');
  useEffect(() => {
    if (!deepLinkId) return;
    let stale = false;
    (async () => {
      const { data } = await supabase.from('customers').select('*').eq('id', deepLinkId).eq('record_type', 'lead').single();
      if (stale) return;
      if (data) openLeadDetail(data as Lead);
      const next = new URLSearchParams(searchParams);
      next.delete('leadId');
      setSearchParams(next, { replace: true });
    })();
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkId]);

  const commitSearch = useCallback((value: string) => {
    setSearch(value);
    setDebouncedSearch(value);
    setPage(0);
  }, []);

  const { data: result, isLoading, error } = useLeads({
    status: statusFilter !== 'all' ? statusFilter : undefined,
    industry: industryFilter !== 'all' ? industryFilter : undefined,
    tags: selectedTags.length > 0 ? selectedTags : undefined,
    tagLogic,
    page,
    search: debouncedSearch || undefined,
    folderId: activeFolderId !== null ? activeFolderId : undefined,
  });
  const createLead = useCreateLead();
  const deleteLead = useDeleteLead();
  const updateLead = useUpdateLead();
  const convertToDeal = useConvertLeadToDeal();
  const updateScore = useUpdateLeadScore();
  const { data: allDeals } = useDeals();
  const { data: allTags } = useAllLeadTags();
  const { data: savedFilters } = useSavedLeadFilters();
  const createSavedFilter = useCreateSavedFilter();
  const deleteSavedFilter = useDeleteSavedFilter();
  const { data: folders } = useLeadFolders();
  const createFolder = useCreateLeadFolder();
  const deleteFolder = useDeleteLeadFolder();
  const moveToFolder = useMoveLeadToFolder();
  const bulkDelete = useBulkDeleteLeads();
  const bulkUpdate = useBulkUpdateLeads();
  const allLeads = result?.data ?? [];
  const convertedOnPage = useMemo(() => allLeads.filter((l: Lead) => l.status === 'customer').length, [allLeads]);
  const hideConverted = statusFilter === 'all' && !showConverted;
  const leads = useMemo(() => {
    const sorted = hideConverted ? allLeads.filter((l: Lead) => l.status !== 'customer') : [...allLeads];
    sorted.sort((a: Lead, b: Lead) => {
      let aVal: unknown = a[sortCol as keyof Lead] ?? '';
      let bVal: unknown = b[sortCol as keyof Lead] ?? '';
      if (typeof aVal === 'string') aVal = aVal.toLowerCase();
      if (typeof bVal === 'string') bVal = bVal.toLowerCase();
      if (aVal < bVal) return sortDir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [allLeads, sortCol, sortDir, hideConverted]);
  const totalCount = Math.max(0, (result?.count ?? 0) - (hideConverted ? convertedOnPage : 0));
  const pageSize = result?.pageSize ?? 100;
  const totalPages = Math.max(1, Math.ceil((result?.count ?? 0) / pageSize));

  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    leads.forEach(l => { if (l.owner_id) map.set(l.owner_id, l.owner?.full_name || l.owner?.email || l.owner_id); });
    return Array.from(map.entries());
  }, [leads]);

  const countNew = useMemo(() => leads.filter(l => l.status === 'new').length, [leads]);
  const countNeedsContact = useMemo(() => leads.filter(isNeedsContact).length, [leads]);
  const countStale = useMemo(() => leads.filter(isStale).length, [leads]);
  // owner_id holds the auth user id; useAuth().user.id is the *profile* id,
  // so comparing against it made "My leads" always 0.
  const countMine = useMemo(() => user ? leads.filter(l => l.owner_id === user.user_id).length : 0, [leads, user]);

  const visibleLeads = useMemo(() => leads.filter(l => {
    if (ownerFilter !== 'all' && l.owner_id !== ownerFilter) return false;
    if (quickView === 'new' && l.status !== 'new') return false;
    if (quickView === 'followup' && !isNeedsContact(l)) return false;
    if (quickView === 'stale' && !isStale(l)) return false;
    if (quickView === 'mine' && l.owner_id !== user?.user_id) return false;
    return true;
  }), [leads, ownerFilter, quickView, user]);
  const [selectedIds, setSelectedIds] = useVisibleSelection(visibleLeads.map((l: Lead) => l.id));

  // Bulk actions only ever touch rows that are on screen.
  useEffect(() => {
    setSelectedIds(prev => {
      const shown = new Set(visibleLeads.map(l => l.id));
      const next = [...prev].filter(id => shown.has(id));
      return next.length === prev.size ? prev : new Set(next);
    });
  }, [visibleLeads]);

  const statusLabels: Record<string, string> = {
    new: t('pages.leads.statusNew'), contacted: t('pages.leads.statusContacted'),
    qualified: t('pages.leads.statusQualified'), unqualified: t('pages.leads.statusUnqualified'),
    customer: t('pages.leads.statusCustomer') || 'Customer',
  };

  // Checked when a lead is opened, so the call button below can be blocked.
  const selectedProtection = useAdvertisingProtection(selectedLead, true);
  const callBlocked = selectedProtection?.state === 'protected' || selectedProtection?.state === 'checking';
  const relatedDeals = selectedLead ? (allDeals ?? []).filter((d: Deal) => d.customer_id === selectedLead.id || (!!selectedLead.converted_customer_id && d.customer_id === selectedLead.converted_customer_id)) : [];

  const openedRef = useRef(0);
  const openLeadDetail = (lead: Lead) => {
    openedRef.current += 1;
    // A transition lets the browser answer the click while the detail sheet is being built.
    startTransition(() => {
      setSelectedLead(lead);
      setEditNotes(lead.notes || '');
      setEditPhone(lead.phone || '');
      setEditCompany(lead.company_name || '');
      setEditVat(lead.vat_number || '');
      setEditTags(lead.tags || []);
      setEditIndustry(lead.industry || '');
    });
  };

  // Older values may be in another format, so only a changed number is checked.
  const vatEditInvalid = !!selectedLead && editVat !== (selectedLead.vat_number || '') && !isValidVat(editVat);

  const handleSaveLead = async () => {
    if (!selectedLead) return;
    if (vatEditInvalid) { toast.error(t('clients.invalidVat')); return; }
    try {
      await updateLead.mutateAsync({ id: selectedLead.id, data: { notes: editNotes, phone: editPhone, company_name: editCompany, vat_number: editVat.trim() || null, tags: editTags, industry: editIndustry || null } });
      setSelectedLead(cur => cur?.id === selectedLead.id ? { ...cur, notes: editNotes, phone: editPhone, company_name: editCompany, vat_number: editVat.trim() || null, tags: editTags, industry: editIndustry } : cur);
      toast.success(t('common.saved'));
    } catch { toast.error(t('common.error')); }
  };

  const handleScoreChange = async (leadId: string, score: number) => {
    try {
      await updateScore.mutateAsync({ id: leadId, score });
      setSelectedLead(cur => cur?.id === leadId ? { ...cur, score } : cur);
      toast.success(t('common.saved'));
    } catch { toast.error(t('common.error')); }
  };

  const handleCreate = async () => {
    const errors: { name?: string; email?: string; phone?: string; vat_number?: string } = {};
    if (!newLead.name.trim()) errors.name = t('pages.leads.nameRequired');
    if (!newLead.email.trim()) errors.email = t('pages.leads.emailRequired') || 'Email is required';
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newLead.email.trim())) errors.email = t('pages.leads.emailInvalid') || 'Invalid email';
    if (newLead.phone && !/^\+?[\d\s().-]{6,20}$/.test(newLead.phone.trim())) errors.phone = t('pages.leads.phoneInvalid');
    if (!isValidVat(newLead.vat_number)) errors.vat_number = t('clients.invalidVat');
    if (Object.keys(errors).length > 0) { setCreateErrors(errors); return; }
    setCreateErrors({});
    try {
      await createLead.mutateAsync({ ...newLead, vat_number: newLead.vat_number.replace(/\s+/g, '').toUpperCase() });
      toast.success(t('pages.leads.created_success'));
      setNewLead({ name: '', email: '', phone: '', company_name: '', address: '', vat_number: '' });
      autofill.reset();
      setIsCreateOpen(false);
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_LEAD_EMAIL') { setCreateErrors({ email: t('pages.leads.duplicateEmail') }); return; }
      toast.error(t('pages.leads.created_error'));
    }
  };

  const handleStatusChange = async (id: string, status: Enums<'lead_status'>) => {
    try {
      await updateLead.mutateAsync({ id, data: { status } });
      setSelectedLead(cur => cur?.id === id ? { ...cur, status } : cur);
      toast.success(t('common.saved'));
    } catch { toast.error(t('common.error')); }
  };

  const addTag = (tag: string) => {
    const trimmed = tag.trim();
    if (trimmed && !editTags.includes(trimmed)) {
      setEditTags([...editTags, trimmed]);
    }
    setNewTagInput('');
  };

  const removeTag = (tag: string) => setEditTags(editTags.filter(t => t !== tag));

  const toggleTagFilter = (tag: string) => {
    setSelectedTags(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]);
    setPage(0);
  };

  const handleSaveList = async () => {
    if (!newListName.trim()) return;
    try {
      await createSavedFilter.mutateAsync({
        name: newListName.trim(),
        filters: { status: statusFilter, industry: industryFilter, tags: selectedTags, tagLogic, search: debouncedSearch },
      });
      toast.success(t('pages.leads.listSaved'));
      setNewListName('');
      setSaveListOpen(false);
    } catch { toast.error(t('common.error')); }
  };

  const applyList = (filter: SavedFilter) => {
    const f = filter.filters as { status?: string; industry?: string; tags?: string[]; tagLogic?: 'and' | 'or'; search?: string };
    setStatusFilter(f.status || 'all');
    setIndustryFilter(f.industry || 'all');
    setSelectedTags(f.tags || []);
    setTagLogic(f.tagLogic || 'or');
    setSearch(f.search || '');
    setDebouncedSearch(f.search || '');
    setActiveListId(filter.id);
    setPage(0);
  };

  const resetToAllView = () => {
    setQuickView('all');
    setActiveListId(null);
  };

  const handleDragOver = useCallback((e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); }, []);
  const handleDragLeave = useCallback(() => { setIsDragging(false); }, []);
  const autoImportCsv = useCallback(async (file: File) => {
    setAutoImporting(true);
    setAutoImportProgress(t('pages.leads.parsingCsv') || 'Parser CSV...');
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter(l => l.trim());
      if (lines.length < 2) { toast.error(t3("CSV-filen skal have mindst én header og én data-række", "The CSV file needs at least one header row and one data row", "Die CSV-Datei braucht mindestens eine Kopf- und eine Datenzeile")); return; }

      const [headers, ...records] = parseDelimited(text);
      const rows = records.map(vals => Object.fromEntries(headers.map((h, i) => [h, vals[i] || ''])) as Record<string, string>);

      // Auto-map columns
      const aliases: Record<string, string[]> = {
        name: ['name', 'navn', 'full_name', 'kontakt', 'contact', 'lead'],
        email: ['email', 'e-mail', 'mail', 'e_mail'],
        phone: ['phone', 'telefon', 'tel', 'mobil', 'mobile'],
        company_name: ['company', 'firma', 'virksomhed', 'company_name', 'organization'],
        value: ['value', 'værdi', 'amount', 'beløb', 'deal_value'],
        currency: ['currency', 'valuta'],
        notes: ['notes', 'noter', 'comment', 'kommentar', 'description', 'beskrivelse'],
        score: ['score', 'rating', 'priority', 'prioritet'],
        industry: ['industry', 'branche', 'kategori', 'category', 'sector', 'sektor'],
        tags: ['tags', 'labels', 'etiketter', 'tag'],
      };
      const autoMap: Record<string, string> = {};
      Object.assign(autoMap, mapCsvHeaders(headers, aliases));

      const mappedFields = Object.values(autoMap).filter(Boolean);
      if (!mappedFields.includes('name') || !mappedFields.includes('email')) {
        toast.error(t('pages.leads.csvMissingFields') || t3("CSV mangler name/email-kolonner — brug manuel import", "CSV is missing name/email columns — use manual import", "CSV ohne name/email-Spalten — bitte manuellen Import nutzen"));
        setIsImportOpen(true);
        return;
      }

      // Step 1: Verify emails via Reacher
      const emailField = Object.entries(autoMap).find(([, v]) => v === 'email')?.[0];
      const allEmails = emailField ? rows.map(r => r[emailField]).filter(Boolean) : [];

      let validEmails: Set<string> | null = null;
      if (allEmails.length > 0) {
        setAutoImportProgress(`Verificerer ${allEmails.length} emails (maks 60s)...`);
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 60000);
          const verifyData = await invokeFunction<{ results?: { valid: boolean; email: string }[] }>('verify-emails', {
            body: { emails: allEmails },
            signal: controller.signal,
          });
          clearTimeout(timeout);
          if (verifyData?.results) {
            validEmails = new Set(
              verifyData.results.filter((r) => r.valid).map((r) => r.email)
            );
            const invalidCount = allEmails.length - validEmails.size;
            if (invalidCount > 0) {
              toast.info(`📧 ${validEmails.size} gyldige · ${invalidCount} ugyldige emails fjernet`, { duration: 4000 });
            }
          }
        } catch (verifyErr) {
          if (verifyErr instanceof Error && verifyErr.name === 'AbortError') {
            toast.warning(t3("Email-verificering tog for lang tid — fortsætter uden", "Email verification took too long — continuing without it", "E-Mail-Prüfung dauerte zu lange — es wird ohne fortgefahren"), { duration: 3000 });
          } else if (verifyErr instanceof AppError && verifyErr.kind === 'network') {
            toast.warning(t3("Email-verificering kunne ikke nås — fortsætter uden", "Email verification unreachable — continuing without it", "E-Mail-Prüfung nicht erreichbar — es wird ohne fortgefahren"), { duration: 3000 });
          }
          console.warn('Email verification fejlede, fortsætter uden:', verifyErr);
        }
      }

      // Step 2: Filter out invalid emails
      const filteredRows = validEmails && emailField
        ? rows.filter(r => validEmails!.has(r[emailField]))
        : rows;

      if (filteredRows.length === 0) {
        toast.error(t3("Ingen gyldige emails fundet — import afbrudt", "No valid emails found — import stopped", "Keine gültigen E-Mails gefunden — Import abgebrochen"));
        return;
      }

      setAutoImportProgress(t3(`Importerer ${filteredRows.length} leads med AI-klassificering...`, `Importing ${filteredRows.length} leads with AI classification...`, `${filteredRows.length} Leads werden mit KI-Klassifizierung importiert...`));

      const result = await invokeFunction<{ error?: string; imported: number; duplicates: number; ai_classified: boolean }>('csv-import-leads', {
        body: { rows: filteredRows, mapping: autoMap, useAi: true },
      });

      if (result?.error) throw new Error(result.error);
      await queryClient.invalidateQueries({ queryKey: ['leads'] });
      const removedCount = rows.length - filteredRows.length;
      toast.success(
        `✅ ${result.imported} leads importeret${removedCount > 0 ? ` · ${removedCount} ugyldige emails fjernet` : ''}${result.duplicates > 0 ? ` · ${result.duplicates} dubletter` : ''}${result.ai_classified ? ' · AI-klassificeret' : ''}`,
        { duration: 5000 }
      );
    } catch (err) {
      showError(err, { module: 'csv-import-leads' });
    } finally {
      setAutoImporting(false);
      setAutoImportProgress('');
    }
  }, [t, queryClient]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && (file.name.endsWith('.csv') || file.name.endsWith('.tsv') || file.type.includes('csv') || file.type.includes('text'))) {
      autoImportCsv(file);
    } else if (file) { toast.error(t('pages.leads.csvOnly') || 'Only CSV files supported'); }
  }, [autoImportCsv, t]);

  const exportCSV = () => {
    if (leads.length === 0) return;
    const headers = ['Name', 'Email', 'Phone', 'Company', 'Industry', 'Status', 'Score', 'Tags', 'Created'];
    const rows = leads.map((l: Lead) => [
      l.name, l.email, l.phone || '', l.company_name || '', l.industry || '',
      l.status, l.score ?? '', (l.tags || []).join('; '), l.created_at?.split('T')[0] || '',
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const folderName = activeFolderId ? (folders ?? []).find((f: LeadFolder) => f.id === activeFolderId)?.name : null;
    const fileName = folderName
      ? `leads-${folderName.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().split('T')[0]}.csv`
      : `leads-export-${new Date().toISOString().split('T')[0]}.csv`;
    const a = document.createElement('a');
    a.href = url; a.download = fileName; a.click();
    URL.revokeObjectURL(url);
    toast.success(t('pages.leads.exported') || 'Exported!');
  };

  const hasActiveFilters = statusFilter !== 'all' || industryFilter !== 'all' || selectedTags.length > 0;
  const activeFolder = activeFolderId ? (folders ?? []).find((f: LeadFolder) => f.id === activeFolderId) : null;
  const cellPad = density === 'compact' ? 'py-2' : 'py-3.5';

  // Opening a lead or editing its fields re-renders this page; the rows only need to when they change.
  // The ref keeps the memoised rows calling the current handlers.
  const rowActions = useRef({ openLeadDetail, handleStatusChange, handleScoreChange, setDeleteTargetId });
  rowActions.current = { openLeadDetail, handleStatusChange, handleScoreChange, setDeleteTargetId };
  const leadRows = useMemo(() => visibleLeads.map(lead => {
                  const priority = getPriorityInfo(lead.score, t);
                  return (
                    <TableRow key={lead.id} className="group cursor-pointer border-white/80 transition-all hover:bg-blue-50/70" onClick={() => rowActions.current.openLeadDetail(lead)}>
                      <TableCell className={cellPad} onClick={e => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`${tx('Vælg', 'Select')}: ${lead.name}`}
                          checked={selectedIds.has(lead.id)}
                          onCheckedChange={checked => {
                            setSelectedIds(prev => {
                              const next = new Set(prev);
                              if (checked) next.add(lead.id); else next.delete(lead.id);
                              return next;
                            });
                          }}
                        />
                      </TableCell>
                      <TableCell className={cellPad}>
                        <div className="flex flex-col">
                          <LeadNameWithProtection lead={lead} />
                          {lead.acquisition_source && (
                            <span className="mt-1 w-fit rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600">
                              {lead.acquisition_source}
                              {lead.acquisition_detail ? ` · ${lead.acquisition_detail.split('_').join(' ')}` : ''}
                            </span>
                          )}
                          <span className="mt-0.5 max-w-[320px] truncate text-xs text-slate-500">
                            {[lead.company_name, contactEmail(lead.email), lead.phone].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className={cellPad} onClick={e => e.stopPropagation()}>
                        <Select value={lead.status} onValueChange={(v: Enums<'lead_status'>) => rowActions.current.handleStatusChange(lead.id, v)}>
                          <SelectTrigger aria-label={`${t('pages.leads.status')}: ${lead.name}`} className="h-7 w-auto border-0 p-0">
                            <Badge className={statusColors[lead.status] || 'bg-muted text-muted-foreground'}>
                              {statusLabels[lead.status] || lead.status}
                            </Badge>
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className={`${cellPad} text-sm text-muted-foreground`}>{getNextAction(lead, t)}</TableCell>
                      <TableCell className={`${cellPad} text-sm text-muted-foreground`}>
                        {lead.owner?.full_name || lead.owner?.email || '–'}
                      </TableCell>
                      <TableCell className={cellPad} onClick={e => e.stopPropagation()}>
                        <Popover>
                          <PopoverTrigger asChild>
                            <button>
                              <Badge className={priority.className}>{priority.label}</Badge>
                            </button>
                          </PopoverTrigger>
                          <PopoverContent className="w-40 p-1" align="start">
                            {[
                              { label: t('pages.leads.priorityUnrated'), score: 0 },
                              { label: t('pages.leads.priorityLow'), score: 2 },
                              { label: t('pages.leads.priorityNormal'), score: 3 },
                              { label: t('pages.leads.priorityHigh'), score: 5 },
                            ].map(opt => (
                              <button
                                key={opt.label}
                                onClick={() => rowActions.current.handleScoreChange(lead.id, opt.score)}
                                className="w-full text-left px-2 py-1.5 rounded-md text-sm hover:bg-muted"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </PopoverContent>
                        </Popover>
                      </TableCell>
                      <TableCell className={`${cellPad} text-sm text-muted-foreground`}>
                        {lead.last_touched_at ? new Date(lead.last_touched_at).toLocaleDateString(dateLocaleTag()) : '–'}
                      </TableCell>
                      <TableCell className={cellPad} onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          {lead.phone && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button asChild variant="ghost" size="icon" className="h-7 w-7"><a href={`tel:${lead.phone}`} aria-label={`${t('pages.leads.callAction')}: ${lead.name}`}><Phone className="h-3.5 w-3.5" /></a></Button>
                              </TooltipTrigger>
                              <TooltipContent>{t('pages.leads.callAction')}</TooltipContent>
                            </Tooltip>
                          )}
                          <Tooltip>
                            <TooltipTrigger asChild>
                              {contactEmail(lead.email)
                                ? <Button asChild variant="ghost" size="icon" className="h-7 w-7"><a href={`mailto:${contactEmail(lead.email)}`} aria-label={`${t('pages.leads.emailAction')}: ${lead.name}`}><Mail className="h-3.5 w-3.5" /></a></Button>
                                : <span><Button variant="ghost" size="icon" className="h-7 w-7" disabled aria-label={t('pages.leads.noEmail')}><Mail className="h-3.5 w-3.5" /></Button></span>}
                            </TooltipTrigger>
                            <TooltipContent>{t(contactEmail(lead.email) ? 'pages.leads.emailAction' : 'pages.leads.noEmail')}</TooltipContent>
                          </Tooltip>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button aria-label={`${tx('Flere handlinger', 'More actions')}: ${lead.name}`} variant="ghost" size="icon" className="h-7 w-7"><MoreHorizontal className="h-3.5 w-3.5" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => rowActions.current.openLeadDetail(lead)}>{t('pages.leads.openLead')}</DropdownMenuItem>
                              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => rowActions.current.setDeleteTargetId(lead.id)}>{t('common.delete')}</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                }),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- labels and colours follow t
  [visibleLeads, selectedIds, cellPad, t]);

  if (error) {
    return (
      <div className="workspace-theme text-center py-12">
        <p className="text-destructive">{t('common.error')}: {error.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => window.location.reload()}>{t('common.retry')}</Button>
      </div>
    );
  }

  // overflow-clip, not overflow-hidden: the decorative ::after glow sticks out 160px,
  // and an overflow-hidden box can still be scrolled by focus — the whole cockpit
  // then slid 160px left behind the sidebar after adding a lead.
  return (
    <div
      className="workspace-theme relative -m-4 min-h-[calc(100vh-76px)] space-y-5 overflow-clip bg-[radial-gradient(circle_at_8%_4%,rgba(22,129,90,0.16),transparent_27%),radial-gradient(circle_at_92%_8%,rgba(221,122,60,0.14),transparent_25%),linear-gradient(135deg,#f3faf5_0%,#f6faf2_52%,#fdf3e8_100%)] p-4 text-workspace-ink before:pointer-events-none before:absolute before:-left-32 before:top-16 before:h-[520px] before:w-[520px] before:rounded-full before:bg-emerald-400/10 before:blur-3xl after:pointer-events-none after:absolute after:-right-40 after:top-0 after:h-[440px] after:w-[540px] after:rounded-full after:bg-orange-300/15 after:blur-3xl [&>*]:relative sm:-m-6 sm:p-6 lg:-m-8 lg:p-8"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-primary/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="bg-card border-2 border-dashed border-primary rounded-2xl p-12 text-center shadow-xl">
            <FileSpreadsheet className="h-16 w-16 mx-auto mb-4 text-primary" />
            <p className="text-xl font-bold text-foreground">{t('pages.leads.dropCsv') || 'Drop CSV here'}</p>
          </div>
        </div>
      )}
      {autoImporting && (
        <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center">
          <div className="bg-card border rounded-2xl p-12 text-center shadow-xl space-y-4">
            <div className="animate-spin h-10 w-10 border-3 border-primary border-t-transparent rounded-full mx-auto" />
            <p className="text-lg font-semibold text-foreground">{autoImportProgress}</p>
            <p className="text-sm text-muted-foreground">{t('pages.leads.aiClassifying')}</p>
          </div>
        </div>
      )}

      {/* Lead cockpit — now the workspace design language (dark panel + gradient surface) */}
      <WorkspaceFrame className="flex-col lg:flex-row">
        <div className="order-2 w-full shrink-0 rounded-[22px] bg-workspace-panel p-6 text-workspace-ink-on-dark lg:order-1 lg:w-[340px] lg:p-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-workspace-muted-on-dark">{t('pages.leads.cockpit.signal')}</p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-[1.1rem] bg-workspace-panel-row p-4"><p className="text-[10px] uppercase tracking-[0.16em] text-workspace-muted-on-dark">{t('pages.leads.cockpit.contacts')}</p><p className="mt-4 text-[26px] font-bold tabular-nums">{totalCount}</p></div>
            <div className="rounded-[1.1rem] bg-workspace-panel-row p-4"><p className="text-[10px] uppercase tracking-[0.16em] text-workspace-muted-on-dark">{t('pages.leads.cockpit.followUp')}</p><p className="mt-4 text-[26px] font-bold tabular-nums">{countNeedsContact}</p></div>
            <div className="rounded-[1.1rem] bg-workspace-panel-row p-4"><p className="text-[10px] uppercase tracking-[0.16em] text-workspace-muted-on-dark">{t('pages.leads.cockpit.new')}</p><p className="mt-4 text-[26px] font-bold tabular-nums">{countNew}</p></div>
            <div className="rounded-[1.1rem] bg-workspace-panel-row p-4"><p className="text-[10px] uppercase tracking-[0.16em] text-workspace-muted-on-dark">{t('pages.leads.cockpit.stale')}</p><p className="mt-4 text-[26px] font-bold tabular-nums">{countStale}</p></div>
          </div>
        </div>
        <WorkspaceGradientSurface className="order-1 p-6 sm:p-8 lg:order-2 lg:p-10">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-workspace-ink/70">CRM · Lead cockpit</p>
          <h1 className="mt-4 text-[36px] font-bold leading-[0.96] tracking-[-0.03em] text-workspace-ink sm:text-[46px]">
            {t('pages.leads.cockpit.title')}
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-7 text-workspace-ink/75">
            {t('pages.leads.cockpit.subtitle')}
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-2">
          {crmSyncAvailable ? (
            <Button
              variant="ghost" size="sm"
              className="h-11 gap-1.5 rounded-full bg-white/70 px-4 text-workspace-ink shadow-sm hover:bg-white/90"
              disabled={syncCrmContacts.isPending}
              onClick={() => syncCrmContacts.mutate()}
              title={`${t('pages.leads.cockpit.syncedVia')} ${crmSyncProvider}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncCrmContacts.isPending ? 'animate-spin' : ''}`} /> {t('pages.leads.cockpit.syncNow')}
            </Button>
          ) : (
            <Button
              variant="ghost" size="sm"
              className="h-11 gap-1.5 rounded-full bg-white/70 px-4 text-workspace-ink shadow-sm hover:bg-white/90"
              onClick={() => navigate(`/${locale}/app/workspace/connected-apps`)}
            >
              <Plug className="h-3.5 w-3.5" /> {t('pages.leads.cockpit.connectCrm')}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={exportCSV} disabled={leads.length === 0} className="h-11 gap-1.5 rounded-full bg-white/70 px-4 text-workspace-ink shadow-sm hover:bg-white/90">
            <Download className="h-3.5 w-3.5" /> {t('pages.leads.export') || 'Export'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setIsImportOpen(true)} className="h-11 gap-1.5 rounded-full bg-white/70 px-4 text-workspace-ink shadow-sm hover:bg-white/90">
            <Upload className="h-3.5 w-3.5" /> {t('pages.leads.import')}
          </Button>
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger asChild>
              <Button className="h-11 rounded-full bg-workspace-ink px-5 text-white shadow-sm hover:bg-workspace-ink/90"><Plus className="mr-2 h-4 w-4" /> {t('pages.leads.addLead')}</Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t('pages.leads.addLead')}</DialogTitle>
                <DialogDescription>{t('pages.leads.addLeadDesc')}</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <CvrLookupField onResult={autofill.apply} />
                <div>
                  <Label htmlFor="lead-name">{t('common.name')} *</Label>
                  <Input id="lead-name" aria-invalid={!!createErrors.name} value={newLead.name} onChange={e => { setNewLead(p => ({ ...p, name: e.target.value })); setCreateErrors(prev => ({ ...prev, name: undefined })); }} className={createErrors.name ? 'border-destructive' : ''} />
                  {createErrors.name && <p className="text-xs text-destructive mt-1">{createErrors.name}</p>}
                </div>
                <div>
                  <Label htmlFor="lead-email">{t('common.email')} *</Label>
                  <Input id="lead-email" aria-invalid={!!createErrors.email} type="email" value={newLead.email} onChange={e => { setNewLead(p => ({ ...p, email: e.target.value })); setCreateErrors(prev => ({ ...prev, email: undefined })); }} className={createErrors.email ? 'border-destructive' : ''} />
                  {createErrors.email && <p className="text-xs text-destructive mt-1">{createErrors.email}</p>}
                </div>
                <div><Label htmlFor="lead-phone">{t('common.phone')}</Label><Input id="lead-phone" aria-invalid={!!createErrors.phone} value={newLead.phone} onChange={e => { setNewLead(p => ({ ...p, phone: e.target.value })); setCreateErrors(prev => ({ ...prev, phone: undefined })); }} className={createErrors.phone ? 'border-destructive' : ''} />{createErrors.phone && <p className="text-xs text-destructive mt-1">{createErrors.phone}</p>}</div>
                <div><Label htmlFor="lead-company">{t('pages.leads.company')}</Label><Input id="lead-company" value={newLead.company_name} onChange={e => setNewLead(p => ({ ...p, company_name: e.target.value }))} /></div>
                <div>
                  <Label htmlFor="lead-vat">{t('companySettings.cvr')}/VAT</Label>
                  <Input id="lead-vat" value={newLead.vat_number} onChange={e => { setNewLead(p => ({ ...p, vat_number: e.target.value })); setCreateErrors(prev => ({ ...prev, vat_number: undefined })); }} placeholder="DK12345678" className={createErrors.vat_number ? 'border-destructive' : ''} />
                  {createErrors.vat_number && <p className="text-xs text-destructive mt-1">{createErrors.vat_number}</p>}
                </div>
                <div><Label htmlFor="lead-address">{t('companySettings.address')}</Label><Input id="lead-address" value={newLead.address} onChange={e => setNewLead(p => ({ ...p, address: e.target.value }))} /></div>
                <Button onClick={handleCreate} disabled={createLead.isPending} className="w-full">
                  {createLead.isPending ? t('common.saving') : t('pages.leads.addLead')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          </div>
        </WorkspaceGradientSurface>
      </WorkspaceFrame>

      {/* Saved views: smart pills + custom saved lists, merged into one row */}
      <div className="flex items-center gap-2 overflow-x-auto rounded-[1.5rem] border border-white/70 bg-white/58 p-2 shadow-[0_16px_45px_rgba(45,77,150,0.10)] backdrop-blur-xl">
        <button
          onClick={resetToAllView}
          className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${quickView === 'all' && !activeListId ? 'bg-workspace-ink text-white' : 'text-workspace-surface-label hover:bg-black/5 hover:text-workspace-ink'}`}
        >
          {t('pages.leads.allLeads')} {totalCount}
        </button>
        <button
          onClick={() => { setQuickView('new'); setActiveListId(null); }}
          className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${quickView === 'new' ? 'bg-workspace-ink text-white' : 'text-workspace-surface-label hover:bg-black/5 hover:text-workspace-ink'}`}
        >
          {t('pages.leads.viewNew')} {countNew}
        </button>
        <button
          onClick={() => { setQuickView('followup'); setActiveListId(null); }}
          className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${quickView === 'followup' ? 'bg-workspace-ink text-white' : 'text-workspace-surface-label hover:bg-black/5 hover:text-workspace-ink'}`}
        >
          {t('pages.leads.viewNeedsContact')} {countNeedsContact}
        </button>
        <button
          onClick={() => { setQuickView('stale'); setActiveListId(null); }}
          className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${quickView === 'stale' ? 'bg-workspace-ink text-white' : 'text-workspace-surface-label hover:bg-black/5 hover:text-workspace-ink'}`}
        >
          {t('pages.leads.viewStale')} {countStale}
        </button>
        {user && (
          <button
            onClick={() => { setQuickView('mine'); setActiveListId(null); }}
            className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${quickView === 'mine' ? 'bg-workspace-ink text-white' : 'text-workspace-surface-label hover:bg-black/5 hover:text-workspace-ink'}`}
          >
            {t('pages.leads.viewMine')} {countMine}
          </button>
        )}
        {(savedFilters ?? []).length > 0 && <span className="w-px h-5 bg-border flex-shrink-0" />}
        {(savedFilters ?? []).map((sf: SavedFilter) => (
          <div key={sf.id} className="flex items-center gap-0.5 group flex-shrink-0">
            <button
              onClick={() => applyList(sf)}
              className={`px-3 py-1.5 rounded-l-full text-sm font-medium whitespace-nowrap transition-colors ${activeListId === sf.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}
            >
              {sf.name}
            </button>
            <button
              onClick={() => { deleteSavedFilter.mutate(sf.id); if (activeListId === sf.id) setActiveListId(null); toast.success(t('pages.leads.listDeleted')); }}
              className={`px-1.5 py-1.5 rounded-r-full text-xs opacity-0 group-hover:opacity-100 transition-opacity ${activeListId === sf.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-destructive hover:text-destructive-foreground'}`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      {/* Unified control row: search, status, owner, more filters */}
      <div className="flex flex-col gap-2 rounded-[1.75rem] border border-white/70 bg-white/62 p-3 shadow-[0_20px_60px_rgba(45,77,150,0.11)] backdrop-blur-2xl sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <DebouncedInput placeholder={t('pages.leads.search')} className="h-11 rounded-full border-white/80 bg-white/70 pl-10 shadow-none" value={search} onCommit={commitSearch} />
        </div>
        <Select value={statusFilter} onValueChange={v => { setStatusFilter(v); setPage(0); }}>
          <SelectTrigger className="w-full sm:w-[150px]"><SelectValue placeholder={t('pages.leads.statusLabel')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('pages.leads.statusLabel')}: {t('common.all')}</SelectItem>
            {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        {statusFilter === 'all' && convertedOnPage > 0 && (
          <Button type="button" variant="outline" className="h-11 rounded-full" onClick={() => setShowConverted(v => !v)}>
            {showConverted
              ? tx('Skjul konverterede', 'Hide converted')
              : `${tx('Vis konverterede', 'Show converted')} (${convertedOnPage})`}
          </Button>
        )}
        <Select value={ownerFilter} onValueChange={setOwnerFilter}>
          <SelectTrigger className="w-full sm:w-[160px]"><SelectValue placeholder={t('pages.leads.owner')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('pages.leads.allOwners')}</SelectItem>
            {ownerOptions.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="gap-1.5 w-full sm:w-auto justify-between sm:justify-center">
              <span className="flex items-center gap-1.5"><SlidersHorizontal className="h-3.5 w-3.5" /> {t('pages.leads.moreFilters')}</span>
              {(industryFilter !== 'all' || selectedTags.length > 0 || activeFolderId) && (
                <Badge className="ml-1 h-5 px-1.5 bg-primary/15 text-primary">{[industryFilter !== 'all', selectedTags.length > 0, !!activeFolderId].filter(Boolean).length}</Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 space-y-4" align="end">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('pages.leads.industry')}</Label>
              <Select value={industryFilter} onValueChange={v => { setIndustryFilter(v); setPage(0); }}>
                <SelectTrigger><SelectValue placeholder={t('pages.leads.industry')} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('common.all')}</SelectItem>
                  {INDUSTRY_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{t(`pages.leads.${o.labelKey}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('pages.leads.folder')}</Label>
              <div className="flex items-center gap-1">
                <Select value={activeFolderId || 'none'} onValueChange={v => { setActiveFolderId(v === 'none' ? null : v); setPage(0); }}>
                  <SelectTrigger className="flex-1"><SelectValue placeholder={t('pages.leads.selectFolder')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('pages.leads.allLeads')}</SelectItem>
                    {(folders ?? []).map((f: LeadFolder) => (
                      <SelectItem key={f.id} value={f.id}>
                        <span className="flex items-center gap-1.5"><FolderOpen className="h-3.5 w-3.5" style={{ color: f.color }} />{f.name}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {activeFolder && (
                  <Button aria-label={tx('Slet mappe', 'Delete folder')} variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground hover:text-destructive flex-shrink-0" onClick={() => { deleteFolder.mutate(activeFolder.id); setActiveFolderId(null); toast.success(t('pages.leads.folderDeleted')); }}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
              {showNewFolderInput ? (
                <div className="flex items-center gap-1 pt-1">
                  <Input
                    value={newFolderName}
                    onChange={e => setNewFolderName(e.target.value)}
                    placeholder={t('pages.leads.folderNamePlaceholder')}
                    className="h-8 text-xs"
                    autoFocus
                    onKeyDown={e => {
                      if (e.key === 'Enter' && newFolderName.trim().length >= 2) {
                        createFolder.mutate({ name: newFolderName.trim() }, {
                          onSuccess: () => { setNewFolderName(''); setShowNewFolderInput(false); toast.success(t('pages.leads.folderCreated')); },
                          onError: (err) => toast.error(err.message),
                        });
                      } else if (e.key === 'Enter' && newFolderName.trim().length < 2) {
                        toast.error(t('pages.leads.folderNameTooShort'));
                      }
                      if (e.key === 'Escape') { setShowNewFolderInput(false); setNewFolderName(''); }
                    }}
                  />
                  <Button aria-label={tx('Annuller', 'Cancel')} variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setShowNewFolderInput(false); setNewFolderName(''); }}><X className="h-3.5 w-3.5" /></Button>
                </div>
              ) : (
                <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-muted-foreground px-0" onClick={() => setShowNewFolderInput(true)}>
                  <FolderPlus className="h-3.5 w-3.5" /> {t('pages.leads.newFolder')}
                </Button>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">{t('pages.leads.tags')}</Label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(allTags ?? []).map(tag => (
                  <button
                    key={tag}
                    onClick={() => toggleTagFilter(tag)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                      selectedTags.includes(tag)
                        ? 'ring-2 ring-primary ring-offset-1 ring-offset-background ' + getTagColor(tag)
                        : getTagColor(tag) + ' opacity-70 hover:opacity-100'
                    }`}
                  >
                    {tag}
                  </button>
                ))}
                {(allTags ?? []).length === 0 && <span className="text-xs text-muted-foreground italic">{t('pages.leads.noTagsYet') || 'No tags yet'}</span>}
              </div>
              {selectedTags.length > 1 && (
                <button onClick={() => setTagLogic(prev => prev === 'or' ? 'and' : 'or')} className="text-xs font-bold text-muted-foreground hover:text-foreground">
                  {t(`pages.leads.tagLogic${tagLogic === 'and' ? 'And' : 'Or'}`)}
                </button>
              )}
              <div className="flex items-center gap-1 pt-1">
                <Input
                  value={newFilterTagInput}
                  onChange={e => setNewFilterTagInput(e.target.value)}
                  placeholder={t('pages.leads.createTag') || 'New tag…'}
                  className="h-8 text-xs"
                  onKeyDown={e => {
                    if (e.key === 'Enter' && newFilterTagInput.trim()) {
                      const tag = newFilterTagInput.trim();
                      if (!(allTags ?? []).includes(tag)) toggleTagFilter(tag);
                      setNewFilterTagInput('');
                    }
                  }}
                />
                <Button
                  aria-label={tx('Tilføj tag', 'Add tag')} variant="ghost" size="icon" className="h-8 w-8" disabled={!newFilterTagInput.trim()}
                  onClick={() => {
                    const tag = newFilterTagInput.trim();
                    if (tag && !(allTags ?? []).includes(tag)) toggleTagFilter(tag);
                    setNewFilterTagInput('');
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="pt-1 border-t">
              {!saveListOpen ? (
                <Button variant="outline" size="sm" className="gap-1.5 mt-3" onClick={() => setSaveListOpen(true)} disabled={!hasActiveFilters}>
                  <BookmarkPlus className="h-3.5 w-3.5" /> {t('pages.leads.saveAsList')}
                </Button>
              ) : (
                <div className="flex items-center gap-2 mt-3">
                  <Input
                    value={newListName}
                    onChange={e => setNewListName(e.target.value)}
                    placeholder={t('pages.leads.listNamePlaceholder')}
                    className="h-8 text-sm"
                    onKeyDown={e => { if (e.key === 'Enter') handleSaveList(); if (e.key === 'Escape') setSaveListOpen(false); }}
                    autoFocus
                  />
                  <Button size="sm" className="h-8" onClick={handleSaveList} aria-label={t('common.save')} disabled={!newListName.trim() || createSavedFilter.isPending}><Save className="h-3.5 w-3.5" /></Button>
                  <Button variant="ghost" size="sm" className="h-8" aria-label={t('common.cancel')} onClick={() => setSaveListOpen(false)}><X className="h-3.5 w-3.5" /></Button>
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Active filter chips */}
      {(statusFilter !== 'all' || industryFilter !== 'all' || selectedTags.length > 0 || ownerFilter !== 'all') && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {statusFilter !== 'all' && (
            <button onClick={() => setStatusFilter('all')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground hover:bg-muted/80">
              {statusLabels[statusFilter]} <X className="h-3 w-3" />
            </button>
          )}
          {industryFilter !== 'all' && (
            <button onClick={() => setIndustryFilter('all')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground hover:bg-muted/80">
              {t(`pages.leads.${INDUSTRY_OPTIONS.find(o => o.value === industryFilter)?.labelKey}`)} <X className="h-3 w-3" />
            </button>
          )}
          {ownerFilter !== 'all' && (
            <button onClick={() => setOwnerFilter('all')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground hover:bg-muted/80">
              {ownerOptions.find(([id]) => id === ownerFilter)?.[1]} <X className="h-3 w-3" />
            </button>
          )}
          {selectedTags.map(tag => (
            <button key={tag} onClick={() => toggleTagFilter(tag)} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs ${getTagColor(tag)}`}>
              {tag} <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="flex items-center gap-3 p-3 rounded-xl bg-primary/10 border border-primary/20">
          <span className="text-sm font-medium">{selectedIds.size} {t('pages.leads.selected')}</span>
          <Select onValueChange={v => {
            bulkUpdate.mutate({ ids: Array.from(selectedIds), data: { status: v } }, {
              onSuccess: () => { toast.success(t('pages.leads.bulkStatusUpdated')); setSelectedIds(new Set()); },
              onError: () => toast.error(t('common.error')),
            });
          }}>
            <SelectTrigger className="h-8 w-[160px]"><SelectValue placeholder={t('pages.leads.bulkSetStatus')} /></SelectTrigger>
            <SelectContent>
              {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select onValueChange={v => {
            const folderId = v === '__none__' ? null : v;
            bulkUpdate.mutate({ ids: Array.from(selectedIds), data: { folder_id: folderId } }, {
              onSuccess: () => { toast.success(t('pages.leads.bulkMoved')); setSelectedIds(new Set()); },
              onError: () => toast.error(t('common.error')),
            });
          }}>
            <SelectTrigger className="h-8 w-[160px]"><SelectValue placeholder={t('pages.leads.bulkMoveFolder')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">{t('pages.leads.noFolder')}</SelectItem>
              {(folders ?? []).map((f: LeadFolder) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="destructive" size="sm" className="gap-1.5" onClick={() => setDeleteTargetId('__bulk__')}>
            <Trash2 className="h-3.5 w-3.5" /> {t('pages.leads.bulkDelete')}
          </Button>
          <Button variant="ghost" size="sm" aria-label={t('common.cancel')} onClick={() => setSelectedIds(new Set())}><X className="h-3.5 w-3.5" /></Button>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-[2rem] border border-white/70 bg-white/68 shadow-[0_24px_80px_rgba(45,77,150,0.13)] backdrop-blur-2xl">
        {isLoading ? (
          <div className="p-6 space-y-3">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        ) : visibleLeads.length === 0 ? (
          <EmptyState
            bare
            icon={Search}
            title={t('pages.leads.noLeads')}
            action={{ label: t('pages.leads.addLead'), onClick: () => setIsCreateOpen(true), icon: Plus }}
            secondaryAction={{ label: t('pages.leads.import'), onClick: () => setIsImportOpen(true), icon: Upload }}
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-white/55">
                <TableRow className="border-white/80 hover:bg-transparent">
                  <TableHead className="w-[40px]">
                    <Checkbox
                      aria-label={tx('Vælg alle', 'Select all')}
                      checked={visibleLeads.length > 0 && selectedIds.size === visibleLeads.length}
                      onCheckedChange={checked => {
                        if (checked) setSelectedIds(new Set(visibleLeads.map((l: Lead) => l.id)));
                        else setSelectedIds(new Set());
                      }}
                    />
                  </TableHead>
                  <TableHead className="cursor-pointer select-none" onClick={() => toggleSort('name')}>{t('pages.leads.title')}<SortIcon col="name" /></TableHead>
                  <TableHead>{t('pages.leads.status')}</TableHead>
                  <TableHead>{t('pages.leads.nextAction')}</TableHead>
                  <TableHead>{t('pages.leads.owner')}</TableHead>
                  <TableHead className="cursor-pointer select-none" onClick={() => toggleSort('score')}>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex items-center">{t('pages.leads.potential')}<SortIcon col="score" /></span>
                      </TooltipTrigger>
                      <TooltipContent>{t('pages.leads.scoreManualHint')}</TooltipContent>
                    </Tooltip>
                  </TableHead>
                  <TableHead className="cursor-pointer select-none" onClick={() => toggleSort('last_touched_at')}>{t('pages.leads.lastTouched')}<SortIcon col="last_touched_at" /></TableHead>
                  <TableHead className="w-[110px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {leadRows}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {/* Shared delete confirmation for row + bulk delete */}
      <AlertDialog open={!!deleteTargetId} onOpenChange={open => { if (!open) setDeleteTargetId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('common.confirmDelete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTargetId === '__bulk__' ? `${t('pages.leads.bulkDeleteDesc')} (${selectedIds.size})` : t('common.confirmDeleteDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTargetId === '__bulk__') {
                  bulkDelete.mutate(Array.from(selectedIds), {
                    onSuccess: () => { toast.success(t('pages.leads.bulkDeleted')); setSelectedIds(new Set()); },
                    onError: () => toast.error(t('common.error')),
                  });
                } else if (deleteTargetId) {
                  deleteLead.mutate(deleteTargetId);
                }
                setDeleteTargetId(null);
              }}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Density toggle + pagination */}
      {totalCount > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <p className="text-sm text-muted-foreground">
              {page * pageSize + 1}–{Math.min((page + 1) * pageSize, totalCount)} {t('common.of') || 'of'} {totalCount}
            </p>
            <div className="hidden sm:flex items-center gap-1 text-xs">
              <button onClick={() => setDensity('compact')} className={`px-2 py-1 rounded-md ${density === 'compact' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{t('pages.leads.densityCompact')}</button>
              <button onClick={() => setDensity('comfortable')} className={`px-2 py-1 rounded-md ${density === 'comfortable' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{t('pages.leads.densityComfortable')}</button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button aria-label={tx('Forrige side', 'Previous page')} variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-sm text-muted-foreground">{page + 1} / {totalPages}</span>
            <Button aria-label={tx('Næste side', 'Next page')} variant="outline" size="sm" disabled={page + 1 >= totalPages} onClick={() => setPage(p => p + 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Helper banner for very small lead lists */}
      {totalCount > 0 && totalCount < 5 && (
        <Card className="rounded-2xl border-dashed">
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="font-semibold text-sm">{t('pages.leads.buildYourList')}</p>
              <p className="text-sm text-muted-foreground">{t('pages.leads.buildYourListDesc')}</p>
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setIsImportOpen(true)}><Upload className="h-3.5 w-3.5" /> {t('pages.leads.import')}</Button>
              <Button size="sm" className="gap-1.5" onClick={() => navigate(`/${isLocale(params.locale) ? params.locale : 'en'}/app/crm/lead-generation`)}><Sparkles className="h-3.5 w-3.5" /> {t('pages.leads.startLeadGen')}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Lead Detail Sheet */}
      <Sheet open={!!selectedLead} onOpenChange={open => {
        if (open) return;
        // Status/potential autosave, but notes/tags/phone/company only saved
        // via the Save button at the bottom — closing the panel silently
        // threw those edits away. Save them on close when anything changed.
        if (selectedLead) {
          const dirty = (selectedLead.notes || '') !== editNotes
            || (selectedLead.phone || '') !== editPhone
            || (selectedLead.company_name || '') !== editCompany
            || (selectedLead.vat_number || '') !== editVat
            || (selectedLead.industry || '') !== editIndustry
            || JSON.stringify(selectedLead.tags || []) !== JSON.stringify(editTags);
          if (dirty) {
            // Keep the saved number, but don't lose the other edits.
            if (vatEditInvalid) toast.error(t('clients.invalidVat'));
            const lead = selectedLead;
            const opened = openedRef.current;
            updateLead.mutateAsync({ id: selectedLead.id, data: { notes: editNotes, phone: editPhone, company_name: editCompany, vat_number: vatEditInvalid ? selectedLead.vat_number : editVat.trim() || null, tags: editTags, industry: editIndustry || null } })
              .then(() => toast.success(t('common.saved')))
              .catch(() => {
                toast.error(t('common.error'));
                // Reopen with what was typed. If another lead has been opened since, the
                // fields now belong to that one, so only name what was not saved.
                if (openedRef.current === opened) setSelectedLead(lead);
                else toast.error(`${tx('Ikke gemt', 'Not saved')}: ${lead.name}`);
              });
          }
        }
        setSelectedLead(null);
      }}>
        <SheetContent className="sm:max-w-lg overflow-y-auto">
          {selectedLead && (
            <>
              <SheetHeader>
                <SheetTitle className={selectedProtection?.state === 'protected' ? 'text-xl font-black text-destructive' : 'text-xl'}>{selectedLead.name}</SheetTitle>
              </SheetHeader>
              <AdProtectionNotice protection={selectedProtection} className="mt-4" />
              <div className="flex items-center gap-2 mt-4">
                <a
                  href={`tel:${selectedLead.phone || ''}`}
                  aria-disabled={callBlocked || undefined}
                  onClick={e => { if (callBlocked) e.preventDefault(); }}
                  className={!selectedLead.phone || callBlocked ? 'pointer-events-none opacity-40' : ''}
                >
                  <Button variant="outline" size="sm" className="gap-1.5"><Phone className="h-3.5 w-3.5" /> {t('pages.leads.callAction')}</Button>
                </a>
                {contactEmail(selectedLead.email) ? (
                  <a href={`mailto:${contactEmail(selectedLead.email)}`}>
                    <Button variant="outline" size="sm" className="gap-1.5"><Mail className="h-3.5 w-3.5" /> {t('pages.leads.emailAction')}</Button>
                  </a>
                ) : (
                  <Button variant="outline" size="sm" className="gap-1.5" disabled><Mail className="h-3.5 w-3.5" /> {t('pages.leads.emailAction')}</Button>
                )}
              </div>
              <div className="space-y-6 mt-6">
                {/* Contact Info */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm"><Mail className="h-4 w-4 text-muted-foreground" /><span>{contactEmail(selectedLead.email) || t('pages.leads.noEmail')}</span></div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('common.phone')}</Label>
                    <Input value={editPhone} onChange={e => setEditPhone(e.target.value)} placeholder={t('common.phone')} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">{t('pages.leads.company')}</Label>
                    <Input value={editCompany} onChange={e => setEditCompany(e.target.value)} placeholder={t('pages.leads.company')} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="lead-edit-vat" className="text-xs text-muted-foreground">{t('companySettings.cvr')}/VAT</Label>
                    <Input id="lead-edit-vat" value={editVat} onChange={e => setEditVat(e.target.value)} placeholder="DK12345678" className={vatEditInvalid ? 'border-destructive' : ''} />
                    {vatEditInvalid && <p className="text-xs text-destructive">{t('clients.invalidVat')}</p>}
                  </div>
                </div>

                {/* Industry */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t('pages.leads.industry')}</Label>
                  <Select value={editIndustry || 'none'} onValueChange={v => setEditIndustry(v === 'none' ? '' : v)}>
                    <SelectTrigger className="mt-1"><SelectValue placeholder={t('pages.leads.selectIndustry')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">—</SelectItem>
                      {INDUSTRY_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{t(`pages.leads.${o.labelKey}`)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                {/* Folder */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t('pages.leads.folder')}</Label>
                  <Select
                    value={selectedLead.folder_id || 'none'}
                    onValueChange={v => {
                      const folderId = v === 'none' ? null : v;
                      moveToFolder.mutate({ leadId: selectedLead.id, folderId }, {
                        onSuccess: () => {
                          setSelectedLead(cur => cur?.id === selectedLead.id ? { ...cur, folder_id: folderId } : cur);
                          toast.success(t('pages.leads.leadMoved'));
                        },
                      });
                    }}
                  >
                    <SelectTrigger className="mt-1"><SelectValue placeholder={t('pages.leads.selectFolder')} /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('pages.leads.noFolder')}</SelectItem>
                      {(folders ?? []).map((f: LeadFolder) => (
                        <SelectItem key={f.id} value={f.id}>
                          <span className="flex items-center gap-1.5">
                            <FolderOpen className="h-3.5 w-3.5" style={{ color: f.color }} />
                            {f.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Tags */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t('pages.leads.tags')}</Label>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {editTags.map(tag => (
                      <span key={tag} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${getTagColor(tag)}`}>
                        {tag}
                        <button onClick={() => removeTag(tag)} className="hover:opacity-70"><X className="h-3 w-3" /></button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2 mt-2">
                    <Input
                      value={newTagInput}
                      onChange={e => setNewTagInput(e.target.value)}
                      placeholder={t('pages.leads.tagsPlaceholder')}
                      className="h-8 text-sm"
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(newTagInput); } }}
                    />
                    <Button variant="outline" size="sm" className="h-8" onClick={() => addTag(newTagInput)} disabled={!newTagInput.trim()}>
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {/* Suggested tags from existing */}
                  {(allTags ?? []).filter(t => !editTags.includes(t)).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {(allTags ?? []).filter(t => !editTags.includes(t)).slice(0, 8).map(tag => (
                        <button key={tag} onClick={() => setEditTags([...editTags, tag])} className={`px-2 py-0.5 rounded-full text-[10px] font-medium opacity-50 hover:opacity-100 transition-opacity ${getTagColor(tag)}`}>
                          + {tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Status & Priority */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('pages.leads.status')}</Label>
                    <Select value={selectedLead.status} onValueChange={(v: Enums<'lead_status'>) => handleStatusChange(selectedLead.id, v)}>
                      <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t('pages.leads.potential')}</Label>
                    <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                      {[
                        { label: t('pages.leads.priorityLow'), score: 2 },
                        { label: t('pages.leads.priorityNormal'), score: 3 },
                        { label: t('pages.leads.priorityHigh'), score: 5 },
                      ].map(opt => {
                        const active = getPriorityInfo(selectedLead.score, t).label === opt.label;
                        return (
                          <button
                            key={opt.label}
                            onClick={() => handleScoreChange(selectedLead.id, opt.score)}
                            className={`px-2 py-1 rounded-md text-xs font-medium transition-colors ${active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Value */}
                <div>
                  <Label className="text-xs text-muted-foreground flex items-center gap-1">
                    {t('pages.leads.estimatedValue') || 'Estimated Deal Value'}
                  </Label>
                  <p className="text-lg font-semibold">{selectedLead.value ? `${Number(selectedLead.value).toLocaleString(dateLocaleTag())} ${selectedLead.currency || 'DKK'}` : '–'}</p>
                </div>

                {/* AI Relationship Summary */}
                <LeadAiSummaryPanel leadId={selectedLead.id} />

                {/* AI-assisted follow-up: prepare → review → approve */}
                <LeadFollowupAction leadId={selectedLead.id} leadName={selectedLead.name} />

                {/* Notes */}
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">{t('pages.leads.notes') || 'Notes'}</Label>
                  <Textarea value={editNotes} onChange={e => setEditNotes(e.target.value)} placeholder={t('pages.leads.notesPlaceholder') || 'Add notes...'} rows={4} />
                </div>

                {/* Related Deals */}
                {relatedDeals.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">{t('pages.deals.title')}</Label>
                    {relatedDeals.map((d: Deal) => (
                      <div key={d.id} className="flex items-center gap-2 p-2 rounded-lg bg-muted/50">
                        <Briefcase className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-medium">{d.title}</span>
                        <Badge variant="outline" className="ml-auto text-xs">{getStageLabelFor(d.stage, locale, pipelineStages)}</Badge>
                      </div>
                    ))}
                  </div>
                )}

                {/* Meta */}
                <div className="text-xs text-muted-foreground space-y-1">
                  <p>{t('common.created')}: {new Date(selectedLead.created_at).toLocaleDateString(dateLocaleTag())}</p>
                  {selectedLead.last_touched_at && <p>{t('pages.leads.lastTouched') || 'Last activity'}: {new Date(selectedLead.last_touched_at).toLocaleDateString(dateLocaleTag())}</p>}
                </div>

                {/* Convert to Deal — one atomic server-side conversion
                    (convert_lead_to_deal RPC): finds-or-creates the linked
                    customer and the deal together, so this can never leave
                    an orphan deal (no customer_id) or a duplicate contact
                    behind. Deal already exists on success, so this goes
                    straight to it instead of a pre-fill dialog. */}
                <Button
                  variant="default"
                  className="w-full gap-2"
                  disabled={convertToDeal.isPending}
                  onClick={async () => {
                    const locale = isLocale(params.locale) ? params.locale : 'en';
                    try {
                      const result = await convertToDeal.mutateAsync({
                        leadId: selectedLead.id,
                        dealName: `Deal: ${selectedLead.name}`,
                        value: selectedLead.value ?? undefined,
                      });
                      // The RPC reuses an existing contact with the same email/phone;
                      // say so, otherwise the deal silently shows another name.
                      if (result?.dedupe_result === 'matched_existing') toast.info(t('pages.leads.convertedToExisting'));
                      navigate(`/${locale}/app/crm/deals`);
                    } catch {
                      toast.error(t('common.error'));
                    }
                  }}
                >
                  <Briefcase className="h-4 w-4" /> {t('pages.leads.convertToDeal') || 'Convert to Deal →'}
                </Button>

                {/* AI Email Writer button */}
                <Button variant="outline" className="w-full gap-2" disabled={!contactEmail(selectedLead.email)} onClick={() => { setAiEmailLead({ id: selectedLead.id, name: selectedLead.name, email: selectedLead.email }); setAiEmailOpen(true); }}>
                  <Sparkles className="h-4 w-4" /> {t('pages.leads.aiEmailWriter')}
                </Button>
                {!contactEmail(selectedLead.email) && (
                  <p className="text-xs text-muted-foreground">{t('pages.leads.noEmailHint')}</p>
                )}

                {/* Save */}
                <Button onClick={handleSaveLead} disabled={updateLead.isPending} className="w-full">
                  <Save className="h-4 w-4 mr-2" />
                  {updateLead.isPending ? t('common.saving') : t('common.save')}
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <CsvImportWizard open={isImportOpen} onOpenChange={setIsImportOpen} />

      {/* AI Email Writer */}
      {aiEmailLead && (
        <AIEmailWriter
          open={aiEmailOpen}
          onOpenChange={setAiEmailOpen}
          leadId={aiEmailLead.id}
          leadName={aiEmailLead.name}
          leadEmail={aiEmailLead.email}
        />
      )}
    </div>
  );
}
