import React, { useEffect, useRef, useState } from 'react';
import { Check, FileText, Plus, Trash2, Upload, X } from 'lucide-react';
import { request } from './api.js';
import { SignupVoice } from './SignupVoice.jsx';

const newRow = (source = {}) => ({
  key: crypto.randomUUID(),
  name: '',
  unit: '',
  quantity: '',
  threshold: '',
  ...source,
});
const billTitle = (bill) => [bill.vendor || 'Vendor bill', bill.number].filter(Boolean).join(' · ');
function serialize(lines) {
  return lines.map(({ name, quantity, unit, threshold }) => {
    if (
      !name.trim() ||
      !unit.trim() ||
      quantity === '' ||
      !Number.isFinite(Number(quantity)) ||
      Number(quantity) < 0
    )
      throw new Error('Give each ingredient a name, quantity and unit.');
    return {
      name,
      unit,
      quantity: Number(quantity),
      ...(threshold !== '' ? { threshold: Number(threshold) } : {}),
    };
  });
}
function Lines({ rows, setRows, threshold = false }) {
  const change = (key, field, value) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  return (
    <div className="inv-edit-lines">
      {rows.map((row, index) => (
        <div className="inv-entry-row" key={row.key}>
          <label>
            Ingredient
            <input
              required
              maxLength={160}
              list="inventory-names"
              placeholder="e.g. Basmati rice"
              value={row.name}
              onChange={(e) => change(row.key, 'name', e.target.value)}
            />
          </label>
          <label>
            Quantity
            <input
              required
              type="number"
              min="0"
              step="any"
              max="100000000"
              placeholder="0"
              value={row.quantity}
              onChange={(e) => change(row.key, 'quantity', e.target.value)}
            />
          </label>
          <label>
            Unit
            <input
              required
              maxLength={60}
              list="inventory-units"
              placeholder="kg, L, pcs…"
              value={row.unit}
              onChange={(e) => change(row.key, 'unit', e.target.value)}
            />
          </label>
          {rows.length > 1 && (
            <button
              type="button"
              className="inv-icon"
              aria-label={'Remove ingredient ' + (index + 1)}
              onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
            >
              <Trash2 size={16} />
            </button>
          )}
          {threshold && (
            <details className="inv-limit" open={row.threshold !== '' || undefined}>
              <summary>Low-stock alert</summary>
              <label>
                Alert at or below (same unit)
                <input
                  type="number"
                  min="0"
                  step="any"
                  max="100000000"
                  placeholder="Optional"
                  value={row.threshold}
                  onChange={(e) => change(row.key, 'threshold', e.target.value)}
                />
              </label>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

export function InventoryEntry({ kind, item, data, onClose, onSaved, onChanged }) {
  const dialog = useRef(null),
    fileInput = useRef(null);
  const [version] = useState(data.version),
    [operation] = useState(() => crypto.randomUUID());
  const [mode, setMode] = useState(item ? 'use' : 'receive'),
    [source, setSource] = useState('manual');
  const [rows, setRows] = useState(() => [
    newRow(item ? { name: item.name, unit: item.unit } : {}),
  ]);
  const [busy, setBusy] = useState(false),
    [voiceBusy, setVoiceBusy] = useState(false);
  const [error, setError] = useState(''),
    [transcript, setTranscript] = useState(''),
    [scanNote, setScanNote] = useState('');
  const [selected, setSelected] = useState([]),
    [completed, setCompleted] = useState([]);
  const bills = kind === 'bills';
  const locked = busy || voiceBusy;
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  async function addBill(bill) {
    const { revision, lines } = await request(
      '/inventory/bill/' + encodeURIComponent(bill._id) + '/lines',
      { body: {} },
    );
    const rows = lines.map((line) =>
      newRow({ name: line.name, unit: line.unit ?? '', quantity: line.quantity ?? '' }),
    );
    setSelected((prev) =>
      prev.some((b) => b._id === bill._id)
        ? prev
        : [...prev, { ...bill, revision, rows, request: crypto.randomUUID() }],
    );
  }
  async function openPending(bill) {
    setBusy(true);
    setError('');
    try {
      await addBill(bill);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const selectRows = (id, newRows) =>
    setSelected((prev) => prev.map((b) => (b._id === id ? { ...b, rows: newRows } : b)));
  async function readFiles(files) {
    setBusy(true);
    setError('');
    const messages = [];
    try {
      for (const file of files) {
        setScanNote('Reading ' + file.name + '…');
        try {
          const form = new FormData();
          form.append('bill', file);
          const bill = await request('/vendor-invoices', { body: form });
          if (bill.inventoryReceipt) messages.push(file.name + ' was already added.');
          else await addBill(bill);
        } catch (err) {
          messages.push(file.name + ' · ' + err.message);
        }
      }
    } finally {
      setScanNote(messages.join(' ') || 'Review the received quantities below.');
      setBusy(false);
      onChanged();
    }
  }
  async function record(audio) {
    const form = new FormData();
    form.append(
      'audio',
      audio,
      audio.type.includes('mp4')
        ? 'inventory.mp4'
        : audio.type.includes('ogg')
          ? 'inventory.ogg'
          : 'inventory.webm',
    );
    form.append('mode', mode);
    const draft = await request('/inventory/voice', { body: form });
    const existing = rows.filter((r) => r.quantity !== '');
    if (existing.length && draft.mode !== mode)
      throw new Error(
        'Save or clear the current lines before recording a different type of stock change.',
      );
    setMode(draft.mode);
    setTranscript(draft.transcript);
    const next = draft.lines.map((r) =>
      newRow({ name: r.name, quantity: r.quantity ?? '', unit: r.unit ?? '' }),
    );
    const dimension = (u) =>
      ({ g: 'kg', ml: 'l' })[u.trim().toLowerCase()] ?? u.trim().toLowerCase();
    const keep = existing.filter(
      (r) =>
        draft.mode !== 'count' ||
        !next.some(
          (n) =>
            n.name.toLowerCase() === r.name.trim().toLowerCase() &&
            dimension(n.unit) === dimension(r.unit),
        ),
    );
    setRows([...keep, ...next]);
    setSource('voice');
  }
  async function save(e) {
    e.preventDefault();
    if (locked) return;
    setBusy(true);
    setError('');
    try {
      let duplicates = 0;
      if (bills) {
        const batch = selected.map((b) => ({ bill: b, lines: serialize(b.rows) }));
        for (const { bill, lines } of batch) {
          const receipt = await request('/inventory/entries', {
            body: {
              request: bill.request,
              source: 'bill',
              mode: 'receive',
              version,
              billId: bill._id,
              billRevision: bill.revision,
              lines,
            },
          });
          if (receipt.duplicate) duplicates++;
          setCompleted((prev) => [...prev, bill._id]);
          setSelected((prev) => prev.filter((b) => b._id !== bill._id));
          onChanged();
        }
      } else
        await request('/inventory/entries', {
          body: { request: operation, source, mode, version, lines: serialize(rows) },
        });
      onSaved(
        bills
          ? duplicates
            ? 'Bills reviewed. Already recorded bills were skipped.'
            : 'Reviewed bills added to stock.'
          : 'Stock updated.',
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const pending = data.pending.filter(
    (b) => !completed.includes(b._id) && !selected.some((s) => s._id === b._id),
  );
  return (
    <dialog
      className="inv-dialog"
      aria-labelledby="inv-editor-title"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header>
        <h2 id="inv-editor-title">{bills ? 'Receive vendor bills' : 'Update kitchen stock'}</h2>
        <button
          type="button"
          className="inv-icon"
          aria-label="Close"
          disabled={locked}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      <form onSubmit={save}>
        <fieldset disabled={locked}>
          {bills ? (
            <>
              <input
                ref={fileInput}
                aria-label="Vendor bill files"
                hidden
                multiple
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const files = Array.from(e.target.files);
                  e.target.value = '';
                  if (files.length) void readFiles(files);
                }}
              />
              <button
                type="button"
                className="inv-upload"
                onClick={() => fileInput.current.click()}
              >
                <Upload />
                <strong>Choose vendor bills</strong>
                <small>Photos or PDFs · up to 8 MB each</small>
              </button>
              {scanNote && <p role="status">{scanNote}</p>}
              {pending.length > 0 && (
                <div className="inv-pending">
                  <h3>Saved bills</h3>
                  {pending.map((b) => (
                    <button type="button" key={b._id} onClick={() => openPending(b)}>
                      <FileText size={16} />
                      {billTitle(b)} <Plus size={15} />
                    </button>
                  ))}
                </div>
              )}
              {selected.map((b) => (
                <section className="inv-review" key={b._id}>
                  <header>
                    <h3>{billTitle(b)}</h3>
                    <button
                      type="button"
                      className="inv-icon"
                      aria-label={'Skip ' + billTitle(b)}
                      onClick={() => setSelected((prev) => prev.filter((s) => s._id !== b._id))}
                    >
                      <X size={18} />
                    </button>
                  </header>
                  <p>
                    {b.check
                      ? 'Delivery checked. Confirm what arrived.'
                      : 'Check the quantities that arrived.'}
                  </p>
                  <Lines rows={b.rows} setRows={(r) => selectRows(b._id, r)} />
                </section>
              ))}
            </>
          ) : (
            <>
              <div className="inv-modes">
                {[
                  ['receive', 'Received'],
                  ['use', 'Used'],
                  ['count', 'Counted'],
                ].map(([v, label]) => (
                  <button
                    type="button"
                    key={v}
                    aria-pressed={mode === v}
                    onClick={() => setMode(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p>
                {mode === 'count'
                  ? 'Enter the total on the shelf. This replaces the previous balance.'
                  : mode === 'use'
                    ? 'Enter what left the kitchen. This comes off your balance.'
                    : 'Enter what arrived. This adds to your balance.'}
              </p>
            </>
          )}
        </fieldset>
        {!bills && (
          <>
            <SignupVoice
              label="Speak ingredients"
              processing="Reading ingredients…"
              disabled={locked}
              onBusy={setVoiceBusy}
              onRecording={record}
              onError={setError}
            />
            {transcript && <p className="inv-transcript">“{transcript}”</p>}
            <fieldset disabled={locked}>
              <Lines rows={rows} setRows={setRows} threshold />
              <button
                className="inv-text-btn"
                type="button"
                onClick={() => setRows((r) => [...r, newRow()])}
              >
                <Plus size={16} /> Another ingredient
              </button>
            </fieldset>
          </>
        )}
        <datalist id="inventory-names">
          {[...new Set(data.items.map((i) => i.name))].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <datalist id="inventory-units">
          {['kg', 'g', 'L', 'ml', 'pcs', 'pack', 'box', 'bag', 'bottle', 'tin'].map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        {error && (
          <p role="alert" className="inv-error">
            {error}
          </p>
        )}
        <footer>
          <button className="inv-primary" disabled={locked || (bills && !selected.length)}>
            <Check size={18} />
            {busy
              ? 'Working…'
              : bills
                ? 'Add ' +
                  selected.length +
                  ' ' +
                  (selected.length === 1 ? 'bill' : 'bills') +
                  ' to stock'
                : 'Save stock change'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
