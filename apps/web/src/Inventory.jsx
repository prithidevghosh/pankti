import { RestockInventory } from './NightlyRestock.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ClipboardList,
  FilePlus2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { request } from './api.js';
import { InventoryEntry } from './InventoryEntry.jsx';
import './inventory.css';
import { stockMeasure } from './stock-measure.js';
import { DailyUsage } from './DailyUsage.jsx';
import { InventoryDashboard } from './InventoryDashboard.jsx';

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
const motionLabel = (entry) =>
  entry.simulatedOpening ? 'Opening stock' :
  entry.source === 'recipe-correction' ? 'Correction · Order #' + entry.orderNumber : entry.source === 'order' ? 'Order #' + entry.orderNumber : entry.source === 'bill'
    ? entry.vendor || 'Vendor bill'
    : { receive: 'Received', use: 'Used in kitchen', count: 'Shelf count' }[entry.mode];
const changeAmount = (c) => (c.delta > 0 ? '+' : '') + stockMeasure(c.delta,c.unit);

export function Inventory({ revision, onSessionExpired }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [editor, setEditor] = useState(null),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [view, setView] = useState('ingredients');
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
  const lowCount = items.filter((i) => stateOf(i) === 'low').length;
  const emptyCount = items.filter((i) => stateOf(i) === 'empty').length;
  const restockCount = lowCount + emptyCount;
  const filters = [
    ['all', 'All ingredients', items.length],
    ['low', 'Running low', lowCount],
    ['empty', 'Out of stock', emptyCount],
  ];
  return (
    <div className="inventory">
      <section className="inv-hero">
        <div className="inv-intro">
          <h2>Kitchen stock</h2>
          <p aria-live={data ? undefined : 'polite'}>
            {!data
              ? 'Opening the stock register…'
              : !items.length
                ? 'Count what’s on your shelves or add a delivery bill.'
                : `${items.length} ingredient${items.length === 1 ? '' : 's'} on the shelves. ${restockCount ? restockCount + ' to restock.' : 'No low-stock alerts.'}`}
          </p>
        </div>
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
        <div className="inv-plate">
          <img src="/pantry-measure.webp" alt="" width="1024" height="683" />
        </div>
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
      {data && (
        <div className="inv-register">
          <div className="inv-register-head">
            <div className="inv-views" role="group" aria-label="Stock register view">
              <button
                type="button"
                aria-pressed={view === 'ingredients'}
                onClick={() => setView('ingredients')}
              >
                Ingredients
              </button>
              <button
                type="button"
                aria-pressed={view === 'diary'}
                onClick={() => setView('diary')}
              >
                Stock diary
              </button>
              <button type="button" aria-pressed={view === 'usage'} onClick={() => setView('usage')}>Daily usage</button>
              <button type="button" aria-pressed={view === 'restock'} onClick={() => setView('restock')}>Nightly restock</button>
            </div>
            {view === 'ingredients' && items.length > 0 && (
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
            )}
          </div>
          {view === 'ingredients' ? (
            <section className="inv-shelf" aria-label="Ingredient balances">
              {items.length > 0 && (
                <div className="inv-filters" role="group" aria-label="Stock level">
                  {filters.map(([id, label, total]) => (
                    <button key={id} onClick={() => setFilter(id)} aria-pressed={filter === id}>
                      {label}
                      <b>{total}</b>
                    </button>
                  ))}
                </div>
              )}
              {selected.length > 0 && (
                <InventoryDashboard key={filter + '/' + search} items={selected} activity={activity}
                  onAdjust={item => setEditor({ kind: 'entry', item })} />
              )}
              {!selected.length && (
                <div className="inv-empty">
                  <h3>
                    {items.length ? 'No matching ingredients' : 'No ingredients recorded yet'}
                  </h3>
                  <p>
                    {items.length
                      ? 'Try another stock level or ingredient name.'
                      : 'Start with one ingredient and the amount you have.'}
                  </p>
                  {items.length > 0 && (
                    <button
                      className="inv-text-btn"
                      onClick={() => {
                        setSearch('');
                        setFilter('all');
                      }}
                    >
                      Show all ingredients
                    </button>
                  )}
                </div>
              )}
            </section>
          ) : view === 'restock' ? (
            <RestockInventory items={items} refresh={refresh}/>
          ) : view === 'usage' ? (
            <DailyUsage version={data.version} onSessionExpired={onSessionExpired} />
          ) : (
            <section className="inv-activity" aria-label="Stock diary">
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
                            {a.simulatedOpening ? 'Estimated from menu recipes and recent sales' : a.source === 'bill'
                              ? 'Bill ' + (a.billNumber || '')
                              : a.source === 'voice'
                                ? 'Voice entry'
                                : a.source === 'recipe-correction' ? 'Reviewed batch difference' : a.source === 'order' ? 'Recipe usage' : 'Manual entry'}
                          </small>
                          {a.recipes?.some(r=>r.basis==='draft') && <small>Includes Pankti draft quantities</small>}
                          {a.mode==='count' && !a.simulatedOpening && a.changes.map((c,k)=><p key={k}>{c.opening?'Opening count':'Shelf check'} · {c.name} · {c.opening?'Counted '+stockMeasure(c.after,c.unit):'Expected '+stockMeasure(c.before,c.unit)+' · counted '+stockMeasure(c.after,c.unit)+' · difference '+changeAmount(c)}</p>)}
                          {a.reviewVersion && <small>Reviewed · see correction in the stock diary</small>}
                          {a.changes.slice(0, 2).map((c, index) => (
                            <span key={index}>
                              {c.name} <b>{changeAmount(c)}</b>
                            </span>
                          ))}
                          {a.issues?.length > 0 && <details><summary>Needs attention ({a.issues.length})</summary>{a.issues.map((issue, index) => <span key={index}>{issue}</span>)}</details>}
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
            </section>
          )}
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
