import { useState } from 'react';
import { tx } from '@/lib/inlineI18n';
import { Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

export interface ComposePayload {
  to: string;
  cc: string;
  subject: string;
  body: string;
}

interface ComposeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ComposeMode;
  initial: ComposePayload;
  sending: boolean;
  /** On a partial failure: who still needs the mail, so the draft can be retried. */
  onSend: (payload: ComposePayload) => Promise<{ to: string[]; ccSent: boolean } | void> | void;
}

const MAX_RECIPIENTS = 10;

const splitAddresses = (raw: string) => raw.split(/[,;]/).map(s => s.trim()).filter(Boolean);
const isAddress = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(/<([^>]+)>$/.exec(s)?.[1] ?? s);

export function parseRecipients(raw: string): string[] {
  return Array.from(new Set(splitAddresses(raw).filter(isAddress)));
}

export function invalidRecipients(raw: string): string[] {
  return splitAddresses(raw).filter(s => !isAddress(s));
}

export function ComposeDialog({ open, onOpenChange, mode, initial, sending, onSend }: ComposeDialogProps) {
  const { t } = useI18n();
  const [to, setTo] = useState(initial.to);
  const [cc, setCc] = useState(initial.cc);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);

  const titles: Record<ComposeMode, string> = {
    new: t('pages.email.composeTitle'),
    reply: t('pages.email.reply'),
    replyAll: t('pages.email.replyAll'),
    forward: t('pages.email.forwardTitle'),
  };

  const recipients = parseRecipients(to);
  const tooMany = recipients.length > MAX_RECIPIENTS;
  const invalid = [...invalidRecipients(to), ...invalidRecipients(cc)];
  const canSend = recipients.length > 0 && invalid.length === 0 && !tooMany && subject.trim() && body.trim() && !sending;

  const handleSend = async () => {
    if (!canSend) return;
    const failed = await onSend({ to, cc, subject, body });
    if (failed) {
      setTo(failed.to.join(', '));
      if (failed.ccSent) setCc('');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{titles[mode]}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label htmlFor="compose-to" className="text-sm font-medium">{t('pages.email.toLabel')}</label>
            <Input id="compose-to" value={to} onChange={e => setTo(e.target.value)} placeholder={t('pages.email.recipientPlaceholder')} className="mt-1" />
            {tooMany && <p className="mt-1 text-xs text-destructive">{t('pages.email.maxRecipients')}</p>}
            {invalid.length > 0 && <p role="alert" className="mt-1 text-xs text-destructive">{tx('Ugyldig adresse', 'Invalid address')}: {invalid.join(', ')}</p>}
          </div>
          {(mode === 'replyAll' || mode === 'new' || cc) && (
            <div>
              <label htmlFor="compose-cc" className="text-sm font-medium">Cc</label>
              <Input id="compose-cc" value={cc} onChange={e => setCc(e.target.value)} placeholder={t('pages.email.recipientPlaceholder')} className="mt-1" />
            </div>
          )}
          <div>
            <label htmlFor="compose-subject" className="text-sm font-medium">{t('pages.email.subject')}</label>
            <Input id="compose-subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder={t('pages.email.subject')} className="mt-1" />
          </div>
          <div>
            <label htmlFor="compose-body" className="text-sm font-medium">{t('pages.email.message')}</label>
            <Textarea id="compose-body" value={body} onChange={e => setBody(e.target.value)} placeholder={t('pages.email.writeMessage')} rows={10} className="mt-1" autoFocus={mode !== 'new'} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('pages.email.cancel')}</Button>
          <Button onClick={handleSend} disabled={!canSend}>
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            {recipients.length > 1 ? t('pages.email.sendToMultiple').replace('{count}', String(recipients.length)) : t('pages.email.send')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
