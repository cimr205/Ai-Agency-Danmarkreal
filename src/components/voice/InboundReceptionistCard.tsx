import { useEffect, useState } from 'react';
import { Loader2, PhoneIncoming } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useI18n } from '@/lib/i18n';
import { showError } from '@/lib/showError';
import { useSaveVoiceInbound, useVoiceInbound } from '@/hooks/api/useVoiceInbound';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

const FUNCTIONS_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

interface Props {
  agents: Array<{ id: string; name: string; is_active: boolean }>;
}

export function InboundReceptionistCard({ agents }: Props) {
  const { t } = useI18n();
  const { isAdmin, roles } = useAuth();
  const { data, isLoading, error } = useVoiceInbound();
  const save = useSaveVoiceInbound();
  const canEdit = isAdmin || roles.some((r) => r.role === 'owner');

  const [selectedNumber, setSelectedNumber] = useState('');
  const [agentId, setAgentId] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [transferNumber, setTransferNumber] = useState('');
  const [greeting, setGreeting] = useState('');

  const number = selectedNumber || data?.numbers[0] || '';
  const current = data?.settings.find((s) => s.phone_number === number);

  useEffect(() => {
    setAgentId(current?.agent_id ?? '');
    setEnabled(current?.enabled ?? false);
    setTransferNumber(current?.transfer_number ?? '');
    setGreeting(current?.greeting ?? '');
  }, [number, current]);

  const submit = async () => {
    try {
      await save.mutateAsync({ phoneNumber: number, agentId, enabled, transferNumber, greeting });
      toast.success(t('voiceAgent.inbound.saved'));
    } catch (e) {
      showError(e, { module: 'voice-agent-inbound' });
    }
  };

  if (isLoading) return <Skeleton className="h-64 w-full" />;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><PhoneIncoming className="h-5 w-5" /> {t('voiceAgent.inbound.title')}</CardTitle>
        <CardDescription>{t('voiceAgent.inbound.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">{t('voiceAgent.inbound.loadFailed')}</p>
        ) : !data?.numbers.length ? (
          <p className="text-sm text-muted-foreground">{t('voiceAgent.inbound.noNumbers')}</p>
        ) : agents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('voiceAgent.inbound.noAgents')}</p>
        ) : (
          <fieldset disabled={!canEdit} className="max-w-xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="inbound-enabled">{t('voiceAgent.inbound.enabled')}</Label>
              <Switch id="inbound-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={!canEdit} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inbound-number">{t('voiceAgent.inbound.number')}</Label>
              <Select value={number} onValueChange={setSelectedNumber}>
                <SelectTrigger id="inbound-number"><SelectValue /></SelectTrigger>
                <SelectContent>{data.numbers.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inbound-agent">{t('voiceAgent.agentLabel')}</Label>
              <Select value={agentId} onValueChange={setAgentId} disabled={!canEdit}>
                <SelectTrigger id="inbound-agent"><SelectValue placeholder={t('voiceAgent.selectAgent')} /></SelectTrigger>
                <SelectContent>{agents.map((a) => <SelectItem key={a.id} value={a.id} disabled={!a.is_active}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inbound-greeting">{t('voiceAgent.inbound.greeting')}</Label>
              <Textarea id="inbound-greeting" rows={2} maxLength={500} value={greeting} onChange={(e) => setGreeting(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t('voiceAgent.inbound.greetingHelp')}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inbound-transfer">{t('voiceAgent.inbound.transferNumber')}</Label>
              <Input id="inbound-transfer" type="tel" placeholder="+45..." value={transferNumber} onChange={(e) => setTransferNumber(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t('voiceAgent.inbound.transferHelp')}</p>
            </div>
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
              <p className="text-muted-foreground">{t('voiceAgent.inbound.webhookHelp')}</p>
              <div>{t('voiceAgent.inbound.webhookVoice')}: <code className="break-all">{FUNCTIONS_URL}/voice-agent-inbound</code></div>
              <div>{t('voiceAgent.inbound.webhookStatus')}: <code className="break-all">{FUNCTIONS_URL}/voice-agent-status</code></div>
            </div>
            {canEdit ? (
              <Button onClick={submit} disabled={!agentId || save.isPending} className="gap-2">
                {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t('voiceAgent.inbound.save')}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t('voiceAgent.inbound.adminOnly')}</p>
            )}
          </fieldset>
        )}
      </CardContent>
    </Card>
  );
}
