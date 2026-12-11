import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronDown,
  CircleDashed,
  ClipboardList,
  Droplets,
  FilePlus2,
  History,
  Package,
  Plus,
  Scale,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';
import { request } from './api.js';
import { InventoryEntry } from './InventoryEntry.jsx';
import './inventory.css';

const amount = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
const date = (value) =>
  new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
const stateOf = (i) =>
  i.quantity === 0 ? 'empty' : i.threshold !== null && i.quantity <= i.threshold ? 'low' : 'ready';
const stateName = { empty: 'Out of stock', low: 'Running low', ready: 'On hand' };
const motionLabel = (entry) =>
  entry.source === 'bill'
    ? entry.vendor || 'Vendor bill'
    : { receive: 'Received', use: 'Used in kitchen', count: 'Shelf count' }[entry.mode];
const changeAmount = (c) => (c.delta > 0 ? '+' : '') + amount.format(c.delta) + ' ' + c.unit;

export function Inventory({ revision, onSessionExpired }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [editor, setEditor] = useState(null),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [expanded, setExpanded] = useState(null);
  const sequence = useRef(0),
    controller = useRef(null);
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    controller.current?.abort();
    controller.current = new AbortController();
    try {
      const snap = await request('/inventory', { signal: controller.current.signal });
      if (seq === sequence.current) {
        setData(snap);
        setError('');
      }
    } catch (err) {
      if (seq !== sequence.current || err.name === 'AbortError') return;
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    }
  }, [onSessionExpired]);
  useEffect(() => {
    void refresh();
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    const timer = setInterval(visible, 15000);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      ++sequence.current;
      controller.current?.abort();
      clearInterval(timer);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh, revision]);
  const items = data?.items ?? [],
    activity = data?.activity ?? [];
  const selected = items.filter(
    (i) =>
      (filter === 'all' || stateOf(i) === filter) &&
      i.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const filters = [
    ['all', 'All ingredients', Boxes, items.length],
    ['low', 'Running low', TriangleAlert, items.filter((i) => stateOf(i) === 'low').length],
    ['empty', 'Out of stock', CircleDashed, items.filter((i) => !i.quantity).length],
  ];
  return (
    <div className="inventory">
      <section className="inv-hero">
        <div>
          <h2>The kitchen pantry</h2>
          <p>
            {items.length
              ? items.length +
                ' ingredient' +
                (items.length === 1 ? '' : 's') +
                ' tracked · ' +
                items.filter((i) => stateOf(i) !== 'ready').length +
                ' to restock'
              : 'Speak or type a stock count, or scan the bills from your last delivery.'}
          </p>
          <div className="inv-actions">
            <button
              className="inv-primary"
              disabled={!data}
              onClick={() => setEditor({ kind: 'entry' })}
            >
              <Plus size={18} /> Update stock
            </button>
            <button
              className="inv-secondary"
              disabled={!data}
              onClick={() => setEditor({ kind: 'bills' })}
            >
              <FilePlus2 size={18} /> Vendor bills{' '}
              {data?.pending.length > 0 && <b>{data.pending.length}</b>}
            </button>
          </div>
        </div>
        <img
          src="/inventory-pantry.webp"
          alt="A woodcut of rice, vegetables, spices and oil on a kitchen shelf"
          width="1000"
          height="668"
        />
      </section>
      {error && (
        <p className="inv-error" role="alert">
          {error} <button onClick={refresh}>Try again</button>
        </p>
      )}
      {message && (
        <p className="inv-feedback" role="status">
          <Check size={16} />
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage('')}>
            <X size={15} />
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Opening the pantry…</p>}
      {data && (
        <div className="inv-spread">
          <section className="inv-shelf">
            <div className="inv-section-head">
              <h2>On the shelves</h2>
              <label className="inv-search">
                <Search size={16} />
                <input
                  aria-label="Find an ingredient"
                  placeholder="Find an ingredient"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
            </div>
            <div className="inv-filters">
              {filters.map(([id, label, Icon, total]) => (
                <button key={id} onClick={() => setFilter(id)} aria-pressed={filter === id}>
                  <Icon size={15} />
                  {label}
                  <b>{total}</b>
                </button>
              ))}
            </div>
            <div className="inv-stock">
              {selected.map((i) => {
                const open = expanded === i._id,
                  state = stateOf(i),
                  Icon = i.unit === 'kg' ? Scale : i.unit === 'L' ? Droplets : Package;
                const history = activity.flatMap((a) =>
                  a.changes.filter((c) => c.itemId === i._id).map((c) => ({ a, c })),
                );
                return (
                  <article key={i._id} className={'inv-item ' + state}>
                    <button
                      type="button"
                      className="inv-item-head"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : i._id)}
                    >
                      <span className="inv-vessel">
                        <Icon size={23} />
                      </span>
                      <span className="inv-ingredient">
                        <strong>{i.name}</strong>
                        <small>{stateName[state]}</small>
                      </span>
                      <span className="inv-quantity">
                        {amount.format(i.quantity)} <small>{i.unit}</small>
                      </span>
                      <ChevronDown size={16} />
                    </button>
                    {open && (
                      <div className="inv-item-detail">
                        <p>
                          {i.threshold === null
                            ? 'No low-stock alert set'
                            : 'Low-stock alert at ' +
                              amount.format(i.threshold) +
                              ' ' +
                              i.unit}{' '}
                          · Updated {date(i.updated)}
                        </p>
                        <button
                          className="inv-secondary"
                          onClick={() => setEditor({ kind: 'entry', item: i })}
                        >
                          Adjust {i.name}
                        </button>
                        {history.length > 0 && (
                          <ul>
                            {history.slice(0, 4).map(({ a, c }, idx) => (
                              <li key={idx}>
                                {motionLabel(a)}{' '}
                                <span>
                                  {changeAmount(c)} · {date(a.created)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            {!selected.length && (
              <div className="inv-empty">
                <Archive size={32} />
                <h3>{items.length ? 'No matching ingredients' : 'Your first shelf is ready'}</h3>
                <p>
                  {items.length
                    ? 'Try another filter or ingredient name.'
                    : 'Count what you have, or bring in a vendor bill.'}
                </p>
                {!items.length && (
                  <button className="inv-text-btn" onClick={() => setEditor({ kind: 'entry' })}>
                    <Plus size={16} /> Add first ingredient
                  </button>
                )}
              </div>
            )}
          </section>
          <aside className="inv-activity">
            <h2>
              <History size={20} /> Stock diary
            </h2>
            {!activity.length ? (
              <p>Your first stock change will appear here.</p>
            ) : (
              <ol>
                {activity.slice(0, 8).map((a) => {
                  const Icon =
                    a.mode === 'use'
                      ? ArrowUpRight
                      : a.mode === 'count'
                        ? ClipboardList
                        : ArrowDownLeft;
                  return (
                    <li key={a._id}>
                      <Icon size={17} />
                      <div>
                        <strong>{motionLabel(a)}</strong>
                        <small>
                          {date(a.created)} ·{' '}
                          {a.source === 'bill'
                            ? 'Bill ' + (a.billNumber || '')
                            : a.source === 'voice'
                              ? 'Voice entry'
                              : 'Manual entry'}
                        </small>
                        {a.changes.slice(0, 2).map((c, index) => (
                          <span key={index}>
                            {c.name} <b>{changeAmount(c)}</b>
                          </span>
                        ))}
                        {a.changes.length > 2 && (
                          <details>
                            <summary>{a.changes.length - 2} more</summary>
                            {a.changes.slice(2).map((c, index) => (
                              <span key={index}>
                                {c.name} <b>{changeAmount(c)}</b>
                              </span>
                            ))}
                          </details>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        </div>
      )}
      {editor && data && (
        <InventoryEntry
          {...editor}
          data={data}
          onClose={() => setEditor(null)}
          onChanged={refresh}
          onSaved={(note) => {
            setEditor(null);
            setMessage(note);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
