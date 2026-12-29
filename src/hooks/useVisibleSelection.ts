import { useEffect, useMemo, useState } from 'react';

/**
 * Row selection limited to the rows on screen, so a bulk action never reaches
 * rows that a filter, search or page change has hidden.
 */
export function useVisibleSelection(visibleIds: string[]) {
  const [picked, setSelected] = useState<Set<string>>(new Set());
  const key = visibleIds.join(',');
  const selected = useMemo(
    () => new Set(visibleIds.filter((id) => picked.has(id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picked, key],
  );
  useEffect(() => {
    if (selected.size !== picked.size) setSelected(selected);
  }, [selected, picked]);
  return [selected, setSelected] as const;
}
