import { KitchenBatch } from './KitchenBatch.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { ReceiptText, X } from 'lucide-react';
import { request } from './api.js';

const statusText = {
  queued: 'Waiting for the recipe lookup.',
  researching: 'Looking up ingredients and servings…',
  retrying: 'The lookup was interrupted. Pankti will try again.',
  failed: 'The recipe lookup could not finish.',
  'needs-review': 'A published recipe with a matching portion size could not be verified.',
};
const amount = new Intl.NumberFormat('en-IN', { maximumSignificantDigits: 6 });
export function MenuRecipe({ item, onConfirmed, label }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState(null),
    [error, setError] = useState('');
  const [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const [single, setSingle] = useState(false),
    [editing, setEditing] = useState(false);
  const dialog = useRef(null);
  const path = '/menu/' + encodeURIComponent(item.id) + '/recipe';
  useEffect(() => {
    if (!open) return;
    const sheet = dialog.current;
    sheet.showModal();
    const close = () => sheet.close();
    window.addEventListener('hashchange', close);
    return () => {
      window.removeEventListener('hashchange', close);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    let timer;
    async function read() {
      try {
        const result = await request(path, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setData(result);
        setError('');
        if (['queued', 'researching', 'retrying'].includes(result.status))
          timer = setTimeout(read, 6500);
      } catch (e) {
        if (!abort.signal.aborted) setError(e.message);
      }
    }
    // Prioritize the open slip within the same shop queue used by refresh.
    request(path + '/measures/check', { method: 'POST', signal: abort.signal })
      .catch(() => {})
      .finally(() => {
        if (!abort.signal.aborted) void read();
      });
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [open, path, revision]);
  async function retry() {
    setBusy(true);
    try {
      await request(path + '/retry', { method: 'POST' });
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const published = data?.recipe;
  const house = published?.house;
  const r = house
    ? { ...published, portions: house.portions, portion: 'Kitchen batch', ingredients: house.lines }
    : published;
  const lookingUp =
    data?.workKind === 'measures' && ['queued', 'researching', 'retrying'].includes(data.status);
  const editor = data && (
    <KitchenBatch
      data={data}
      path={path}
      onCancel={() => setEditing(false)}
      onSaved={() => {
        setEditing(false);
        setRevision((v) => v + 1);
        onConfirmed?.();
      }}
    />
  );
  function measure(i, target) {
    const d = single ? r.portions : 1;
    if (i.mode === 'omit') return 'Skipped';
    if (i.quantity == null || i.mode === 'pending') {
      if (target?.volumeMl > 0) {
        const tsp = /\b(?:tsp|teaspoons?)\b/i.test(target.sourceMeasure);
        const tbsp = /\b(?:tbsp|tablespoons?)\b/i.test(target.sourceMeasure);
        const divisor = tsp ? 5 : tbsp ? 15 : 1;
        return (
          <>
            {amount.format(target.volumeMl / divisor / d)} {tsp ? 'tsp' : tbsp ? 'tbsp' : 'ml'}
            <small>Weight pending</small>
          </>
        );
      }
      return lookingUp ? 'Looking up…' : 'Needs measure';
    }
    if (i.unit === 'g' && i.quantity / d < 1 && i.maxQuantity == null)
      return amount.format((1000 * i.quantity) / d) + ' mg';
    return (
      amount.format(i.quantity / d) +
      (i.maxQuantity == null ? '' : '–' + amount.format(i.maxQuantity / d)) +
      ' ' +
      i.unit
    );
  }
  return (
    <div className="menu-recipe">
      <button
        type="button"
        className="menu-recipe-toggle"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={'Recipe for ' + item.name + (item.variant ? ' ' + item.variant : '')}
        onClick={() => setOpen(true)}
      >
        <ReceiptText size={14} /> {label || 'Ingredients & portions'}
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="menu-recipe-card"
          aria-label={'Recipe slip for ' + item.name}
          onClose={() => {
            setOpen(false);
            setEditing(false);
            setSingle(false);
          }}
          onClick={(e) => {
            if (e.target === dialog.current) dialog.current.close();
          }}
        >
          <article className="recipe-ticket">
            <header>
              <span>Kitchen slip</span>
              <button
                type="button"
                aria-label="Close recipe slip"
                onClick={() => dialog.current.close()}
              >
                <X size={18} />
              </button>
            </header>
            <h4>{item.name}</h4>
            {item.variant && <p>{item.variant}</p>}
            {error ? (
              <p role="alert">
                {error} <button onClick={() => setRevision((v) => v + 1)}>Reload</button>
              </p>
            ) : editing && data ? (
              editor
            ) : r ? (
              <>
                <p className="recipe-yield">
                  Makes {amount.format(r.portions)} {r.portions === 1 ? 'portion' : 'portions'} ·{' '}
                  {r.portion}
                </p>
                {r.portions !== 1 && (
                  <div
                    className="recipe-portion-toggle"
                    role="group"
                    aria-label="Ingredient quantities"
                  >
                    <button type="button" aria-pressed={!single} onClick={() => setSingle(false)}>
                      Full batch
                    </button>
                    <button type="button" aria-pressed={single} onClick={() => setSingle(true)}>
                      One portion
                    </button>
                  </div>
                )}
                {!house && (
                  <p className="recipe-yield">
                    Orders use this draft until you confirm your kitchen batch.
                  </p>
                )}
                {lookingUp && <p role="status">Finding ingredient measures…</p>}
                {data.workKind === 'measures' && data.status === 'failed' && (
                  <p role="status">
                    Measure lookup interrupted. Available draft quantities still apply.{' '}
                    <button disabled={busy} onClick={retry}>
                      Retry measures
                    </button>
                  </p>
                )}
                <div className="slip-columns">
                  <span>Ingredient</span>
                  <span>{single ? 'Per portion' : 'Batch qty'}</span>
                </div>
                <dl>
                  {data.draft.lines.map((line, k) => (
                    <div key={k}>
                      <dt>{line.name}</dt>
                      <dd>{measure(line, !house && data.targets?.find((t) => t.index === k))}</dd>
                    </div>
                  ))}
                </dl>
                <button className="edit-measure" type="button" onClick={() => setEditing(true)}>
                  {house ? 'Edit kitchen batch' : 'Review kitchen batch'}
                </button>
              </>
            ) : (
              <>
                <p role="status">{statusText[data?.status] || 'Checking recipe…'}</p>
                {data && (
                  <button type="button" onClick={() => setEditing(true)}>
                    Create kitchen batch
                  </button>
                )}
                {['failed', 'needs-review'].includes(data?.status) && (
                  <button disabled={busy} onClick={retry}>
                    Try lookup again
                  </button>
                )}
              </>
            )}
          </article>
        </dialog>
      )}
    </div>
  );
}
