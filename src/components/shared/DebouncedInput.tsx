import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';

/**
 * A search box that keeps keystrokes to itself and reports after a pause, so
 * typing does not re-render a page of rows for every letter.
 */
export function DebouncedInput({ value, onCommit, delay = 300, ...props }:
  Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & { value: string; onCommit: (value: string) => void; delay?: number }) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  // A saved filter or "clear" changes the value from outside.
  useEffect(() => { setText(value); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <Input {...props} value={text} onChange={(e) => {
    const next = e.target.value;
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onCommit(next), delay);
  }} />;
}
