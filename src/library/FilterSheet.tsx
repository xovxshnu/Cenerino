import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PROP_OPTIONS, TYPE_OPTIONS, emptyFilters } from './clips.ts';
import type { FilterGroup, Filters } from './types.ts';
import { Icon } from './Icon.tsx';

interface Props {
  open: boolean;
  filters: Filters;
  collections: readonly string[];
  onApply(filters: Filters): void;
  onClose(): void;
}

// Full-screen filter sheet. Ticks change a draft; Apply hands it back to the Library.
export function FilterSheet({ open, filters, collections, onApply, onClose }: Props) {
  const [draft, setDraft] = useState(filters);
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(filters);
      setMounted(true);
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(timer);
  }, [open]); // copy filters only when opening

  if (!mounted) return null;

  const toggle = (group: FilterGroup, value: string) => setDraft(current => {
    const next = new Set(current[group]);
    if (next.has(value)) next.delete(value); else next.add(value);
    return { ...current, [group]: next };
  });

  const group = (name: FilterGroup, options: readonly { value: string; label: string }[]) => (
    <div className="filter-group" data-group={name}>
      {options.map(option => (
        <label className="filter-option" key={option.value}>
          <input type="checkbox" value={option.value} checked={draft[name].has(option.value)} onChange={() => toggle(name, option.value)} />
          <span>{option.label}</span>
          <i aria-hidden="true" />
        </label>
      ))}
    </div>
  );

  return createPortal(
    <div className={`filter-sheet${shown ? ' open' : ''}`} id="filterSheet" role="dialog" aria-modal="true" aria-label="Filter clips">
      <div className="filter-sheet-inner">
        <button className="btn-icon filter-close" type="button" aria-label="Close filters" onClick={onClose}><Icon name="x" /></button>
        <div className="filter-scroll">
          <h2 className="filter-title">Type of clip</h2>
          {group('type', TYPE_OPTIONS)}
          <h2 className="filter-title">Properties</h2>
          {group('prop', PROP_OPTIONS)}
          <h2 className="filter-title">Collections</h2>
          {group('collection', collections.map(name => ({ value: name, label: name })))}
        </div>
        <div className="filter-actions">
          <button className="btn btn-primary btn-lg btn-block" type="button" onClick={() => onApply(draft)}>Apply</button>
          <button className="filter-clear" type="button" onClick={() => setDraft(emptyFilters())}>Clear all</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
