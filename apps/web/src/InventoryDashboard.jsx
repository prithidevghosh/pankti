import React, { useState } from 'react';
import { Activity, ChevronLeft, ChevronRight } from 'lucide-react';
import { StockPortrait } from './StockPortrait.jsx';
import { stockMeasure } from './stock-measure.js';
import './inventory-dashboard.css';

const stamp = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const shelfSize = 5;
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

export function InventoryDashboard({ items, activity, stale }) {
  const stock = items;
  const [unitChoice, setUnit] = useState(''),
    [choice, setChoice] = useState(null);
  const units = [...new Set(stock.map((i) => i.unit))];
  const unit = units.includes(unitChoice) ? unitChoice : 'all';
  const group = unit === 'all' ? stock : stock.filter((i) => i.unit === unit);
  const active =
    group.find((i) => i._id === choice) ??
    group.find((i) => i.quantity > 0 && i.threshold != null && i.quantity <= i.threshold) ??
    group[0];
  const start = Math.floor(group.indexOf(active) / shelfSize) * shelfSize;
  const visible = group.slice(start, start + shelfSize);
  return (
    <section
      className={'stock-dashboard' + (!active ? ' stock-dashboard-empty' : '')}
      aria-label="Stock dashboard"
    >
      <div className="stock-shelf-panel">
        <header className="stock-dash-heading">
          <div>
            <div className="stock-source">
              <Activity size={14} />
              {stale ? 'Last available stock' : stock.some(i => i.simulatedOpening) ? 'Includes simulated opening stock' : 'Live inventory'}
            </div>
            <h2>Stock on the shelf</h2>
          </div>
          <label className="stock-unit">
            Unit
            <select
              aria-label="Shelf unit"
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
                setChoice(null);
              }}
            >
              <option value="all">All units</option>
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </header>
        <p className="stock-hint">
          {items.length
            ? 'Select a food to see what arrived, what was used, and what remains.'
            : 'Your first count will appear here with its quantity and stock history.'}
        </p>
        <div className="stock-shelf-foods" role="group" aria-label="Ingredient shelf">
          {visible.map((i) => {
            const status =
              i.quantity === 0
                ? 'empty'
                : i.threshold != null && i.quantity <= i.threshold
                  ? 'low'
                  : 'ready';
            return (
              <button
                type="button"
                key={i._id}
                aria-pressed={i === active}
                aria-label={
                  i.name +
                  ', ' +
                  stockMeasure(i.quantity, i.unit) +
                  ', ' +
                  (i.simulatedOpening ? 'simulated opening stock' : { empty: 'out of stock', low: 'running low', ready: 'on hand' }[status])
                }
                className={'stock-food ' + status}
                onClick={() => setChoice(i._id)}
              >
                <StockPortrait item={i} />
                <span className="stock-food-value">{stockMeasure(i.quantity, i.unit)}</span>
                <strong>{i.name}</strong>
                <small className="stock-state">
                  {i.simulatedOpening ? 'Simulated' : { empty: 'Empty', low: 'Low', ready: 'On hand' }[status]}
                </small>
              </button>
            );
          })}
        </div>
        <div className="stock-shelf-footer">
          {group.length > shelfSize && (
            <div>
              <button
                type="button"
                aria-label="Previous shelf"
                disabled={!start}
                onClick={() => setChoice(group[start - shelfSize]._id)}
              >
                <ChevronLeft size={15} />
              </button>
              {1 + start / shelfSize} / {Math.ceil(group.length / shelfSize)}
              <button
                type="button"
                aria-label="Next shelf"
                disabled={start + shelfSize >= group.length}
                onClick={() => setChoice(group[start + shelfSize]._id)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </div>
      </div>
      {active && <BalanceChart key={active._id} item={active} activity={activity} />}
    </section>
  );
}
