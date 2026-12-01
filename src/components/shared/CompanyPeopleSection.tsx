import type { CompanyPeople, CompanyPerson } from '@/lib/companyLookup';
import { t3 } from '@/lib/inlineI18n';

function PersonRow({ person, detail }: { person: CompanyPerson; detail?: string | null }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 break-words text-foreground">{person.name}</span>
      <span className="max-w-[50%] shrink-0 text-right">{[person.role, detail].filter(Boolean).join(' · ')}</span>
    </li>
  );
}

/**
 * Owners and management from the company register. Display only: these people
 * are not contacts, and nothing here is copied to a form or saved.
 */
export function CompanyPeopleSection({ people }: { people: CompanyPeople }) {
  const title = t3('Ejere og ledelse', 'Owners and management', 'Eigentümer und Leitung');
  const { owners, management, signature_rule: signatureRule } = people;

  return (
    <section
      aria-label={title}
      // Focusable, so the list can be scrolled with the keyboard.
      tabIndex={0}
      className="mt-2 max-h-36 space-y-2 overflow-y-auto rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p className="font-medium text-foreground">{title}</p>
      {owners.length > 0 && (
        <div>
          <p>{t3('Ejere', 'Owners', 'Eigentümer')}</p>
          <ul>
            {owners.map((owner, index) => (
              <PersonRow
                key={index}
                person={owner}
                detail={owner.share && owner.share_is_minimum
                  ? `${t3('mindst', 'at least', 'mindestens')} ${owner.share}`
                  : owner.share}
              />
            ))}
          </ul>
        </div>
      )}
      {management.length > 0 && (
        <div>
          <p>{t3('Ledelse', 'Management', 'Leitung')}</p>
          <ul>
            {management.map((member, index) => <PersonRow key={index} person={member} />)}
          </ul>
        </div>
      )}
      {signatureRule && (
        <div>
          <p>{t3('Tegningsregel', 'Signature rule', 'Vertretungsregelung')}</p>
          <p className="break-words text-foreground">{signatureRule}</p>
        </div>
      )}
      <p>{t3('Vises kun her og gemmes ikke på klienten.', 'Only shown here, not saved on the client.', 'Wird nur hier angezeigt und nicht beim Kunden gespeichert.')}</p>
    </section>
  );
}
