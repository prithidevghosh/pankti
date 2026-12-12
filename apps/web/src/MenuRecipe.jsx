import React, { useEffect, useRef, useState } from 'react';
import { ReceiptText, ExternalLink, X } from 'lucide-react';
import { request } from './api.js';

const statusText = {
  queued: 'Waiting for the recipe lookup.',
  researching: 'Looking up ingredients and servings…',
  retrying: 'The lookup was interrupted. Pankti will try again.',
  failed: 'The recipe lookup could not finish.',
  'needs-review': 'A published recipe with a matching portion size could not be verified.',
};
const amount = new Intl.NumberFormat('en-IN', { maximumSignificantDigits: 6 });
function BatchEditor({ recipe, revision, path, onSaved, onCancel }) {
  const [index, setIndex] = useState(0),
    [stock, setStock] = useState([]);
  const line = recipe.ingredients[index];
  const [quantity, setQuantity] = useState(line.quantity ?? ''),
    [unit, setUnit] = useState(line.unit || 'g');
  const [link, setLink] = useState(line.stockItem || ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    request('/inventory', { signal: ac.signal })
      .then((data) => setStock(data.items))
      .catch((e) => {
        if (!ac.signal.aborted) setError(e.message);
      });
    return () => ac.abort();
  }, []);
  function choose(next) {
    setIndex(next);
    const i = recipe.ingredients[next];
    setQuantity(i.quantity ?? '');
    setUnit(i.unit || 'g');
    setLink(i.stockItem || '');
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await request(path + '/ingredients/' + index, {
        method: 'PUT',
        body: { revision, quantity: Number(quantity), unit, stockItem: link || null },
      });
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="slip-editor" onSubmit={save}>
      <fieldset disabled={busy}>
        <legend>Kitchen measure · full batch of {recipe.portions}</legend>
        <label>
          Ingredient
          <select value={index} onChange={(e) => choose(Number(e.target.value))}>
            {recipe.ingredients.map((i, k) => (
              <option key={k} value={k}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <div>
          <label>
            Batch quantity
            <input
              type="number"
              required
              min="0.000001"
              step="any"
              max="100000000"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <label>
            Unit
            <select
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
                setLink('');
              }}
            >
              {['g', 'kg', 'ml', 'L'].map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Use from stock
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">Match ingredient name</option>
            {stock
              .filter((i) => i.unit === (['g', 'kg'].includes(unit) ? 'kg' : 'L'))
              .map((i) => (
                <option value={i._id} key={i._id}>
                  {i.name} · {i.unit}
                </option>
              ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit">Save measure</button>{' '}
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </fieldset>
    </form>
  );
}

export function MenuRecipe({ item }) {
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
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const r = data?.recipe;
  function measure(i) {
    if (i.quantity == null) return 'Measure needed';
    const d = single ? r.portions : 1;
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
        <ReceiptText size={14} /> Ingredients &amp; portions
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
                <div className="slip-columns">
                  <span>Ingredient</span>
                  <span>{single ? 'Per portion' : 'Batch qty'}</span>
                </div>
                <dl>
                  {r.ingredients.map((i, k) => (
                    <div key={k}>
                      <dt>
                        {i.name}
                        {i.kitchen && <small>Kitchen measure</small>}
                      </dt>
                      <dd>{measure(i)}</dd>
                    </div>
                  ))}
                </dl>
                {editing ? (
                  <BatchEditor
                    recipe={r}
                    revision={data.revision}
                    path={path}
                    onSaved={() => {
                      setEditing(false);
                      setRevision((v) => v + 1);
                    }}
                    onCancel={() => setEditing(false)}
                  />
                ) : (
                  <button className="edit-measure" type="button" onClick={() => setEditing(true)}>
                    Edit kitchen measures
                  </button>
                )}
                <footer>
                  <small>Published recipe estimate</small>
                  <a href={r.source.url} target="_blank" rel="noreferrer">
                    {r.source.title} <ExternalLink size={12} />
                  </a>
                  {r.ingredients.some((i) => i.convertedVolume) && (
                    <p>
                      Kitchen equivalents use 240 ml per cup, 15 ml per tablespoon and 5 ml per
                      teaspoon. Adjust to your batch above.
                    </p>
                  )}
                </footer>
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
          </article>
        </dialog>
      )}
    </div>
  );
}
