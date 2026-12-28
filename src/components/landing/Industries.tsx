import { Link } from 'react-router-dom';
import { ArrowRight, CalendarCheck, Handshake, Hotel, Store, Wrench } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { ScrollReveal } from './ScrollReveal';

const GROUPS = [
  { key: 'Trades', icon: Wrench },
  { key: 'Appointments', icon: CalendarCheck },
  { key: 'Retail', icon: Store },
  { key: 'Advisers', icon: Handshake },
  { key: 'Hospitality', icon: Hotel },
] as const;

/** How five kinds of company start on the same platform. Only features that exist, and says what is missing. */
export function Industries() {
  const { t, locale } = useI18n();

  return (
    <section id="industries" className="relative py-28 md:py-40 overflow-hidden" aria-label={t('landing.industriesLabel')}>
      <div className="relative z-10 max-w-[1340px] mx-auto px-5 lg:px-10">
        <div className="grid grid-cols-12 gap-x-6 mb-14 lg:mb-16">
          <div className="col-span-12 lg:col-span-3">
            <div className="flex items-center gap-3 mb-6 lg:mb-0">
              <span className="font-mono text-[10.5px] tracking-[0.22em] text-muted-foreground/70 uppercase">
                {t('landing.industriesLabel')}
              </span>
              <div className="h-px w-10 bg-foreground/20" />
            </div>
          </div>
          <div className="col-span-12 lg:col-span-9 lg:pl-8">
            <h2 className="font-display text-[clamp(1.9rem,3.8vw,3rem)] text-foreground tracking-[-0.03em] leading-[1.05] max-w-[760px]">
              {t('landing.industriesHeadlinePre')}{' '}
              <span className="text-primary">{t('landing.industriesHeadlineItalic')}</span>{' '}
              {t('landing.industriesHeadlinePost')}
            </h2>
            <p className="mt-5 text-[14.5px] text-muted-foreground/90 leading-[1.6] max-w-[620px]">
              {t('landing.industriesSubtitle')}
            </p>
          </div>
        </div>

        <ul className="divide-y divide-foreground/[0.07] border-y border-foreground/[0.07]">
          {GROUPS.map(({ key, icon: Icon }, i) => (
            <ScrollReveal key={key} as="li" delay={i * 0.05} y={8} className="grid grid-cols-12 gap-x-6 gap-y-3 py-8">
              <div className="col-span-12 lg:col-span-3 flex items-start gap-3">
                <Icon className="w-5 h-5 mt-0.5 text-primary shrink-0" strokeWidth={1.5} aria-hidden />
                <h3 className="font-display text-[17px] font-semibold text-foreground tracking-[-0.01em] leading-[1.25]">
                  {t(`landing.industry${key}Title`)}
                </h3>
              </div>
              <p className="col-span-12 lg:col-span-6 lg:pl-8 text-[14px] text-muted-foreground leading-[1.65]">
                {t(`landing.industry${key}Body`)}
              </p>
              <p className="col-span-12 lg:col-span-3 text-[13px] text-foreground/80 leading-[1.6]">
                <span className="block text-muted-foreground">{t('landing.industriesStartWith')}</span>
                {t(`landing.industry${key}Modules`)}
              </p>
            </ScrollReveal>
          ))}
        </ul>

        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-4">
          <p className="text-[14px] text-muted-foreground leading-[1.6] max-w-[560px]">{t('landing.industriesOther')}</p>
          <Link
            to={`/${locale}/kontakt`}
            className="group inline-flex items-center gap-2 text-[14px] font-medium text-foreground border-b border-foreground/20 hover:border-foreground transition-colors pb-px"
          >
            {t('landing.contactCta')}
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}
