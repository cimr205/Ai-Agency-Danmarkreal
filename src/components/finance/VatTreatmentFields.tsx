import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DecimalInput } from '@/components/shared/DecimalInput';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n';
import { VAT_TREATMENTS, vatChoice, type VatChoice, type VatTreatment } from '@/lib/vatTreatment';

export function VatTreatmentFields({ value, onChange }: { value: VatChoice; onChange: (next: VatChoice) => void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${id}-treatment`}>{t('vatTreatment.label')}</Label>
          <Select value={value.treatment} onValueChange={(v) => onChange(vatChoice(v as VatTreatment, value.rate))}>
            <SelectTrigger id={`${id}-treatment`}><SelectValue /></SelectTrigger>
            <SelectContent>
              {VAT_TREATMENTS.map((k) => <SelectItem key={k} value={k}>{t(`vatTreatment.options.${k}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {value.treatment === 'custom' && (
          <div>
            <Label htmlFor={`${id}-rate`}>{t('vatTreatment.rate')}</Label>
            <DecimalInput id={`${id}-rate`} min={0} value={value.rate} onValueChange={(v) => onChange({ ...value, rate: Math.min(100, Math.max(0, v)) })} />
          </div>
        )}
      </div>
      <div>
        <Label htmlFor={`${id}-note`}>{t('vatTreatment.note')}</Label>
        <Input id={`${id}-note`} value={value.note} maxLength={200} onChange={(e) => onChange({ ...value, note: e.target.value })} />
      </div>
    </div>
  );
}
