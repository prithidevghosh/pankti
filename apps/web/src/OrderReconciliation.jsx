import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MenuRecipe } from './MenuRecipe.jsx';
import { request } from './api.js';
import { stockMeasure } from './stock-measure.js';

export function OrderReconciliation({ version, onChanged }) {
  const [list, setList] = useState([]),
    [next, setNext] = useState(null),
    [number, setNumber] = useState(''),
    [review, setReview] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const seq = useRef(0);
  useEffect(() => {
    const ac = new AbortController();
    request('/inventory/orders/pending', { signal: ac.signal })
      .then((r) => {
        setList(r.orders);
        setNext(r.next);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(e.message);
      });
    return () => ac.abort();
  }, [version]);
  const open = useCallback(async (n) => {
    const id = ++seq.current;
    setError('');
    setMessage('');
    setReview(null);
    try {
      const r = await request('/inventory/orders/' + n);
      if (id === seq.current) setReview(r);
    } catch (e) {
      if (id === seq.current) setError(e.message);
    }
  }, []);
  async function apply() {
    setBusy(true);
    setError('');
    try {
      await request('/inventory/orders/' + review.number, {
        method: 'POST',
        body: { revision: review.revision },
      });
      await open(review.number);
      setMessage('Stock diary updated.');
      await onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="inventory-reconcile">
      <details open={list.length || review ? true : undefined}>
        <summary>
          Order reconciliation{' '}
          {list.length > 0 && (
            <strong>
              · {list.length}
              {next ? ' +' : ''} pending
            </strong>
          )}
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open(number);
          }}
        >
          <label>
            Order number{' '}
            <input
              type="number"
              min="1"
              step="1"
              required
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </label>
          <button disabled={busy}>Review order</button>
        </form>
        {list.length > 0 && (
          <div className="review-orders">
            {list.map((o) => (
              <button key={o.orderNumber} disabled={busy} onClick={() => open(o.orderNumber)}>
                Order #{o.orderNumber}
              </button>
            ))}
            {next && (
              <button
                onClick={async () => {
                  try {
                    const r = await request('/inventory/orders/pending?before=' + next);
                    setList((l) => [
                      ...new Map([...l, ...r.orders].map((x) => [x.orderNumber, x])).values(),
                    ]);
                    setNext(r.next);
                  } catch (e) {
                    setError(e.message);
                  }
                }}
              >
                More pending orders
              </button>
            )}
          </div>
        )}
        {review && (
          <article>
            <h3>Order #{review.number}</h3>
            <p>
              Compare this sale with the current kitchen batches or Pankti drafts. Apply the difference
              only if those batches match what was cooked.
            </p>
            {review.dishes.map((d, k) => (
              <div className="review-dish" key={k}>
                <strong>
                  {d.quantity} × {d.name}
                </strong>
                <MenuRecipe
                  item={d}
                  label="Kitchen batch"
                  onConfirmed={() => open(review.number)}
                />
              </div>
            ))}
            {review.posted.length > 0 && (
              <>
                <h4>Already deducted</h4>
                {review.posted.map((i, k) => (
                  <p key={k}>
                    {i.name} · {stockMeasure(i.booked, i.unit)}
                  </p>
                ))}
              </>
            )}
            {review.issues.length > 0 && (
              <div>
                <h4>Pending</h4>
                {review.issues.map((s, k) => (
                  <p key={k}>{s}</p>
                ))}
              </div>
            )}
            {review.notes.map((s, k) => (
              <p key={k}>{s}</p>
            ))}
            {review.changes.length > 0 && (
              <>
                <h4>Proposed balance changes</h4>
                {review.changes.map((c) => (
                  <p key={c.itemId}>
                    {c.name} · {stockMeasure(c.before, c.unit)} → {stockMeasure(c.after, c.unit)}
                  </p>
                ))}
              </>
            )}
            {!review.changes.length && <p>No stock balance change.</p>}
            {review.changed && (
              <button disabled={busy} onClick={apply}>
                Apply reviewed difference
              </button>
            )}
            <button disabled={busy} onClick={() => open(review.number)}>
              Refresh review
            </button>
          </article>
        )}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
      </details>
    </section>
  );
}
