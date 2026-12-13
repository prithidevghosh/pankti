import { WhatsAppTemplatePreview } from './WhatsAppTemplatePreview.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Info, Moon, ScanLine, CircleAlert, FileText } from 'lucide-react';
import { request } from './api.js';
import { ProfileContactHeader, formatContactPhone } from './ProfileContactHeader.jsx';
import './restock.css';

const path = '/inventory/restock';
function useSettings() {
  const [settings, set] = useState(null),
    [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    request(path, { signal: abort.signal })
      .then(set)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, []);
  return { settings, set, error };
}
export function RestockSupplier({ ownerPhone }) {
  const { settings, set, error } = useSettings();
  const [draft, edit] = useState(null),
    [message, notify] = useState(''),
    [busy, wait] = useState(false);
  const trigger = useRef(null);
  function closeEditor() {
    edit(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  const change = (values) => edit({ ...draft, ...values });
  async function save(e) {
    e.preventDefault();
    wait(true);
    notify('');
    try {
      const digits = draft.phone.replace(/[\s()-]/g, '');
      const phone = /^\d{10}$/.test(digits) ? '+91' + digits : digits;
      const data = await request('/profile/restock', {
        method: 'PUT',
        body: {
          enabled: draft.enabled,
          vendorConsent: draft.consent,
          vendor: { name: draft.name, phone },
        },
      });
      set(data);
      closeEditor();
      notify('Supplier settings saved.');
    } catch (err) {
      notify(err.message);
    } finally {
      wait(false);
    }
  }
  function openEditor() {
    edit({
      name: settings.vendor.name,
      phone: settings.vendor.phone,
      enabled: settings.enabled,
      consent: !!settings.vendorConsent,
    });
    notify('');
  }
  return (
    <section className="profile-contact profile-supplier" aria-labelledby={draft ? "supplier-edit-title" : "supplier-title"}>
      {!draft && <ProfileContactHeader
        id="supplier-title"
        title="Restock supplier"
        artwork="/market-balance.webp"
        description="Review what ran out. Your supplier receives the order when you approve it on WhatsApp."
      >
        {error && <p role="alert">{error}</p>}
        {!settings && !error && <p role="status">Loading supplier details…</p>}
        {settings?.publicDemo && (
          <p>
            Live supplier messaging is available in private workspaces and with verified owner sign-in.
          </p>
        )}
        {settings && !settings.publicDemo && (
          <>
            <dl>
              <div>
                <dt>Nightly review</dt>
                <dd>
                  10 p.m. IST{' '}
                  <span className="contact-state" data-on={settings.enabled}>
                    {settings.enabled ? 'On' : 'Off'}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Owner’s WhatsApp</dt>
                <dd>{formatContactPhone(ownerPhone) || 'No registered number'}</dd>
              </div>
              <div>
                <dt>Supplier</dt>
                <dd>
                  {settings.vendor.name || 'None added'}
                  {settings.vendor.phone && <small>{formatContactPhone(settings.vendor.phone)}</small>}
                </dd>
              </div>
            </dl>
            <button ref={trigger} type="button" className="contact-action" onClick={openEditor}>
              {settings.vendor.name ? 'Edit supplier' : 'Add supplier'}{' '}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </ProfileContactHeader>}
      {draft && (
        <form className="supplier-sheet" onSubmit={save} aria-labelledby="supplier-edit-title">
          <div className="supplier-sheet-body">
            <div className="supplier-contact-fields">
              <div className="supplier-sheet-title">
                <img src="/market-balance.webp" alt="" width="68" height="68" />
                <h2 id="supplier-edit-title">Supplier details</h2>
              </div>
              <label className="supplier-field">
                Supplier name
                <input required autoFocus autoComplete="off" maxLength={96} value={draft.name}
                  onChange={(e) => change({ name: e.target.value })} />
              </label>
              <label className="supplier-field">
                Supplier WhatsApp number
                <input required type="tel" inputMode="tel" placeholder="+91 98765 43210"
                  value={draft.phone}
                  onChange={(e) => change({ phone: e.target.value, consent: false, enabled: false })} />
              </label>
              <label className="supplier-consent">
                <input type="checkbox" checked={draft.consent}
                  onChange={(e) => change({ consent: e.target.checked, enabled: e.target.checked && draft.enabled })} />
                <span>My supplier accepts purchase orders on WhatsApp.</span>
              </label>
            </div>
            <div className="supplier-review">
              <div className="supplier-review-heading"><Moon size={20} aria-hidden="true" /><h3>Nightly stock review</h3></div>
              <p className="supplier-review-time">10:00 <span>p.m. IST</span></p>
              <p>Review shortages on your WhatsApp. Your supplier gets the order once you approve it.</p>
              <label className="supplier-review-switch">
                <span>Send nightly stock reviews{ownerPhone && <small>To {formatContactPhone(ownerPhone)}</small>}</span>
                <input type="checkbox" role="switch" checked={draft.enabled}
                  disabled={!settings.connected || !draft.consent}
                  onChange={(e) => change({ enabled: e.target.checked })} />
              </label>
              {!draft.consent && <small className="supplier-review-hint">Confirm supplier consent to turn this on.</small>}
            </div>
          </div>
          {settings.senderNotice && <div className="supplier-notice" role="status"><Info size={16} aria-hidden="true" /><span>{settings.senderNotice}</span></div>}
          <div className="supplier-sheet-actions">
            <button type="button" className="contact-cancel" disabled={busy}
              onClick={() => { closeEditor(); notify(''); }}>Cancel</button>
            <button className="contact-action" disabled={busy}>{busy ? 'Saving…' : 'Save supplier'}</button>
          </div>
        </form>
      )}
      <WhatsAppTemplatePreview />
      {message && (
        <p className="contact-feedback" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

const labels = {
  clear: 'No shortages',
  owner_queued: 'Review queued',
  owner_sending: 'Sending review',
  review: 'Awaiting owner decision',
  stale: 'Stock changed since the review',
  declined: 'Declined by owner',
  approved: 'Purchase order queued',
  vendor_sending: 'Sending purchase order',
  ordered: 'Purchase order accepted by WhatsApp',
  owner_failed: 'Review failed',
  vendor_failed: 'Purchase order failed',
  owner_uncertain: 'Review dispatch unconfirmed',
  vendor_uncertain: 'Purchase order dispatch unconfirmed',
};
export function RestockInventory({ items, refresh }) {
  const { settings, set, error } = useSettings();
  const [id, select] = useState(''),
    [value, quantity] = useState(''),
    [message, notify] = useState(''),
    [busy, wait] = useState(false);
  const item = items.find((i) => i._id === id),
    last = settings?.last;
  const missingTargets = new Set(last?.missingTargets);
  const sortedItems = [...items].sort((a, b) => Number(missingTargets.has(b._id)) - Number(missingTargets.has(a._id)));
  const incomplete = last?.state === 'review' && last.orderable === false;
  useEffect(() => {
    let active = true;
    const timer = setInterval(() => {
      if (!document.hidden)
        request(path)
          .then((data) => {
            if (active) set(data);
          })
          .catch(() => {});
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [set]);
  async function update(e) {
    e.preventDefault();
    wait(true);
    notify('');
    try {
      await request(path + '/targets/' + id, {
        method: 'PUT',
        body: { quantity: value === '' ? null : Number(value) },
      });
      await refresh();
      notify('Refill target saved.');
    } catch (err) {
      notify(err.message);
    } finally {
      wait(false);
    }
  }
  const [checking, setChecking] = useState(false);
  const canCheck = settings?.senderReady && settings.vendorConsent && settings.vendor?.phone;
  async function checkNow() {
    setChecking(true);
    wait(true);
    notify('');
    try {
      const updated = await request(path + '/check', { method: 'POST' });
      set(updated);
    } catch (err) {
      notify(err.message);
    } finally {
      setChecking(false);
      wait(false);
    }
  }
  async function retry() {
    wait(true);
    notify('');
    try {
      set(await request(path + '/retry', { method: 'POST' }));
    } catch (err) {
      notify(err.message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="restock-desk" aria-label="Nightly restock">
      <header className="restock-cover">
        <img src="/night-pantry.webp" alt="" />
        <div className="restock-cover-copy">
          <div className="restock-clock"><Moon size={15} aria-hidden="true" />
            {settings ? settings.enabled ? 'Every evening at 10 p.m. IST' : 'Manual review' : 'Loading schedule…'}
          </div>
          <h2>Nightly restock</h2>
          <p>{settings?.vendor?.name
            ? <>Review shortages before placing an order with <strong>{settings.vendor.name}</strong>.</>
            : 'Check what ran out and approve the quantities to order.'}</p>
          <button className="restock-run" type="button" disabled={busy || !canCheck}
            aria-busy={checking} onClick={checkNow}>
            <ScanLine size={18} aria-hidden="true" />{checking ? 'Checking stock…' : 'Check stock now'}
          </button>
        </div>
      </header>
      {settings && !canCheck && <p className="restock-help">{settings.senderNotice || (settings.publicDemo ? 'Live checks require a private workspace.' : 'Connect WhatsApp and save a consenting supplier in Profile to send a stock review.')}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="restock-workspace">
        <section className="restock-outcome" aria-label="Latest review" aria-live="polite">
          <div className="restock-subhead"><h3>Latest review</h3>{last && <time dateTime={last.day}>{new Intl.DateTimeFormat('en-IN', {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(last.day+'T00:00:00Z'))}</time>}</div>
          {last ? <div className="restock-result" data-failed={Boolean(last.failure)}>
            {last.failure ? <CircleAlert size={20} aria-hidden="true" /> : <FileText size={20} aria-hidden="true" />}
            <div>
              <strong>{last.state === 'owner_failed' ? 'Owner review couldn’t be sent' : incomplete ? (missingTargets.size ? 'Refill quantities needed' : 'No ingredients to order') : labels[last.state] || last.state}</strong>
              {incomplete && missingTargets.size > 0 && <p>This review has {missingTargets.size} missing {missingTargets.size === 1 ? 'quantity' : 'quantities'}. Set refill targets below, then check stock again.</p>}
              {last.failure && <>
                {last.needsRecipientChat && <>
                  <p>{last.failure}</p>
                  <p>For a one-time test, message Pankti from the {last.state === 'vendor_failed' ? 'supplier’s' : 'registered owner’s'} WhatsApp number, then retry.</p>
                </>}
                {last.attemptedAt && <small>Last attempt at {new Intl.DateTimeFormat('en-IN', {timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit',second:'2-digit'}).format(new Date(last.attemptedAt))} IST</small>}
                {!last.needsRecipientChat && <details><summary>Delivery details</summary><small>{last.failure}</small></details>}
              </>}
              {(last.vendorDelivery || last.ownerDelivery) && <p>{last.vendorDelivery ? 'Supplier' : 'Owner'} WhatsApp · {last.vendorDelivery || last.ownerDelivery}</p>}
              {['vendor_failed','owner_failed','review','stale'].includes(last.state) &&
                <button type="button" className="restock-text-action" disabled={busy || !canCheck} onClick={retry}>
                  {last.state === 'vendor_failed' ? 'Retry approved order' : last.state === 'owner_failed' ? 'Retry review' : 'Send updated review'}
                  <ArrowRight size={15} aria-hidden="true" />
                </button>}
            </div>
          </div> : <p>{settings ? 'Your first stock check will appear here.' : 'Loading latest review…'}</p>}
        </section>
        {!!items.length && (
        <form className="restock-target" onSubmit={update}>
          <h3>Refill targets</h3>
          <p>Choose how much to buy when an ingredient runs out.</p>
          <div className="restock-fields">
            <label>
              Ingredient
              <select
                aria-label="Ingredient"
                required
                value={id}
                onChange={(e) => {
                  select(e.target.value);
                  quantity(items.find((i) => i._id === e.target.value)?.refillTarget ?? '');
                  notify('');
                }}
              >
                <option value="">Choose ingredient</option>
                {sortedItems.map((i) => (
                  <option key={i._id} value={i._id}>
                    {i.name} ({i.unit}){missingTargets.has(i._id) ? ' · Missing in review' : ''}
                  </option>
                ))}
              </select>
            </label>
            {item && (
              <label>
                Refill quantity ({item.unit})
                <input
                  type="number"
                  min="0.000001"
                  max="100000000"
                  step="any"
                  placeholder="Use fallback"
                  value={value}
                  onChange={(e) => quantity(e.target.value)}
                />
              </label>
            )}
          </div>
          {item && (
            <button className="inv-primary" disabled={busy}>
              Save target
            </button>
          )}
          <details><summary>How default quantities work</summary><small>Pankti uses the low-stock threshold first, then the quantity for one confirmed batch of each affected dish.</small></details>
        </form>
      )}
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
