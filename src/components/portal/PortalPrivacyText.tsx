import { useI18n } from '@/lib/i18n';
import type { PortalListing } from '@/lib/portal';

const SECTIONS = ['who', 'what', 'why', 'automation', 'recipients', 'keep', 'rights'] as const;

export type PrivacyCompany = Pick<PortalListing, 'company_name' | 'cvr_number' | 'postal_address' | 'contact_email'>;

/**
 * The privacy text we host for a company without its own. Visitors read it on the
 * privacy page, the owner reads the same words before approving them.
 * Only state what the code does: no retention promises, no "EU only".
 */
export function PortalPrivacyText({ company }: { company: PrivacyCompany }) {
  const { t } = useI18n();
  const values: Record<string, string> = {
    company: company.company_name, cvr: company.cvr_number, address: company.postal_address, email: company.contact_email,
  };
  return (
    <>
      {SECTIONS.map((key) => (
        <p key={key} className="break-words text-sm">
          {t(`portal.privacyPage.${key}`).replace(/\{(company|cvr|address|email)\}/g, (_, name: string) => values[name] || '…')}
        </p>
      ))}
    </>
  );
}
