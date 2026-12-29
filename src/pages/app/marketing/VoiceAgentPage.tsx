import { uniqueChannel } from '@/lib/realtime';
import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { invokeFunction } from '@/lib/functions';
import { showError } from '@/lib/showError';
import { useAuth } from '@/hooks/useAuth';
import { useI18n } from '@/lib/i18n';
import { useConnectVoiceTelephony, useVoiceTelephonyAccount } from '@/hooks/api/useVoiceTelephony';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { InboundReceptionistCard } from '@/components/voice/InboundReceptionistCard';
import { SegmentedControl } from '@/components/workspace/SegmentedControl';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { Bot, Phone, CheckCircle2, XCircle, ExternalLink, Plus, Play, Mic, Sparkles, AlertCircle, Loader2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { dateLocaleTag, t3 } from '@/lib/inlineI18n';

interface TwilioAccount { account_sid: string; }
interface VoiceAgent { id: string; name: string; voice: string; language: string; system_prompt: string; greeting: string; is_active: boolean; }
interface VoiceCall { id: string; status: string; direction: string; to_number: string; from_number: string | null; duration_seconds: number; recording_url: string | null; summary: string | null; started_at: string | null; agent_id: string | null; }
interface VoiceCallEvent { id: string; call_id: string; event_type: string; speaker: string | null; content: string | null; created_at: string; }

/** The other party: whoever rang us, or whoever we rang. */
const otherNumber = (c: VoiceCall) => (c.direction === 'inbound' ? c.from_number || '—' : c.to_number);

const VOICES = ['alloy', 'echo', 'shimmer', 'nova', 'onyx', 'fable'];
const LANGUAGES = [{ v: 'da', l: 'Dansk' }, { v: 'en', l: 'English' }, { v: 'de', l: 'Deutsch' }];

export default function VoiceAgentPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { data: twilioInfo, refetch: refetchTwilio } = useVoiceTelephonyAccount();
  const connectVoiceProvider = useConnectVoiceTelephony();
  const [loading, setLoading] = useState(true);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [agents, setAgents] = useState<VoiceAgent[]>([]);
  const [calls, setCalls] = useState<VoiceCall[]>([]);
  const [events, setEvents] = useState<VoiceCallEvent[]>([]);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [tab, setTab] = useState<'connections' | 'agents' | 'inbound' | 'live' | 'history'>('connections');

  // Twilio belongs to the AI Voice Agent only. The Device Power Dialer never reads this state.
  const twilioConnected = twilioInfo?.connected === true;
  const twilioPhoneNumbers = twilioInfo?.phoneNumbers || [];
  const hasTwilioNumber = twilioPhoneNumbers.length > 0;
  const twilio: TwilioAccount | null = twilioConnected
    ? { account_sid: twilioInfo?.account?.sid || 'connected' }
    : null;

  // Last logged status transition (shown in header)
  const [lastStatusChange, setLastStatusChange] = useState<{ status: string; at: string } | null>(null);

  // Auto-refresh: on focus + every 10s while tab is visible
  useEffect(() => {
    const onFocus = () => refetchTwilio();
    window.addEventListener('focus', onFocus);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refetchTwilio();
    }, 10000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [refetchTwilio]);

  // Load most recent Twilio status transition from audit log
  const loadLastStatusChange = async (cid: string) => {
    const { data } = await supabase
      .from('activity_logs')
      .select('metadata, created_at')
      .eq('company_id', cid)
      .eq('action_type', 'twilio_status_changed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const status = (data.metadata as { new_status?: string } | null)?.new_status || 'unknown';
      setLastStatusChange({ status, at: data.created_at });
    }
  };

  // New agent dialog
  const [agentDialog, setAgentDialog] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentVoice, setAgentVoice] = useState('alloy');
  const [agentLanguage, setAgentLanguage] = useState('da');
  const [agentPrompt, setAgentPrompt] = useState('You are a friendly sales assistant calling on behalf of our company. Be polite, brief, and helpful.');
  const [agentGreeting, setAgentGreeting] = useState(() => t3("Hej, det er en AI-assistent fra os. Har du to minutter til en kort snak?", "Hi, this is an AI assistant calling from us. Do you have two minutes for a quick chat?", "Hallo, hier ist ein KI-Assistent von uns. Haben Sie zwei Minuten für ein kurzes Gespräch?"));

  // Call dialog
  const [callDialog, setCallDialog] = useState(false);
  const [callAgentId, setCallAgentId] = useState('');
  const [callTo, setCallTo] = useState('');
  const [calling, setCalling] = useState(false);

  const loadAll = async () => {
    if (!user) return;
    setLoading(true);
    try {
      // user from useAuth() is the profile row: its `id` is the profile id,
      // not the auth uid, so the old .eq('user_id', user.id) lookup matched
      // nothing (406) and the page never loaded agents or calls.
      const profile = { company_id: user.company_id };
      if (!profile.company_id) { setLoading(false); return; }
      setCompanyId(profile.company_id);

      const [ag, cl] = await Promise.all([
        supabase.from('voice_agents').select('*').eq('company_id', profile.company_id).order('created_at', { ascending: false }),
        supabase.from('voice_calls').select('*').eq('company_id', profile.company_id).order('created_at', { ascending: false }).limit(50),
      ]);
      setAgents(ag.data || []);
      setCalls(cl.data || []);
      loadLastStatusChange(profile.company_id);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadAll(); }, [user?.id]);

  // Realtime subscription for calls + events
  useEffect(() => {
    if (!companyId) return;
    const channel = supabase
      .channel(uniqueChannel(`voice-${companyId}`))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'voice_calls', filter: `company_id=eq.${companyId}` }, () => loadAll())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'voice_call_events', filter: `company_id=eq.${companyId}` }, (payload) => {
        const ev = payload.new as VoiceCallEvent;
        if (ev.call_id === selectedCallId) setEvents(prev => [...prev, ev]);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, selectedCallId]);

  // Load events when call selected
  useEffect(() => {
    if (!selectedCallId) { setEvents([]); return; }
    supabase.from('voice_call_events').select('*').eq('call_id', selectedCallId).order('created_at').then(({ data }) => setEvents(data || []));
  }, [selectedCallId]);

  // Helper: invoke edge function and surface real error from response body
  const invokeWithError = async (fn: string, body: Record<string, unknown>) => {
    const data = await invokeFunction<{ error?: string } & Record<string, unknown>>(fn, { body });
    if (data?.error) throw new Error(data.error);
    return data;
  };

  const createAgent = async () => {
    if (!agentName.trim() || !companyId) return;
    const { error } = await supabase.from('voice_agents').insert({
      company_id: companyId,
      name: agentName.trim(),
      voice: agentVoice,
      language: agentLanguage,
      system_prompt: agentPrompt,
      greeting: agentGreeting,
      created_by: user?.user_id,
    });
    if (error) { toast.error(error.message); return; }
    toast.success(t('voiceAgent.agentCreated'));
    setAgentDialog(false);
    setAgentName('');
    loadAll();
  };

  const startCall = async () => {
    if (!callAgentId || !callTo) return;
    setCalling(true);
    try {
      const data = await invokeFunction<{ error?: string; callId?: string }>('voice-agent-call', { body: { agentId: callAgentId, toNumber: callTo } });
      if (data?.error) throw new Error(data.error);
      toast.success(t('voiceAgent.callInitiated'));
      setCallDialog(false);
      setCallTo('');
      setSelectedCallId(data.callId!);
      loadAll();
    } catch (e) {
      showError(e, { module: 'voice-agent-call' });
    } finally {
      setCalling(false);
    }
  };

  // AI needs no per-company setup (shared, platform-level provider).
  // Twilio connection alone is enough to manage agents; a phone number is required to actually place a call.
  const isReady = !!twilio;
  const canCall = isReady && hasTwilioNumber;

  const connectVoiceTelephony = async () => {
    try {
      await connectVoiceProvider.mutateAsync();
      toast.success(t('voiceAgent.connectionSaved'));
    } catch (error) {
      showError(error, { module: 'voice-telephony' });
    }
  };

  return (
    <div className="workspace-theme space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-3">
            <Bot className="h-8 w-8 text-primary" />
            {t('voiceAgent.title') || 'Voice Agent'}
          </h1>
          <p className="text-muted-foreground mt-1">{t('voiceAgent.subtitle') || 'AI-powered phone calls — every step recorded and transcribed.'}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {canCall ? (
              <Badge variant="default" className="gap-1.5 bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t('voiceAgent.twilioConnected')} · {twilioPhoneNumbers.length} {twilioPhoneNumbers.length === 1 ? t('voiceAgent.numberSingular') : t('voiceAgent.numberPlural')} {t('voiceAgent.readySuffix')}
              </Badge>
            ) : isReady ? (
              <Badge variant="outline" className="gap-1.5 border-amber-500/40 text-amber-300 bg-amber-500/10">
                <AlertCircle className="h-3.5 w-3.5" />
                {t('voiceAgent.twilioConnectedNoNumber')}
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1.5 border-destructive/40 text-destructive bg-destructive/10">
                <XCircle className="h-3.5 w-3.5" />
                {t('voiceAgent.twilioNotConnected')}
              </Badge>
            )}
            {!isReady && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1.5"
                onClick={connectVoiceTelephony}
                disabled={connectVoiceProvider.isPending}
              >
                {connectVoiceProvider.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                {t('voiceAgent.connectVoiceTelephony')}
              </Button>
            )}
            {isReady && !hasTwilioNumber && (
              <Button asChild size="sm" variant="outline" className="h-7 gap-1.5">
                <a href="https://console.twilio.com/" target="_blank" rel="noreferrer">
                  {t('voiceAgent.manageNumbers')} <ExternalLink className="h-3 w-3" />
                </a>
              </Button>
            )}
            {lastStatusChange && (
              <span className="text-xs text-muted-foreground">
                {t('voiceAgent.lastChange')} {formatDistanceToNow(new Date(lastStatusChange.at), { addSuffix: true })}
              </span>
            )}
          </div>
        </div>
        {canCall && agents.length > 0 && (
          <Button onClick={() => setCallDialog(true)} className="gap-2">
            <Phone className="h-4 w-4" /> {t('voiceAgent.startCall') || 'Start AI Call'}
          </Button>
        )}
      </div>

      <div className="space-y-4">
        <SegmentedControl<'connections' | 'agents' | 'inbound' | 'live' | 'history'>
          layoutId="voiceAgentTabPill"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'connections', label: t('voiceAgent.tabs.connections') || 'Connections' },
            { value: 'agents', label: t('voiceAgent.tabs.agents') || 'Agents', disabled: !isReady },
            { value: 'inbound', label: t('voiceAgent.tabs.inbound') },
            { value: 'live', label: t('voiceAgent.tabs.live') || 'Live & Timeline' },
            { value: 'history', label: t('voiceAgent.tabs.history') || 'History' },
          ]}
        />

        {/* CONNECTIONS */}
        {tab === 'connections' && <div className="space-y-4">
          {loading ? <Skeleton className="h-48 w-full" /> : (
            <div className="grid gap-4 md:grid-cols-2">
              {/* Twilio card */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2"><Phone className="h-5 w-5" /> Twilio</CardTitle>
                    {twilio ? <Badge variant="default" className="gap-1"><CheckCircle2 className="h-3 w-3" />{t('voiceAgent.connected')}</Badge>
                            : <Badge variant="destructive" className="gap-1"><XCircle className="h-3 w-3" />{t('voiceAgent.notConnected')}</Badge>}
                  </div>
                  <CardDescription>{t('voiceAgent.twilioCardDesc')}</CardDescription>
                </CardHeader>
                <CardContent>
                  {twilio ? (
                    <div className="text-sm space-y-2">
                      <div className="text-muted-foreground">{t('voiceAgent.accountSid')}</div>
                      <code className="text-xs">{twilio.account_sid.slice(0, 12)}…{twilio.account_sid.slice(-4)}</code>
                      {!hasTwilioNumber && (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                          {t('voiceAgent.numberMissingHelp')}
                        </div>
                      )}
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      className="w-full gap-2"
                      onClick={connectVoiceTelephony}
                      disabled={connectVoiceProvider.isPending}
                    >
                      {connectVoiceProvider.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                      {t('voiceAgent.connectVoiceTelephony')}
                    </Button>
                  )}
                </CardContent>
              </Card>

              {/* AI model — shared, platform-level external provider. No
                  per-company connection needed. */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5" /> AI-model</CardTitle>
                    <Badge variant="outline">{t3("Ekstern udbyder", "External provider", "Externer Anbieter")}</Badge>
                  </div>
                  <CardDescription>{t3("Svarene i samtalen kommer fra en fælles model hos en ekstern AI-udbyder. Du skal ikke sætte noget op.", "Replies in the call come from a shared model at an external AI provider. There is nothing to set up.", "Die Antworten im Gespräch kommen von einem gemeinsamen Modell eines externen KI-Anbieters. Du musst nichts einrichten.")}</CardDescription>
                </CardHeader>
              </Card>
            </div>
          )}

          {!isReady && !loading && (
            <Card className="border-dashed">
              <CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">{t('voiceAgent.voiceSetupHelp')}</p>
              </CardContent>
            </Card>
          )}
        </div>}

        {/* AGENTS */}
        {tab === 'agents' && <div className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={() => setAgentDialog(true)} className="gap-2"><Plus className="h-4 w-4" /> {t('voiceAgent.newAgent')}</Button>
          </div>
          {agents.length === 0 ? (
            <Card><CardContent className="py-12 text-center text-muted-foreground">{t('voiceAgent.noAgentsYet')}</CardContent></Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {agents.map(a => (
                <Card key={a.id}>
                  <CardHeader>
                    <CardTitle className="text-base">{a.name}</CardTitle>
                    <CardDescription>{t('voiceAgent.voiceLabel')}: {a.voice} · {a.language.toUpperCase()}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <p className="text-xs text-muted-foreground line-clamp-3">{a.greeting}</p>
                    <Button size="sm" variant="outline" className="w-full gap-2" onClick={() => { setCallAgentId(a.id); setCallDialog(true); }}>
                      <Play className="h-3 w-3" /> {t('voiceAgent.testCall')}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>}

        {/* INBOUND */}
        {tab === 'inbound' && <InboundReceptionistCard agents={agents} />}

        {/* LIVE */}
        {tab === 'live' && <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="md:col-span-1">
              <CardHeader><CardTitle className="text-base">{t('voiceAgent.recentCalls')}</CardTitle></CardHeader>
              <CardContent className="space-y-1 max-h-96 overflow-y-auto">
                {calls.length === 0 ? <p className="text-sm text-muted-foreground">{t('voiceAgent.noCallsYet')}</p> : calls.slice(0, 20).map(c => (
                  <button key={c.id} onClick={() => setSelectedCallId(c.id)}
                    className={`w-full text-left p-2 rounded text-sm hover:bg-muted ${selectedCallId === c.id ? 'bg-muted' : ''}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{otherNumber(c)}</span>
                      <Badge variant={c.status === 'completed' ? 'default' : c.status === 'failed' ? 'destructive' : 'secondary'} className="text-xs">{c.status}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">{c.started_at ? formatDistanceToNow(new Date(c.started_at), { addSuffix: true }) : '—'}</div>
                  </button>
                ))}
              </CardContent>
            </Card>
            <Card className="md:col-span-2">
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Mic className="h-4 w-4" /> {t('voiceAgent.callTimeline')}</CardTitle></CardHeader>
              <CardContent>
                {!selectedCallId ? <p className="text-sm text-muted-foreground">{t('voiceAgent.selectCallPrompt')}</p> : (
                  <div className="space-y-3">
                    {(() => { const c = calls.find(x => x.id === selectedCallId); return c?.recording_url ? (
                      <div className="rounded-lg border p-3 bg-muted/30">
                        <div className="text-xs font-medium mb-2">{t('voiceAgent.recording')}</div>
                        <audio controls className="w-full" src={c.recording_url} />
                      </div>
                    ) : null; })()}
                    <div className="space-y-2 max-h-96 overflow-y-auto">
                      {events.length === 0 ? <p className="text-sm text-muted-foreground">{t('voiceAgent.waitingForEvents')}</p> : events.map(e => (
                        <div key={e.id} className="flex gap-3 text-sm border-l-2 border-border pl-3 py-1">
                          <div className="text-xs text-muted-foreground min-w-20">{new Date(e.created_at).toLocaleTimeString(dateLocaleTag())}</div>
                          <div className="flex-1">
                            <Badge variant="outline" className="text-xs mr-2">{e.speaker || t('voiceAgent.systemLabel')}</Badge>
                            <span className="text-muted-foreground text-xs mr-2">{e.event_type}</span>
                            {e.content && <div className="mt-1">{e.content}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>}

        {/* HISTORY */}
        {tab === 'history' && <div>
          <Card>
            <CardContent className="pt-6">
              {calls.length === 0 ? <p className="text-sm text-muted-foreground">{t('voiceAgent.noCallsYet')}</p> : (
                <div className="space-y-2">
                  {calls.map(c => (
                    <div key={c.id} className="flex items-center justify-between p-3 border rounded-lg">
                      <div>
                        <div className="font-medium">{otherNumber(c)}</div>
                        <div className="text-xs text-muted-foreground">{c.started_at ? new Date(c.started_at).toLocaleString(dateLocaleTag()) : '—'} · {c.duration_seconds}s</div>
                        {c.summary && <div className="text-xs mt-1 line-clamp-2 max-w-2xl">{c.summary}</div>}
                      </div>
                      <Badge variant={c.status === 'completed' ? 'default' : 'secondary'}>{c.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>}
      </div>

      {/* New Agent Dialog */}
      <Dialog open={agentDialog} onOpenChange={setAgentDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{t('voiceAgent.newVoiceAgentTitle')}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>{t('voiceAgent.nameLabel')}</Label><Input value={agentName} onChange={e => setAgentName(e.target.value)} placeholder="Sales Agent NL" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>{t('voiceAgent.voiceLabel')}</Label>
                <Select value={agentVoice} onValueChange={setAgentVoice}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{VOICES.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>{t('voiceAgent.languageLabel')}</Label>
                <Select value={agentLanguage} onValueChange={setAgentLanguage}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{LANGUAGES.map(l => <SelectItem key={l.v} value={l.v}>{l.l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>{t('voiceAgent.greetingLabel')}</Label>
              <Textarea value={agentGreeting} onChange={e => setAgentGreeting(e.target.value)} rows={2} />
            </div>
            <div><Label>{t('voiceAgent.systemPromptLabel')}</Label>
              <Textarea value={agentPrompt} onChange={e => setAgentPrompt(e.target.value)} rows={4} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAgentDialog(false)}>{t('voiceAgent.cancel')}</Button>
            <Button onClick={createAgent} disabled={!agentName.trim()}>{t('voiceAgent.createCta')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Call Dialog */}
      <Dialog open={callDialog} onOpenChange={setCallDialog}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('voiceAgent.startAiCallTitle')}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>{t('voiceAgent.agentLabel')}</Label>
              <Select value={callAgentId} onValueChange={setCallAgentId}>
                <SelectTrigger><SelectValue placeholder={t('voiceAgent.selectAgent')} /></SelectTrigger>
                <SelectContent>{agents.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>{t('voiceAgent.phoneNumberLabel')}</Label>
              <Input value={callTo} onChange={e => setCallTo(e.target.value)} placeholder="+45..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCallDialog(false)}>{t('voiceAgent.cancel')}</Button>
            <Button onClick={startCall} disabled={calling || !callAgentId || !callTo}>{calling ? t('voiceAgent.callingLabel') : t('voiceAgent.callCta')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
