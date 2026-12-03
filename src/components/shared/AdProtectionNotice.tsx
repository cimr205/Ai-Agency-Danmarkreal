import { AlertTriangle, Ban, CheckCircle2, Loader2 } from 'lucide-react';
import type { AdProtection, AdProtectionUnknownReason } from '@/lib/advertisingProtection';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const UNKNOWN_KEYS: Record<AdProtectionUnknownReason, string> = {
  no_company: 'adProtection.unknownNoCompany',
  not_found: 'adProtection.unknownNotFound',
  several: 'adProtection.unknownSeveral',
  not_reported: 'adProtection.unknownNotReported',
  lookup_failed: 'adProtection.unknownFailed',
};

/** The protection status in full: a bold warning when protected. */
export function AdProtectionNotice({ protection, className }: { protection: AdProtection | null; className?: string }) {
  const { t } = useI18n();
  if (!protection) return null;

  if (protection.state === 'protected') {
    const help = t(protection.basis === 'cvr' ? 'adProtection.protectedHelp' : 'adProtection.protectedByNameHelp')
      .replace('{company}', protection.company)
      .replace('{cvr}', protection.cvr);
    return (
      <div role="alert" className={cn('rounded-xl border-2 border-destructive bg-destructive/10 p-4 text-destructive', className)}>
        <p className="flex items-center gap-2 text-base font-extrabold uppercase tracking-wide">
          <Ban className="h-5 w-5 shrink-0" />
          {t(protection.basis === 'cvr' ? 'adProtection.protected' : 'adProtection.protectedByName')}
        </p>
        <p className="mt-1 text-sm font-semibold">{help}</p>
      </div>
    );
  }

  if (protection.state === 'checking') {
    return (
      <p role="status" className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
        <Loader2 className="h-4 w-4 animate-spin" />
        {t('adProtection.checking')}
      </p>
    );
  }

  if (protection.state === 'not_protected') {
    return (
      <p className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        {t(protection.basis === 'cvr' ? 'adProtection.notProtected' : 'adProtection.notProtectedByName')}
      </p>
    );
  }

  return (
    <div className={cn('rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm', className)}>
      <p className="flex items-center gap-2 font-bold">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        {t('adProtection.unknown')}
      </p>
      <p className="mt-1">{t(UNKNOWN_KEYS[protection.reason])}</p>
    </div>
  );
}

/** A short bold label for lists. Shows nothing unless the company is protected. */
export function AdProtectionLabel({ protection, className }: { protection: AdProtection | null; className?: string }) {
  const { t } = useI18n();
  if (protection?.state !== 'protected') return null;
  return (
    <span className={cn('inline-flex w-fit items-center gap-1 rounded-full bg-destructive px-2 py-0.5 text-[11px] font-extrabold uppercase text-destructive-foreground', className)}>
      <Ban className="h-3 w-3" />
      {t(protection.basis === 'cvr' ? 'adProtection.protected' : 'adProtection.protectedByName')}
    </span>
  );
}
