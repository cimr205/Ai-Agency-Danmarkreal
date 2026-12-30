import { Button } from '@/components/ui/button';
import { tx } from '@/lib/inlineI18n';
import { LayoutGrid, List, CalendarDays } from 'lucide-react';

export type DealView = 'board' | 'list' | 'calendar';

export function DealViewSwitcher({ view, onChange }: { view: DealView; onChange: (view: DealView) => void }) {
  return (
    <div className="flex gap-1 border rounded-md">
      <Button aria-label={tx('Tavle', 'Board')} aria-pressed={view === 'board'} variant={view === 'board' ? 'secondary' : 'ghost'} size="sm" onClick={() => onChange('board')}>
        <LayoutGrid className="h-4 w-4" />
      </Button>
      <Button aria-label={tx('Liste', 'List')} aria-pressed={view === 'list'} variant={view === 'list' ? 'secondary' : 'ghost'} size="sm" onClick={() => onChange('list')}>
        <List className="h-4 w-4" />
      </Button>
      <Button aria-label={tx('Kalender', 'Calendar')} aria-pressed={view === 'calendar'} variant={view === 'calendar' ? 'secondary' : 'ghost'} size="sm" onClick={() => onChange('calendar')}>
        <CalendarDays className="h-4 w-4" />
      </Button>
    </div>
  );
}
