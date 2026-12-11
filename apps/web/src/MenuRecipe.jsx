import React, { useEffect, useState } from 'react';
import { BookOpen, ChevronDown, ExternalLink } from 'lucide-react';
import { request } from './api.js';

const statusText = {
  queued: 'Waiting for the recipe lookup.',
  researching: 'Looking up ingredients and servings…',
  retrying: 'The lookup was interrupted. Pankti will try again.',
  failed: 'The recipe lookup could not finish.',
  'needs-review': 'A published recipe with a matching portion size could not be verified.',
};
const amount = new Intl.NumberFormat('en-IN', { maximumSignificantDigits: 6 });

export function MenuRecipe({ item }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState(null),
    [error, setError] = useState('');
  const [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const [single, setSingle] = useState(false);
  const path = '/menu/' + encodeURIComponent(item.id) + '/recipe';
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
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [open, path, revision]);
  async function retry() {
    setBusy(true);
    try {
      await request(path + '/retry', { method: 'POST' });
      setData({ status: 'queued' });
      setError('');
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const r = data?.recipe;
  const portions = single ? 1 : r?.portions;
  function measure(i) {
    if (i.quantity == null) return single && i.sourceMeasure ? 'Batch measure · ' + i.note : i.note;
    const divisor = single ? r.portions : 1;
    const range = i.maxQuantity == null ? '' : '–' + amount.format(i.maxQuantity / divisor);
    return (
      amount.format(i.quantity / divisor) + range + ' ' + i.unit + (i.note ? ' · ' + i.note : '')
    );
  }
  return (
    <div className="menu-recipe">
      <button
        type="button"
        className="menu-recipe-toggle"
        aria-expanded={open}
        aria-label={'Recipe for ' + item.name + (item.variant ? ' ' + item.variant : '')}
        onClick={() => setOpen((v) => !v)}
      >
        <BookOpen size={14} /> Ingredients & portions <ChevronDown size={13} />
      </button>
      {open && (
        <section className="menu-recipe-card" aria-label={'Ingredient estimate for ' + item.name}>
          {error ? (
            <p role="alert">
              {error} <button onClick={() => setRevision((v) => v + 1)}>Reload</button>
            </p>
          ) : r ? (
            <>
              <h4>
                Ingredients for {amount.format(portions)} {portions === 1 ? 'portion' : 'portions'}
              </h4>
              <p>One portion · {r.portion}</p>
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
              <dl>
                {r.ingredients.map((i, k) => (
                  <div key={k}>
                    <dt>{i.name}</dt>
                    <dd>{measure(i)}</dd>
                  </div>
                ))}
              </dl>
              {r.sourceYield && (
                <details className="recipe-source-measures">
                  <summary>Publisher’s batch measures</summary>
                  <p>Published yield · {r.sourceYield}</p>
                  {r.ingredients.map((i, k) => (
                    <p key={k}>{i.sourceMeasure}</p>
                  ))}
                </details>
              )}
              <small>Published recipe estimate</small>
              <a href={r.source.url} target="_blank" rel="noreferrer">
                {r.source.title} <ExternalLink size={12} />
              </a>
            </>
          ) : (
            <>
              <p role="status">{statusText[data?.status] || 'Checking recipe…'}</p>
              {['failed', 'needs-review'].includes(data?.status) && (
                <button disabled={busy} onClick={retry}>
                  Try lookup again
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
