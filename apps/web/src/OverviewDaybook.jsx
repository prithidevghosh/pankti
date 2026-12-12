import React, { useState } from 'react';
import { ArrowRight, BookOpen, ReceiptText } from 'lucide-react';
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
  const peak = Math.max(...values, 0),
    low = Math.min(...values, 0);
  const [hour, setHour] = useState(() =>
    values.indexOf(peak) >= 0 && peak ? values.indexOf(peak) : values.indexOf(low),
  );
  const span = peak - low || 1,
    baseline = (-low / span) * 100;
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
    <section className="daybook-hours">
      <h2>Payments by hour</h2>
      {peak || low ? (
        <>
          <p className="daybook-hour-value">
            {hourLabel(hour)} <span>·</span> <strong>{money(values[hour])}</strong>
          </p>
          <div
            className="daybook-plot"
            role="radiogroup"
            aria-label="Money received by hour in India"
            style={{ '--zero': baseline + '%' }}
          >
            {values.map((value, i) => (
              <button
                type="button"
                key={i}
                role="radio"
                aria-checked={hour === i}
                aria-label={hourLabel(i) + ', ' + money(value)}
                tabIndex={hour === i ? 0 : -1}
                onFocus={() => setHour(i)}
                onClick={() => setHour(i)}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') setHour(i);
                }}
                onKeyDown={(e) => onKey(e, i)}
              >
                <i
                  style={{
                    bottom: (value < 0 ? baseline + (value / span) * 100 : baseline) + '%',
                    height: (Math.abs(value) / span) * 100 + '%',
                  }}
                />
              </button>
            ))}
          </div>
          <div className="daybook-hours-axis" aria-hidden="true">
            <span>12 am</span>
            <span>6 am</span>
            <span>Noon</span>
            <span>6 pm</span>
            <span>11 pm</span>
          </div>
        </>
      ) : (
        <p className="daybook-empty">No hourly totals to show for this period.</p>
      )}
    </section>
  );
}

export function OverviewReports({ analytics, days, date, menuCount, showBill }) {
  const { items, bills } = analytics;
  return (
    <div className="daybook-reports">
      <div className="daybook-performance">
        <HourlyTakings key={date + '-' + days} values={analytics.hourly} />
        <section className="daybook-dishes">
          <h2>Top dishes</h2>
          {!!items.length && <p className="daybook-dish-caption">Portions on fully paid bills</p>}
          {items.length ? (
            <ol>
              {items.map((dish, i) => (
                <li key={JSON.stringify([dish.name, dish.variant])}>
                  <span className="daybook-rank">{i + 1}</span>
                  <span>{[dish.name, dish.variant].filter(Boolean).join(' ')}</span>
                  <strong>{dish.quantity} sold</strong>
                  <span className="daybook-dish-line" aria-hidden="true">
                    <i style={{ width: (dish.quantity / (items[0].quantity || 1)) * 100 + '%' }} />
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="daybook-empty">Dishes appear here when a bill is fully paid.</p>
          )}
        </section>
      </div>
      <div className="daybook-service">
        <section className="daybook-bills">
          <header>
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
                return (
                  <li key={bill.id}>
                    <button type="button" onClick={() => showBill(bill.id)}>
                      <ReceiptText size={18} aria-hidden="true" />
                      <span>
                        <b>Bill #{String(bill.number).padStart(4, '0')}</b>
                        <small>
                          {days !== '1' && billDate.format(created) + ' · '}
                          {clock.format(created)}
                        </small>
                      </span>
                      <span className="daybook-bill-total">
                        <b>{money(bill.total)}</b>
                        <small>
                          {bill.paid
                            ? 'Paid'
                            : bill.received
                              ? money(bill.total - bill.received) + ' due'
                              : 'Awaiting payment'}
                        </small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <>
              <p className="daybook-empty">No bills created in this period.</p>
              <a className="daybook-action" href={menuCount ? '#orders' : '#menu'}>
                {menuCount ? 'Take an order' : 'Add your menu'} <ArrowRight size={16} />
              </a>
            </>
          )}
        </section>
        <a className="daybook-prep" href="#prep">
          <img src="/prep-counter.webp" alt="" loading="lazy" />
          <div>
            <BookOpen size={20} aria-hidden="true" />
            <h2>Tomorrow’s Prep</h2>
            <span>
              Plan kitchen portions <ArrowRight size={16} />
            </span>
          </div>
        </a>
      </div>
    </div>
  );
}
