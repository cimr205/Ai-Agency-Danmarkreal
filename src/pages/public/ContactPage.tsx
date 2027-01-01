import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Phone } from 'lucide-react';
import { Footer } from '@/components/landing/Footer';
import { Navbar } from '@/components/landing/Navbar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { buildContactMessage, CONTACT_INDUSTRIES, submitContact } from '@/lib/contactSubmission';
import { loadLocale, useI18n } from '@/lib/i18n';
import { contactPageSchema } from '@/lib/validations';

// The shared inputs draw a white hairline made for dark surfaces; this page is light.
const BORDER = 'border-input';
const EMPTY = { name: '', company: '', phone: '', email: '', industry: '', need: '', consent: false };
type FieldName = Exclude<keyof typeof EMPTY, 'consent'>;
const FIELD_ORDER: FieldName[] = ['name', 'company', 'phone', 'email', 'industry', 'need'];

function Field({ name, label, error, children }: { name: FieldName; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`contact-${name}`}>{label}</Label>
      {children}
      {error && <p id={`contact-${name}-error`} className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export default function ContactPage() {
  const { t, locale } = useI18n();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const successRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { window.scrollTo(0, 0); }, []);
  // The form disappears on success, so move focus to the confirmation.
  useEffect(() => { if (status === 'sent') successRef.current?.focus(); }, [status]);

  const set = (name: FieldName, value: string) => {
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (status === 'sending') return;
    setFormError(null);

    const result = contactPageSchema.safeParse(form);
    if (!result.success) {
      const next: Partial<Record<FieldName, string>> = {};
      for (const issue of result.error.issues) next[issue.path[0] as FieldName] ??= issue.message;
      setErrors(next);
      setFormError('contactPage.errorFields');
      const first = FIELD_ORDER.find((name) => next[name]);
      if (first) document.getElementById(`contact-${first}`)?.focus();
      return;
    }

    setErrors({});
    setStatus('sending');
    const { name, email, phone, company, industry, need, consent } = result.data;
    // The call-back notes are written in Danish whatever the page language.
    await loadLocale('da').catch(() => {});
    const outcome = await submitContact({
      name, email, phone,
      message: buildContactMessage({ company, industry, need, consent, locale }),
    });
    if (outcome === 'ok') {
      setForm(EMPTY);
      setStatus('sent');
    } else {
      setStatus('idle');
      setFormError(outcome === 'rate_limited' ? 'contactPage.errorRateLimited' : 'contactPage.errorGeneric');
    }
  };

  const field = (name: FieldName) => ({
    id: `contact-${name}`,
    'aria-required': true,
    'aria-invalid': !!errors[name],
    'aria-describedby': errors[name] ? `contact-${name}-error` : undefined,
  });
  const text = (name: FieldName) => ({
    ...field(name),
    name,
    value: form[name],
    onChange: (e: { target: { value: string } }) => set(name, e.target.value),
  });
  const error = (name: FieldName) => (errors[name] ? t(errors[name]) : undefined);

  return (
    <div className="light landing-theme min-h-screen bg-background text-foreground">
      <Navbar />
      <main className="max-w-[1340px] mx-auto px-5 lg:px-10 pt-28 lg:pt-36 pb-24 grid grid-cols-12 gap-x-6 gap-y-12">
        <div className="col-span-12 lg:col-span-5 space-y-6">
          <h1 className="font-display text-[clamp(2.4rem,5vw,4rem)] font-semibold tracking-[-0.04em] leading-[0.98]">
            {t('contactPage.title')}
          </h1>
          <p className="text-[16.5px] text-muted-foreground leading-[1.6] max-w-[460px]">{t('contactPage.intro')}</p>
          <p className="text-[14.5px] text-muted-foreground leading-[1.6] max-w-[460px]">{t('contactPage.allIndustries')}</p>
          <div className="pt-6 border-t border-foreground/[0.08] max-w-[460px] space-y-3">
            <p className="text-sm text-muted-foreground">{t('contactPage.phoneLabel')}</p>
            <a href="tel:+4536233865" className="inline-flex items-center gap-2 text-lg font-semibold hover:text-primary transition-colors">
              <Phone className="w-4 h-4" aria-hidden /> +45 36 23 38 65
            </a>
            <p className="text-sm text-muted-foreground">AI Agency Danmark · CVR 45949923</p>
          </div>
        </div>

        <div className="col-span-12 lg:col-span-6 lg:col-start-7">
          {status === 'sent' ? (
            <div role="status" className="rounded-xl border border-border bg-card p-8 space-y-4">
              <CheckCircle2 className="w-8 h-8 text-primary" aria-hidden />
              <h2 ref={successRef} tabIndex={-1} className="font-display text-2xl font-semibold outline-none">
                {t('contactPage.successTitle')}
              </h2>
              <p className="text-muted-foreground">{t('contactPage.successBody')}</p>
              <Button variant="outline" onClick={() => setStatus('idle')}>{t('contactPage.successAgain')}</Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="rounded-xl border border-border bg-card p-6 lg:p-8 space-y-5">
              <p className="text-sm text-muted-foreground">{t('contactPage.requiredNote')}</p>
              <div className="grid sm:grid-cols-2 gap-5">
                <Field name="name" label={t('contactPage.name')} error={error('name')}>
                  <Input {...text('name')} autoComplete="name" maxLength={100} className={BORDER} />
                </Field>
                <Field name="company" label={t('contactPage.company')} error={error('company')}>
                  <Input {...text('company')} autoComplete="organization" maxLength={120} className={BORDER} />
                </Field>
                <Field name="phone" label={t('contactPage.phone')} error={error('phone')}>
                  <Input {...text('phone')} type="tel" autoComplete="tel" maxLength={20} className={BORDER} />
                </Field>
                <Field name="email" label={t('contactPage.email')} error={error('email')}>
                  <Input {...text('email')} type="email" autoComplete="email" maxLength={255} className={BORDER} />
                </Field>
              </div>
              <Field name="industry" label={t('contactPage.industry')} error={error('industry')}>
                <Select value={form.industry} onValueChange={(v) => set('industry', v)}>
                  <SelectTrigger {...field('industry')} className={BORDER}>
                    <SelectValue placeholder={t('contactPage.industryPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(CONTACT_INDUSTRIES).map(([value, key]) => (
                      <SelectItem key={value} value={value}>{t(key)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field name="need" label={t('contactPage.need')} error={error('need')}>
                <Textarea {...text('need')} placeholder={t('contactPage.needPlaceholder')} className={`${BORDER} min-h-[120px]`} maxLength={600} />
              </Field>

              <p className="text-sm text-muted-foreground">
                {t('contactPage.privacyNote')}{' '}
                <Link to={`/${locale}/privacy`} className="underline underline-offset-2 hover:text-foreground">{t('contactPage.privacyLink')}</Link>.
              </p>

              <div className="flex items-start gap-3 border-t border-border pt-5">
                <Checkbox
                  id="contact-consent"
                  className="mt-0.5"
                  checked={form.consent}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, consent: v === true }))}
                  aria-describedby="contact-consent-note"
                />
                <div className="space-y-1">
                  <Label htmlFor="contact-consent" className="font-normal leading-snug">{t('contactPage.consent')}</Label>
                  <p id="contact-consent-note" className="text-sm text-muted-foreground">{t('contactPage.consentNote')}</p>
                </div>
              </div>

              {formError && (
                <Alert variant="destructive"><AlertDescription>{t(formError)}</AlertDescription></Alert>
              )}
              <Button type="submit" size="lg" disabled={status === 'sending'} className="w-full sm:w-auto">
                {status === 'sending' ? t('contactPage.sending') : t('contactPage.submit')}
              </Button>
            </form>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
