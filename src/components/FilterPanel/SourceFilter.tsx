import React, { useEffect, useRef, useState } from 'react';
import type { SetFilterValue } from '../../models/types';

interface SourceFilterProps {
  columnId: string;
  label: string;
  values: string[];
  value: SetFilterValue;
  onChange: (value: SetFilterValue) => void;
  autoFocus?: boolean;
  placeholder?: string;
}

type ItemState = 'off' | 'include' | 'exclude';

/**
 * Searchable tri-state list. Clicking a value cycles:
 *   off → include ("only this") → exclude ("everything but this") → off
 */
export const SourceFilter: React.FC<SourceFilterProps> = ({
  columnId,
  label,
  values,
  value,
  onChange,
  autoFocus = false,
  placeholder = 'Search…',
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) searchRef.current?.focus();
  }, [autoFocus]);

  const visible = searchTerm
    ? values.filter(v => v.toLowerCase().includes(searchTerm.toLowerCase()))
    : values;

  const stateOf = (v: string): ItemState =>
    value.include.includes(v) ? 'include' : value.exclude.includes(v) ? 'exclude' : 'off';

  const handleCycle = (v: string) => {
    const include = value.include.filter(x => x !== v);
    const exclude = value.exclude.filter(x => x !== v);
    const current = stateOf(v);
    if (current === 'off') include.push(v);
    else if (current === 'include') exclude.push(v);
    onChange({ include, exclude });
  };

  const handleClear = () => onChange({ include: [], exclude: [] });

  const activeCount = value.include.length + value.exclude.length;

  return (
    <div className="filter-control source-filter">
      {label && <label htmlFor={`${columnId}-search`}>{label}</label>}
      <input
        ref={searchRef}
        id={`${columnId}-search`}
        type="text"
        className="source-filter-search"
        placeholder={placeholder}
        value={searchTerm}
        onChange={e => setSearchTerm(e.target.value)}
      />
      <div className="source-filter-hint">Click: only · again: all but · again: clear</div>
      <div className="source-filter-list">
        {visible.length === 0 ? (
          <span className="source-filter-empty">No values match</span>
        ) : (
          visible.map(v => {
            const state = stateOf(v);
            return (
              <div
                key={v}
                role="checkbox"
                aria-checked={state === 'include' ? 'true' : state === 'exclude' ? 'mixed' : 'false'}
                tabIndex={0}
                className={`source-filter-option source-filter-${state}`}
                title={state === 'include' ? 'Only this value' : state === 'exclude' ? 'Everything except this value' : 'Not filtered'}
                onClick={() => handleCycle(v)}
                onKeyDown={e => {
                  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); handleCycle(v); }
                }}
              >
                <span className="source-filter-mark" aria-hidden="true">
                  {state === 'include' ? '✓' : state === 'exclude' ? '✕' : ''}
                </span>
                <span className="source-filter-label">{v}</span>
              </div>
            );
          })
        )}
      </div>
      {activeCount > 0 && (
        <button className="source-filter-clear" onClick={handleClear} type="button">
          Clear ({activeCount})
        </button>
      )}
    </div>
  );
};
