import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatINR } from '../../utils/format.js';

/**
 * Searchable item combobox. Typing edits the line's name (custom item);
 * picking a suggestion fills the line from the catalog item.
 * `suggestions` toggles extra info (stock / buy price / item code / description).
 */
export function ItemPicker({ value, lineType = 'PRODUCT', catalog = [], suggestions = {}, onType, onSelect, placeholder }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);

  const wantedType = lineType === 'SERVICE' ? 'SERVICE' : 'GOODS';
  const matches = useMemo(() => {
    const q = String(value || '').trim().toLowerCase();
    return catalog
      .filter((it) => it.item_type === wantedType)
      .filter((it) => !q || [it.name, it.sku, it.hsn_sac, it.category].some((f) => String(f || '').toLowerCase().includes(q)))
      .slice(0, 12);
  }, [catalog, value, wantedType]);

  useEffect(() => {
    const onDoc = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const choose = (it) => {
    onSelect(it);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder || (lineType === 'SERVICE' ? 'Search or type a service…' : 'Search or type a product…')}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open || !matches.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(matches[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="w-full h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm"
      />
      {open && matches.length > 0 && (
        <ul role="listbox" className="absolute z-30 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-light-surface-container-lowest border border-light-outline-variant rounded-md shadow-floating">
          {matches.map((it, i) => {
            const low = it.item_type === 'GOODS' && Number(it.stock_qty) <= Number(it.low_stock_alert);
            return (
              <li
                key={it.id}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(it);
                }}
                onMouseEnter={() => setActive(i)}
                className={`px-3 py-2 cursor-pointer text-body-sm ${i === active ? 'bg-light-primary-container/60' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium truncate">
                    {it.name}
                    {suggestions.itemCode && it.sku ? <span className="ml-1.5 font-mono text-light-outline">{it.sku}</span> : null}
                  </span>
                  <span className="tabular-nums shrink-0">{formatINR(it.sale_price)}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 text-label-sm text-light-on-surface-variant">
                  {suggestions.stock && it.item_type === 'GOODS' && (
                    <span className={low ? 'text-light-error' : ''}>Stock: {Number(it.stock_qty)} {it.unit}</span>
                  )}
                  {suggestions.buyPrice && <span>Buy: {formatINR(it.purchase_price)}</span>}
                  {it.hsn_sac && <span>{it.item_type === 'SERVICE' ? 'SAC' : 'HSN'} {it.hsn_sac}</span>}
                  <span>GST {Number(it.gst_rate)}%</span>
                </div>
                {suggestions.description && it.description && <div className="text-label-sm text-light-outline truncate">{it.description}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
