import React, { useId, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, ReceiptText } from 'lucide-react';
import { asRupees } from './api.js';

const dayLabel = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const clock = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});
const billDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'Asia/Kolkata',
});
const hourLabel = (hour) => (hour % 12 || 12) + (hour < 12 ? ' am' : ' pm');
const money = (paise) =>
  Number.isInteger(paise / 100) ? '₹' + (paise / 100).toLocaleString('en-IN') : asRupees(paise);

export function OverviewStatement({ analytics, days, date }) {
  const end = Date.parse(date + 'T00:00:00Z');
  const start = end - (Number(days) - 1) * 86400000;
  const dates = Number(days) === 1 ? dayLabel.format(end) : dayLabel.formatRange(start, end);
  return (
    <section className="daybook-statement" aria-label="Sales summary">
      <div className="daybook-cover">
        <img src="/serving-hatch.webp" alt="" className="daybook-shop-print" />
        <div className="daybook-receipts">
          <h2>Money received</h2>
          <strong>{money(analytics.revenue)}</strong>
          <span>{dates}</span>
        </div>
      </div>
      <dl className="daybook-totals">
        <div>
          <dt>Bills created</dt>
          <dd>{analytics.orders}</dd>
        </div>
        <div>
          <dt>Bills fully paid</dt>
          <dd>{analytics.paidCount}</dd>
        </div>
        <div>
          <dt>Average paid bill</dt>
          <dd>{analytics.paidCount ? money(analytics.average) : '—'}</dd>
        </div>
      </dl>
    </section>
  );
}

function HourlyTakings({ values }) {
  const printClip = useId();
  const [picked, setPicked] = useState(null);
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const hour = picked ?? values.indexOf(high || low);
  const hasPayments = high !== 0 || low !== 0;
  // Each point sits at the centre of its hour, aligned with its touch target.
  const x = (i) => (i + 0.5) * 20;
  const y = (value) => 6 + ((high - value) * 106) / (high - low || 1);
  const line = values.map((v, i) => (i === 0 ? 'M' : 'L') + x(i) + ' ' + y(v)).join(' ');
  const area = line + ' L' + x(23) + ' ' + y(0) + ' L' + x(0) + ' ' + y(0) + ' Z';
  function onKey(event, index) {
    const steps = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 };
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 23;
    else if (Object.hasOwn(steps, event.key)) next = (index + steps[event.key] + 24) % 24;
    else return;
    event.preventDefault();
    event.currentTarget.parentElement.children[next].focus();
  }
  return (
    <section className="daybook-hours" aria-label="Payments by hour">
      <header className="daybook-hours-head">
        <h2>Payments by hour</h2>
        {hasPayments && <nav className="daybook-hour-nav" aria-label="Browse hourly payments">
          <button type="button" aria-label="Previous hour" onClick={() => setPicked((hour + 23) % 24)}><ChevronLeft size={17}/></button>
          <button type="button" aria-label="Next hour" onClick={() => setPicked((hour + 1) % 24)}><ChevronRight size={17}/></button>
        </nav>}
      </header>
      {hasPayments ? (
        <div className="daybook-chart">
          <div className="daybook-scale" aria-hidden="true">
            <span>{money(high)}</span>
            <span>{money(low)}</span>
          </div>
          <div className="daybook-graph" style={{
            '--hour-x': (x(hour) / 480 * 100) + '%', '--hour-y': (y(values[hour]) / 118 * 100) + '%',
            '--label-shift': -(x(hour) / 480 * 100) + '%',
          }}>
            <img className="daybook-hour-print" src="/hourly-service-print.webp" loading="lazy" alt=""
              style={{ clipPath: 'url(#' + printClip + ')' }} />
            <svg viewBox="0 0 480 118" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <clipPath id={printClip} clipPathUnits="objectBoundingBox">
                  <path d={area} transform={`scale(${1 / 480} ${1 / 118})`} />
                </clipPath>
              </defs>
              {[6, 59, 112].map((v) => (
                <path key={v} d={'M0 ' + v + ' H480'} className="daybook-gridline" />
              ))}
              <path d={area} fill="#51746c" opacity=".13" />
              <path d={'M0 ' + y(0) + ' H480'} className="daybook-zero" />
              <path d={line} className="daybook-trace" />
            </svg>
            <div
              className="daybook-plot"
              role="radiogroup"
              aria-label="Money received by hour in India"
            >
              {values.map((v, i) => (
                <button
                  type="button"
                  key={i}
                  role="radio"
                  aria-checked={hour === i}
                  aria-label={hourLabel(i) + ', ' + money(v)}
                  tabIndex={hour === i ? 0 : -1}
                  onFocus={() => setPicked(i)}
                  onClick={() => setPicked(i)}
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') setPicked(i);
                  }}
                  onKeyDown={(e) => onKey(e, i)}
                >
                  {hour === i && <i style={{ top: (y(v) * 100) / 118 + '%' }} />}
                </button>
              ))}
            </div>
            <div className="daybook-hour-value" data-below={y(values[hour]) < 54}>
              <span>{hourLabel(hour)} – {hourLabel((hour + 1) % 24)} IST</span>
              <strong>{money(values[hour])}</strong>
            </div>
          </div>
          <div className="daybook-hours-axis" aria-hidden="true">
            {[0, 6, 12, 18, 23].map((tick) => (
              <span key={tick} style={{ left: ((tick + 0.5) * 100) / 24 + '%' }}>
                {tick === 12 ? 'Noon' : hourLabel(tick)}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="daybook-empty">No hourly totals to show for this period.</p>
      )}
    </section>
  );
}

function DishRankings({ items }) {
  const [page, setPage] = useState(0);
  const perPage = 4;
  const last = Math.max(0, Math.ceil(items.length / perPage) - 1);
  const start = Math.min(page, last) * perPage;
  const group = items.slice(start, start + perPage);
  return (
    <section className="daybook-dishes daybook-page">
      <header className="daybook-page-head">
        <h2>Top dishes</h2>
      </header>
      {items.length ? (
        <>
          <div className="daybook-dish-key">
            <span>On fully paid bills</span>
            <span>Portions</span>
          </div>
          <ol start={start + 1} aria-label="Dish rankings">
            {group.map((dish, i) => (
              <li key={start + i}>
                <span className="daybook-rank" aria-hidden="true">
                  {start + i + 1}
                </span>
                <span className="daybook-dish-name">
                  {dish.name}
                  {dish.variant && <small>{dish.variant}</small>}
                </span>
                <i className="daybook-leader" aria-hidden="true" />
                <strong>{dish.quantity.toLocaleString('en-IN')}</strong>
              </li>
            ))}
          </ol>
          {last > 0 && (
            <nav className="daybook-pages" aria-label="Dish ranking pages">
              <span aria-live="polite">
                {start + 1}–{start + group.length} of {items.length}
              </span>
              <button
                aria-label="Previous dishes"
                disabled={!start}
                onClick={() => setPage(start / perPage - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                aria-label="Next dishes"
                disabled={start / perPage === last}
                onClick={() => setPage(start / perPage + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </nav>
          )}
        </>
      ) : (
        <p className="daybook-empty">Dishes appear here when a bill is fully paid.</p>
      )}
    </section>
  );
}

export function OverviewReports({ analytics, days, date, menuCount, showBill }) {
  const { items, bills } = analytics;
  return (
    <div className="daybook-reports">
      <HourlyTakings key={date + '-' + days} values={analytics.hourly} />
      <div className="daybook-ledgers">
        <div className="daybook-menu-leaf">
          <DishRankings key={days + '-' + date} items={items} />
          <a className="daybook-prep" href="#prep">
            <img src="/prep-counter.webp" alt="" loading="lazy" />
            <div>
              <h2>Tomorrow’s Prep</h2>
              <span>Plan kitchen portions</span>
            </div>
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        </div>
        <section className="daybook-bills daybook-page">
          <header className="daybook-page-head">
            <h2>Recent bills</h2>
            {!!bills.length && (
              <a href="#orders">
                All bills <ArrowRight size={15} />
              </a>
            )}
          </header>
          {bills.length ? (
            <ul>
              {bills.slice(0, 4).map((bill) => {
                const created = new Date(bill.created);
                const status = bill.paid
                  ? 'Paid'
                  : bill.received
                    ? money(bill.total - bill.received) + ' due'
                    : 'Awaiting payment';
                return (
                  <li key={bill.id}>
                    <button type="button" onClick={() => showBill(bill.id)}>
                      <span className="daybook-bill-id">
                        <ReceiptText aria-hidden="true" size={18} />
                        <b>Bill #{String(bill.number).padStart(4, '0')}</b>
                      </span>
                      <time dateTime={bill.created}>
                        {days !== '1' && billDate.format(created) + ' · '}
                        {clock.format(created)}
                      </time>
                      <span className="daybook-payment" data-paid={Boolean(bill.paid)}>
                        {status}
                      </span>
                      <b className="daybook-bill-total">{money(bill.total)}</b>
                      <ChevronRight className="daybook-bill-open" aria-hidden="true" size={15} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="daybook-bills-empty">
              <p className="daybook-empty">No bills created in this period.</p>
              <a className="daybook-action" href={menuCount ? '#orders' : '#menu'}>
                {menuCount ? 'Take an order' : 'Add your menu'} <ArrowRight size={16} />
              </a>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
