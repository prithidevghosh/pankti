import React, { useState } from 'react';
import { Activity, ChevronLeft, ChevronRight } from 'lucide-react';
import './inventory-dashboard.css';

const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
const stamp = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const shelfSize = 5;
const sampleItems = [
  ['rice', 'Rice', 'kg', 18, 6],
  ['atta', 'Atta', 'kg', 9, 4],
  ['dal', 'Toor dal', 'kg', 3, 4],
  ['sugar', 'Sugar', 'kg', 6, 2],
  ['salt', 'Salt', 'kg', 0, 1],
  ['oil', 'Oil', 'L', 4, 2],
].map(([_id, name, unit, quantity, threshold]) => ({ _id, name, unit, quantity, threshold }));
const sampleBalances = [
  [10, 5, 6, 3, 2, 2],
  [22, 12, 8, 8, 3, 6],
  [19, 10, 5, 7, 1, 5],
  [18, 9, 3, 6, 0, 4],
];
const sampleActivity = sampleBalances
  .map((balances, index) => ({
    _id: 'sample-' + index,
    mode: index < 2 ? 'receive' : 'use',
    changes: sampleItems.map((item, i) => ({
      itemId: item._id,
      before: sampleBalances[index - 1]?.[i] ?? 0,
      after: balances[i],
    })),
  }))
  .reverse();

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

function BalanceChart({ item, activity, example }) {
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
    ? (selected.mode === 'count'
        ? verb + ' ' + format.format(selected.after)
        : verb + ' ' + format.format(Math.abs(delta))) +
      ' ' +
      unit
    : '';
  return (
    <aside className="stock-trend" aria-label={'Balance history for ' + item.name}>
      <div className="stock-trend-title">
        <h3>{item.name}</h3>
        <span>On hand</span>
      </div>
      <div className="stock-now">
        {format.format(item.quantity)} <small>{unit}</small>
      </div>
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
              <span>Opening balance</span>
              <span>Latest entry</span>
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
              aria-valuetext={movement + ', balance ' + format.format(selected.after) + ' ' + unit}
              onChange={(e) => {
                const i = Number(e.target.value);
                setPinned(i === points.length - 1 ? null : points[i].id);
              }}
            />
          )}
          <div className="stock-reading" aria-live="polite">
            <strong>{movement}</strong>
            <span>
              {example ? 'Example entry ' + (index + 1) : stamp.format(new Date(selected.time))} ·
              Balance {format.format(selected.after)} {unit}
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
          Restock at {format.format(item.threshold)} {unit}
        </div>
      )}
    </aside>
  );
}

export function InventoryDashboard({ items, activity, stale }) {
  const example = !items.length;
  const stock = example ? sampleItems : items;
  const movements = example ? sampleActivity : activity;
  const [unitChoice, setUnit] = useState(''),
    [choice, setChoice] = useState(null);
  const units = [...new Set(stock.map((i) => i.unit))];
  const unit = units.includes(unitChoice) ? unitChoice : units.includes('kg') ? 'kg' : units[0];
  const group = stock.filter((i) => i.unit === unit);
  const active =
    group.find((i) => i._id === choice) ??
    group.find((i) => i.quantity > 0 && i.threshold != null && i.quantity <= i.threshold) ??
    group[0];
  const start = Math.floor(group.indexOf(active) / shelfSize) * shelfSize;
  const visible = group.slice(start, start + shelfSize);
  const groupIds = new Set(group.map((i) => i._id));
  let peak = group.reduce((largest, i) => Math.max(largest, i.quantity, i.threshold ?? 0), 0);
  for (const entry of movements) {
    for (const change of entry.changes) {
      if (groupIds.has(change.itemId)) peak = Math.max(peak, change.before, change.after);
    }
  }
  return (
    <section className="stock-dashboard" aria-label="Stock dashboard">
      <div className="stock-shelf-panel">
        <header className="stock-dash-heading">
          <div>
            <div className="stock-source">
              <Activity size={14} />
              {example ? 'Example pantry' : stale ? 'Last available stock' : 'Live inventory'}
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
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </header>
        <p className="stock-hint">
          {example
            ? 'Explore a sample shelf. Your first stock entry replaces this example.'
            : 'Select an ingredient to see how its balance changed.'}
        </p>
        <div className="stock-jars" role="group" aria-label={'Stock levels in ' + unit}>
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
                  format.format(i.quantity) +
                  ' ' +
                  unit +
                  ', ' +
                  { empty: 'out of stock', low: 'running low', ready: 'on hand' }[status]
                }
                className={'stock-jar ' + status}
                onClick={() => setChoice(i._id)}
              >
                <span className="stock-jar-value">
                  {format.format(i.quantity)} <small>{unit}</small>
                </span>
                <span className="stock-canister" aria-hidden="true">
                  <span className="stock-lid" />
                  <span className="stock-glass">
                    <span
                      className="stock-fill"
                      style={{ height: (peak ? (100 * i.quantity) / peak : 0) + '%' }}
                    />
                    <span className="stock-ticks" />
                  </span>
                </span>
                <strong>{i.name}</strong>
                <small className="stock-state">
                  {{ empty: 'Empty', low: 'Low', ready: 'On hand' }[status]}
                </small>
              </button>
            );
          })}
        </div>
        <div className="stock-shelf-footer">
          <span>
            Jar scale · 0–{format.format(peak)} {unit}
          </span>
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
      <BalanceChart key={active._id} item={active} activity={movements} example={example} />
    </section>
  );
}
