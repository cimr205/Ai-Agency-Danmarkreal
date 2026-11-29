import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Building2, Check, Loader2, Search } from 'lucide-react';
import { AppError } from '@/lib/functions';
import { fetchCompanyByCvr, type ClientField, type LookupCompany } from '@/lib/companyLookup';
import { useCompanySearch } from '@/hooks/useCompanyLookup';
import { t3 } from '@/lib/inlineI18n';
import { cn } from '@/lib/utils';

interface CvrLookupFieldProps {
  /**
   * Called when a company is found by CVR number or picked from the list.
   * May return the fields where the user's own text was kept; the user can
   * then choose the registered values, which calls this with overwrite = true.
   * Only fills in a form. It must never save anything.
   */
  onResult: (company: LookupCompany, overwrite?: boolean) => ClientField[] | void;
  className?: string;
}

interface Selection {
  company: LookupCompany;
  kept: ClientField[];
  /** Contact details could not be fetched; only the search hit was used. */
  incomplete: boolean;
}

function statusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'ACTIVE': return t3('Aktiv', 'Active', 'Aktiv');
    case 'DISSOLVED': return t3('Ophørt', 'Dissolved', 'Aufgelöst');
    case 'BANKRUPTCY': return t3('Konkurs', 'Bankrupt', 'Insolvent');
    case 'RECONSTRUCTION': return t3('Under rekonstruktion', 'In reconstruction', 'In Restrukturierung');
    default: return t3('Ukendt status', 'Unknown status', 'Status unbekannt');
  }
}

function fieldLabel(field: ClientField): string {
  switch (field) {
    case 'name': return t3('navn', 'name', 'Name');
    case 'email': return t3('email', 'email', 'E-Mail');
    case 'phone': return t3('telefon', 'phone', 'Telefon');
    case 'address': return t3('adresse', 'address', 'Adresse');
    case 'vat_number': return 'CVR/VAT';
  }
}

function keptFields(result: ClientField[] | void): ClientField[] {
  return Array.isArray(result) ? result : [];
}

function errorText(error: unknown): string {
  if (error instanceof AppError && error.status === 429) {
    return t3('For mange opslag. Vent et minut, eller udfyld felterne manuelt.', 'Too many lookups. Wait a minute, or fill in the fields manually.', 'Zu viele Abfragen. Warte eine Minute oder fülle die Felder manuell aus.');
  }
  return t3('Opslaget er ikke tilgængeligt lige nu. Udfyld felterne manuelt.', 'Lookup is unavailable right now. Fill in the fields manually.', 'Die Suche ist gerade nicht verfügbar. Fülle die Felder manuell aus.');
}

export function CvrLookupField({ onResult, className }: CvrLookupFieldProps) {
  const id = useId();
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [isPicking, setIsPicking] = useState(false);

  // Read through a ref so a late answer fills the form as it is now.
  const onResultRef = useRef(onResult);
  useEffect(() => { onResultRef.current = onResult; });
  // Bumped whenever the text changes, so an older pick is ignored.
  const pickId = useRef(0);
  useEffect(() => () => { pickId.current += 1; }, []);

  const busyOrDone = isPicking || selection !== null;
  const { query, data, error, isSearching } = useCompanySearch(input, !busyOrDone);
  const isNameSearch = query.kind === 'name';
  const options = isNameSearch ? data?.results ?? [] : [];
  const showList = open && !busyOrDone && options.length > 0;
  const notFound = !busyOrDone && data !== undefined && !isSearching && (
    query.kind === 'cvr'
      ? !data.results.some((company) => company.cvr === query.term)
      : options.length === 0
  );

  // An exact CVR match is filled in right away. Name matches never are.
  useEffect(() => {
    if (query.kind !== 'cvr' || !('term' in query) || !data || selection) return;
    const company = data.results.find((candidate) => candidate.cvr === query.term);
    if (company) setSelection({ company, kept: keptFields(onResultRef.current(company)), incomplete: false });
  }, [data, query, selection]);

  // Radix closes the dialog from a capture listener on document, so Escape
  // has to be caught on window to close only the list.
  useEffect(() => {
    if (!showList) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onEscape, { capture: true });
    return () => window.removeEventListener('keydown', onEscape, { capture: true });
  }, [showList]);

  useEffect(() => {
    if (showList && activeIndex >= 0) {
      document.getElementById(`${id}-option-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [activeIndex, id, showList]);

  const handleInput = (value: string) => {
    pickId.current += 1;
    setInput(value);
    setOpen(true);
    setActiveIndex(-1);
    setSelection(null);
    setIsPicking(false);
  };

  const pick = async (hit: LookupCompany) => {
    const current = ++pickId.current;
    setInput(hit.name);
    setOpen(false);
    setActiveIndex(-1);
    setIsPicking(true);

    // Search hits have no contact details, so fetch the full record.
    let details: LookupCompany | null = null;
    try {
      details = await fetchCompanyByCvr(hit.cvr);
    } catch {
      // The hit itself is still good enough for name, CVR and address.
    }
    if (current !== pickId.current) return;

    const company = details ?? hit;
    setIsPicking(false);
    setSelection({ company, kept: keptFields(onResultRef.current(company)), incomplete: !details });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      // Never submit a surrounding form from the lookup field.
      event.preventDefault();
      if (showList && options[activeIndex]) void pick(options[activeIndex]);
      return;
    }
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || options.length === 0 || busyOrDone) return;
    event.preventDefault();
    if (!showList) {
      setOpen(true);
      setActiveIndex(event.key === 'ArrowDown' ? 0 : options.length - 1);
    } else if (event.key === 'ArrowDown') {
      setActiveIndex((index) => (index + 1) % options.length);
    } else {
      setActiveIndex((index) => (index <= 0 ? options.length - 1 : index - 1));
    }
  };

  const applyRegisteredValues = () => {
    if (!selection) return;
    setSelection({ ...selection, kept: keptFields(onResultRef.current(selection.company, true)) });
  };

  const isLoading = isSearching || isPicking;

  return (
    <div className={className}>
      <Label htmlFor={`${id}-input`} className="flex items-center gap-1.5 mb-1.5">
        <Building2 className="h-3.5 w-3.5" /> {t3('Virksomhedsopslag', 'Company lookup', 'Firmensuche')}
      </Label>
      <div className="relative">
        <Input
          id={`${id}-input`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-activedescendant={showList && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
          aria-describedby={`${id}-status`}
          autoComplete="off"
          className="pr-10"
          placeholder={t3('Indtast CVR-nummer eller virksomhedsnavn...', 'Enter CVR number or company name...', 'CVR-Nummer oder Firmenname eingeben...')}
          value={input}
          onChange={(event) => handleInput(event.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKeyDown}
          maxLength={200}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-muted-foreground" aria-hidden="true">
          {isLoading
            ? <Loader2 className="h-4 w-4 animate-spin" />
            : selection
              ? <Check className="h-4 w-4 text-emerald-600" />
              : <Search className="h-4 w-4" />}
        </span>

        {showList && (
          <div
            // Keep focus in the input, so blur doesn't close the list before the click.
            onMouseDown={(event) => event.preventDefault()}
            className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
          >
            <ul
              id={`${id}-list`}
              role="listbox"
              aria-label={t3('Virksomheder', 'Companies', 'Unternehmen')}
              className="max-h-64 overflow-y-auto p-1"
            >
              {options.map((company, index) => (
                <li
                  key={company.cvr}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => void pick(company)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2',
                    index === activeIndex && 'bg-accent text-accent-foreground',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{company.name}</span>
                    <span className="block truncate text-xs opacity-70">
                      {[`CVR: ${company.cvr}`, company.city].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className={cn('shrink-0 text-xs', company.status === 'ACTIVE' ? 'text-emerald-600' : 'opacity-70')}>
                    {statusLabel(company.status)}
                  </span>
                </li>
              ))}
            </ul>
            {data?.partial && (
              <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                {t3('Listen dækker ikke alle virksomheder. Søg på CVR-nummer, hvis din mangler.', 'This list does not cover every company. Search by CVR number if yours is missing.', 'Diese Liste enthält nicht alle Unternehmen. Suche nach der CVR-Nummer, falls deines fehlt.')}
              </p>
            )}
          </div>
        )}
      </div>

      <div id={`${id}-status`} role="status" className="mt-1 text-xs text-muted-foreground">
        {selection ? (
          <>
            <span className="text-emerald-600">{t3('Virksomhedsoplysninger fundet', 'Company details found', 'Firmendaten gefunden')}</span>
            {selection.company.status && !['ACTIVE', 'UNKNOWN'].includes(selection.company.status) && (
              <span className="text-amber-600"> · {statusLabel(selection.company.status)}</span>
            )}
            {selection.incomplete && (
              <span> · {t3('kontaktoplysninger kunne ikke hentes', 'contact details could not be loaded', 'Kontaktdaten konnten nicht geladen werden')}</span>
            )}
            {selection.kept.length > 0 && (
              <span>
                {' · '}
                {t3('Din tekst er beholdt i', 'Your text was kept in', 'Dein Text wurde beibehalten in')}: {selection.kept.map(fieldLabel).join(', ')}.{' '}
                <button type="button" onClick={applyRegisteredValues} className="underline underline-offset-2 hover:text-foreground">
                  {t3('Brug registrerede oplysninger', 'Use registered details', 'Registrierte Daten verwenden')}
                </button>
              </span>
            )}
          </>
        ) : isLoading ? (
          t3('Søger...', 'Searching...', 'Suche...')
        ) : error ? (
          errorText(error)
        ) : query.kind === 'invalidCvr' ? (
          t3('Et CVR-nummer skal have 8 cifre.', 'A CVR number must have 8 digits.', 'Eine CVR-Nummer muss 8 Ziffern haben.')
        ) : notFound ? (
          t3('Ingen virksomhed fundet. Du kan udfylde felterne manuelt.', 'No company found. You can fill in the fields manually.', 'Kein Unternehmen gefunden. Du kannst die Felder manuell ausfüllen.')
        ) : (
          t3('Oplysningerne hentes automatisk, mens du skriver', 'Details are found automatically as you type', 'Die Daten werden beim Tippen automatisch gesucht')
        )}
      </div>
    </div>
  );
}
