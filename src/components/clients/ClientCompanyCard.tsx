import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { CompanyPeopleSection } from '@/components/shared/CompanyPeopleSection';
import { Button } from '@/components/ui/button';
import { useCompanyDetails } from '@/hooks/useCompanyLookup';
import { companyStatusLabel, lookupErrorText } from '@/lib/companyLookup';
import { t3 } from '@/lib/inlineI18n';

/**
 * Register details for a client. Nothing is looked up until the user asks, so
 * opening a client page uses no quota, and nothing is saved on the client.
 */
export function ClientCompanyCard({ cvr }: { cvr: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { data: company, error, isFetching } = useCompanyDetails(cvr, open);

  return (
    <div className="mt-8 space-y-3 rounded-lg border border-border p-4">
      <div>
        <h3 className="text-sm font-medium text-foreground">{t3('Virksomhed', 'Company', 'Unternehmen')}</h3>
        <p className="text-xs text-muted-foreground">CVR: {cvr}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-auto w-full whitespace-normal"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {open
          ? t3('Skjul ejere og ledelse', 'Hide owners and management', 'Eigentümer und Leitung ausblenden')
          : t3('Vis ejere og ledelse', 'Show owners and management', 'Eigentümer und Leitung anzeigen')}
      </Button>
      <div id={id} hidden={!open}>
        {open && (
          <>
            <div role="status" className="text-xs text-muted-foreground">
              {isFetching ? (
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {t3('Søger...', 'Searching...', 'Suche...')}
                </span>
              ) : error ? (
                lookupErrorText(error, false)
              ) : company === null ? (
                t3('Virksomheden blev ikke fundet.', 'The company was not found.', 'Das Unternehmen wurde nicht gefunden.')
              ) : company ? (
                <>
                  <p>{[companyStatusLabel(company.status), company.companyform].filter(Boolean).join(' · ')}</p>
                  {company.industry && <p>{company.industry}</p>}
                  {!company.people && (
                    <p className="mt-2">
                      {t3('Kilden viser ingen ejere eller ledelse. Det betyder ikke, at der ikke er nogen.', 'The source lists no owners or management. That does not mean there are none.', 'Die Quelle nennt keine Eigentümer oder Leitung. Das heißt nicht, dass es keine gibt.')}
                    </p>
                  )}
                </>
              ) : null}
            </div>
            {!isFetching && !error && company?.people && <CompanyPeopleSection people={company.people} />}
          </>
        )}
      </div>
    </div>
  );
}
