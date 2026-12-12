import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { StockPortrait } from './StockPortrait.jsx';
import { stockMeasure } from './stock-measure.js';
import { usePageWheel } from './usePageWheel.js';
import './inventory-dashboard.css';

const stamp = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const shelfSize = 6;
function movementSeries(item, activity) {
  return activity
    .slice()
    .reverse()
    .flatMap((entry) => {
      const changes = entry.changes.filter((change) => change.itemId === item._id);
      if (!changes.length) return [];
      const first = changes[0],
        last = changes.at(-1);
      return [
        {
          id: entry._id,
          time: entry.created,
          mode: entry.mode,
          before: first.before,
          after: last.after,
        },
      ];
    });
}

function BalanceChart({ item, activity }) {
  const points = movementSeries(item, activity);
  const [pinned, setPinned] = useState(null);
  const selected = points.find((p) => p.id === pinned) ?? points.at(-1);
  const index = points.indexOf(selected);
  const unit = item.unit;
  const peak =
    Math.max(
      item.quantity,
      item.threshold ?? 0,
      ...points.map((p) => Math.max(p.before, p.after)),
    ) || 1;
  const left = 7,
    right = 313,
    top = 8,
    bottom = 84;
  const y = (value) => bottom - (value / peak) * (bottom - top);
  const x = (i) => left + ((right - left) * i) / Math.max(points.length, 1);
  const path = points.length
    ? 'M' +
      left +
      ' ' +
      y(points[0].before) +
      points.map((p, i) => ' H' + x(i + 1) + ' V' + y(p.after)).join('')
    : '';
  const delta = selected ? selected.after - selected.before : 0;
  const verb = selected
    ? { receive: 'Received', use: 'Used', count: 'Counted' }[selected.mode]
    : '';
  const movement = selected
    ? verb + ' ' + stockMeasure(selected.mode === 'count' ? selected.after : Math.abs(delta), unit)
    : '';
  return (
    <aside className="stock-trend" aria-label={'Balance history for ' + item.name}>
      <div className="stock-trend-title">
        <h3>{item.name}</h3>
        <span>On hand</span>
      </div>
      <div className="stock-now">{stockMeasure(item.quantity, unit)}</div>
      {points.length ? (
        <>
          <div className="stock-plot">
            <span className="stock-plot-title">Balance after each recorded change</span>
            <svg
              viewBox="0 0 320 94"
              preserveAspectRatio="none"
              role="img"
              aria-label={
                item.name + ' balance over ' + points.length + ' recorded changes in ' + unit
              }
            >
              {[top, (top + bottom) / 2, bottom].map((v) => (
                <line key={v} x1={left} x2={right} y1={v} y2={v} className="stock-grid-line" />
              ))}
              <path d={path + ' V' + bottom + ' H' + left + ' Z'} className="stock-plot-area" />
              {item.threshold != null && (
                <line
                  x1={left}
                  x2={right}
                  y1={y(item.threshold)}
                  y2={y(item.threshold)}
                  className="stock-alert-line"
                />
              )}
              <path d={path} className="stock-plot-line" />
              <circle cx={x(index + 1)} cy={y(selected.after)} r="4" className="stock-plot-point" />
            </svg>
            <div className="stock-axis">
              <span>From {stockMeasure(points[0].before, unit)}</span>
              <span>Now {stockMeasure(item.quantity, unit)}</span>
            </div>
          </div>
          {points.length > 1 && (
            <input
              className="stock-scrub"
              type="range"
              min="0"
              max={points.length - 1}
              value={index}
              aria-label={'Explore ' + item.name + ' stock changes'}
              aria-valuetext={movement + ', balance ' + stockMeasure(selected.after, unit)}
              onChange={(e) => {
                const i = Number(e.target.value);
                setPinned(i === points.length - 1 ? null : points[i].id);
              }}
            />
          )}
          <div className="stock-reading" aria-live="polite">
            <strong>{movement}</strong>
            <span>
              {stamp.format(new Date(selected.time))} · Balance {stockMeasure(selected.after, unit)}
            </span>
          </div>
        </>
      ) : (
        <p className="stock-reading">
          No changes for this ingredient in the last 30 stock entries.
        </p>
      )}
      {item.threshold != null && (
        <div className="stock-threshold">
          <i aria-hidden="true" />
          Restock at {stockMeasure(item.threshold, unit)}
        </div>
      )}
    </aside>
  );
}

export function InventoryDashboard({ items, activity, onAdjust }) {
  const [unit, setUnit] = useState('all');
  const [position, setPosition] = useState(0);
  const [choice, setChoice] = useState(null);
  const rail = useRef(null);
  const units = [...new Set(items.map(item => item.unit))];
  const group = units.includes(unit) ? items.filter(item => item.unit === unit) : items;
  const pages = [];
  for (let i = 0; i < group.length; i += shelfSize) pages.push(group.slice(i, i + shelfSize));
  const current = Math.min(position, pages.length - 1);
  const active = pages[current]?.find(item => item._id === choice);
  usePageWheel(rail, pages.length);
  function turn(index) {
    const leaf = rail.current?.children[index];
    if (!leaf) return;
    rail.current.scrollTo({
      left: leaf.offsetLeft,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  return (
    <section className="stock-dashboard" aria-label="Stock dashboard">
      <header className="stock-dash-heading">
        {pages.length > 1 ? (
          <nav className="stock-shelf-footer" aria-label="Pantry shelves">
            <button type="button" aria-label="Previous shelf" disabled={!current} onClick={() => turn(current - 1)}><ChevronLeft size={18}/></button>
            <span aria-live="polite">Shelf {current + 1} of {pages.length}</span>
            <button type="button" aria-label="Next shelf" disabled={current >= pages.length - 1} onClick={() => turn(current + 1)}><ChevronRight size={18}/></button>
          </nav>
        ) : <h3>Pantry shelf</h3>}
        <select aria-label="Shelf unit" value={units.includes(unit) ? unit : 'all'} onChange={e => {
          setUnit(e.target.value);
          setChoice(null);
          setPosition(0);
          rail.current.scrollLeft = 0;
        }}>
          <option value="all">All units</option>
          {units.map(u => <option key={u}>{u}</option>)}
        </select>
      </header>
      <div ref={rail} className="stock-rail" role="group" aria-label="Ingredient shelf" tabIndex={0}
        onScroll={e => {
          const node = e.currentTarget;
          if (node.clientWidth) setPosition(Math.round(node.scrollLeft / node.clientWidth));
        }}
        onKeyDown={e => {
          const actions = { Home: 0, End: pages.length - 1, ArrowLeft: current - 1, ArrowRight: current + 1 };
          if (!(e.key in actions)) return;
          e.preventDefault();
          rail.current.focus({ preventScroll: true });
          turn(actions[e.key]);
        }}>
        {pages.map((page, index) => (
          <div className="stock-page" key={index} inert={index !== current ? true : undefined}>
            {page.map(item => {
              const status = item.quantity === 0 ? 'Out of stock'
                : item.threshold != null && item.quantity <= item.threshold ? 'Running low' : 'On hand';
              return (
                <button key={item._id} type="button" className="stock-food inv-item-head"
                  aria-label={item.name + ', ' + stockMeasure(item.quantity, item.unit) + ', ' + status.toLowerCase()}
                  aria-expanded={item === active} onClick={() => setChoice(item === active ? null : item._id)}>
                  {index === current ? <StockPortrait item={item} /> : <span className="stock-portrait" />}
                  <span className="stock-food-info">
                    <strong>{item.name}</strong>
                    <span className="stock-food-value">{stockMeasure(item.quantity, item.unit)}</span>
                    <small className="stock-state" data-alert={status !== 'On hand'}>{status}</small>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {active && <div className="stock-detail">
        <BalanceChart key={active._id} item={active} activity={activity}/>
        <div className="stock-detail-actions">
          <button type="button" className="inv-secondary" onClick={() => onAdjust(active)}>Adjust {active.name}</button>
          <button type="button" aria-label="Close ingredient details" onClick={() => {
            rail.current.querySelector('[aria-expanded="true"]')?.focus();
            setChoice(null);
          }}><X size={18}/></button>
        </div>
      </div>}
    </section>
  );
}
