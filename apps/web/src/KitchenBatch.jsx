import React, { useState, useEffect } from 'react';
import { SignupVoice } from './SignupVoice.jsx';
import { request } from './api.js';

const empty = () => ({ name: '', mode: 'pending', quantity: null, unit: null, stockItem: null });
const base = (u) => (['g', 'kg'].includes(u) ? 'kg' : ['ml', 'L'].includes(u) ? 'L' : '');
export function KitchenBatch({ data, path, onSaved, onCancel }) {
  const [revision] = useState(data.revision);
  const [clarification, setClarification] = useState(null);
  const [draft, setDraft] = useState(data.draft),
    [stock, setStock] = useState([]),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [recording, setRecording] = useState(false),
    [transcript, setTranscript] = useState('');
  const change = (index, patch) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((i, k) => (k === index ? { ...i, ...patch } : i)),
    }));
  useEffect(() => {
    const ac = new AbortController();
    request('/inventory', { signal: ac.signal })
      .then((r) => setStock(r.items))
      .catch((e) => {
        if (!ac.signal.aborted) setMessage(e.message);
      });
    return () => ac.abort();
  }, []);
  async function hear(audio) {
    const form = new FormData();
    form.append('audio', audio, 'batch.' + (audio.type.includes('mp4') ? 'm4a' : 'webm'));
    form.append('names', JSON.stringify(draft.lines.map((i) => i.name)));
    form.append('portions', String(draft.portions));
    if (clarification) form.append('clarification', JSON.stringify(clarification));
    const heard = await request(path + '/voice', { body: form });
    setTranscript(heard.transcript);
    if (heard.question) {
      setClarification({
        note: [clarification?.note, heard.transcript].filter(Boolean).join(' ').slice(-1500),
        question: heard.question.slice(0, 500),
      });
      setMessage(heard.question);
      return;
    }
    setClarification(null);
    const lines = draft.lines.map((i) => ({ ...i }));
    for (const c of heard.changes) {
      const target = c.index == null ? { ...empty(), name: c.name || '' } : lines[c.index];
      if (c.index == null) lines.push(target);
      if (c.unit && base(c.unit) !== base(target.unit)) target.stockItem = null;
      for (const key of ['name', 'quantity', 'unit', 'mode'])
        if (c[key] != null) target[key] = c[key];
      if (!c.mode && c.quantity != null && target.unit) target.mode = 'track';
    }
    setDraft({ portions: heard.portions ?? draft.portions, lines });
    setMessage('Review the batch below, then confirm it.');
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const lines = draft.lines.map((i) => ({
        ...i,
        name: i.name.trim(),
        quantity: i.mode === 'track' ? Number(i.quantity) : null,
        unit: i.mode === 'track' ? i.unit : null,
        stockItem: i.mode === 'track' ? i.stockItem : null,
      }));
      await request(path + '/batch', {
        method: 'PUT',
        body: { revision, batch: { portions: Number(draft.portions), lines } },
      });
      onSaved();
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="kitchen-batch">
      <h5>Your kitchen batch</h5>
      <p>
        Set the amounts for one whole batch. Leave an ingredient pending to measure later, or skip
        it if your kitchen does not track it.
      </p>
      <SignupVoice
        label={clarification ? 'Answer kitchen question' : 'Describe your batch'}
        processing="Reading batch changes…"
        disabled={busy}
        onBusy={setRecording}
        onRecording={hear}
        onError={setMessage}
      />
      {transcript && <blockquote>{transcript}</blockquote>}
      {message && <p role="status">{message}</p>}
      <form onSubmit={save}>
        <fieldset disabled={busy || recording}>
          <label>
            Portions made per batch
            <input
              required
              type="number"
              min=".000001"
              max="10000"
              step="any"
              value={draft.portions}
              onChange={(e) => setDraft({ ...draft, portions: e.target.value })}
            />
          </label>
          <p className="batch-counts">
            {['track', 'pending', 'omit']
              .map(
                (mode) =>
                  draft.lines.filter((i) => i.mode === mode).length +
                  ' ' +
                  { track: 'tracked', pending: 'pending', omit: 'skipped' }[mode],
              )
              .join(' · ')}
          </p>
          {draft.lines.map((i, k) => {
            const source = data.recipe?.ingredients[k]?.name===i.name ? data.recipe.ingredients[k] : null;
            const choices = stock.filter((s) => s.unit === base(i.unit));
            const same = stock.find((s) => s.name.toLowerCase() === i.name.toLowerCase());
            return (
              <details
                className="batch-row"
                key={k}
                open={k >= data.draft.lines.length || undefined}
              >
                <summary>
                  <span>{i.name || 'New ingredient'}</span>
                  <strong>
                    {i.mode === 'omit'
                      ? 'Skipped'
                      : i.mode === 'pending'
                        ? 'Measure later'
                        : (i.quantity ?? '…') + ' ' + (i.unit || '')}
                  </strong>
                </summary>
                <label>
                  Ingredient
                  <input
                    required
                    maxLength={220}
                    aria-label={'Ingredient ' + (k + 1)}
                    value={i.name}
                    onChange={(e) => change(k, { name: e.target.value, stockItem: null })}
                  />
                </label>
                {source?.sourceMeasure && <small>Publisher · {source.sourceMeasure}</small>}
                {!data.recipe?.house && source?.estimate && source.estimate.kind !== 'published' && data.draft.lines[k]?.mode === 'track' && <small>Suggested · {source.estimate.basis}</small>}
                {!data.recipe?.house && !source?.estimate && source && source.maxQuantity > source.quantity && (
                  <small>
                    Suggested midpoint · {(source.quantity + source.maxQuantity) / 2} {source.unit}
                  </small>
                )}
                <label>
                  Inventory treatment
                  <select
                    value={i.mode}
                    aria-label={'Tracking for ' + i.name}
                    onChange={(e) => change(k, { mode: e.target.value, unit: i.unit || 'g' })}
                  >
                    <option value="track">Track usage</option>
                    <option value="pending">Measure later</option>
                    <option value="omit">Skip in this kitchen</option>
                  </select>
                </label>
                {i.mode === 'track' && (
                  <>
                    <div className="batch-amount">
                      <label>
                        Batch quantity
                        <input
                          aria-label={'Batch quantity for ' + i.name}
                          type="number"
                          min=".000001"
                          max="100000000"
                          step="any"
                          required
                          value={i.quantity ?? ''}
                          onChange={(e) => change(k, { quantity: e.target.value })}
                        />
                      </label>
                      <label>
                        Unit
                        <select
                          value={i.unit || ''}
                          required
                          aria-label={'Unit for ' + i.name}
                          onChange={(e) => change(k, { unit: e.target.value, stockItem: null })}
                        >
                          <option value="" disabled>
                            Choose
                          </option>
                          {['g', 'kg', 'ml', 'L'].map((u) => (
                            <option key={u}>{u}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label>
                      Pantry item
                      <select
                        value={i.stockItem || ''}
                        onChange={(e) => change(k, { stockItem: e.target.value || null })}
                      >
                        <option value="">Match by name · {i.name}</option>
                        {choices.map((s) => (
                          <option key={s._id} value={s._id}>
                            {s.name} · {s.unit}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!i.stockItem &&
                      !choices.some((s) => s.name.toLowerCase() === i.name.toLowerCase()) && (
                        <small>
                          {same
                            ? 'Your pantry uses ' +
                              same.unit +
                              '. Enter the batch in that dimension or link a different item.'
                            : 'Link a pantry item or add matching stock before usage can be deducted.'}
                        </small>
                      )}
                  </>
                )}
              </details>
            );
          })}
          <button
            type="button"
            onClick={() => setDraft({ ...draft, lines: [...draft.lines, empty()] })}
          >
            Add ingredient or spice mix
          </button>
          <div className="batch-save">
            <button type="submit" disabled={!draft.lines.length}>
              Confirm kitchen batch
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
