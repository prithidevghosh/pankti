import React, { useEffect, useState } from 'react';
import { ArrowRight, Moon } from 'lucide-react';
import { request } from './api.js';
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
      edit(null);
      notify('Supplier settings saved.');
    } catch (err) {
      notify(err.message);
    } finally {
      wait(false);
    }
  }
  const phoneLabel = (number) => number?.replace(/^(\+91)(\d{5})(\d{5})$/, '$1 $2 $3');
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
    <section className="profile-supplier" aria-labelledby="supplier-title">
      <div className="supplier-spread">
        <div className="supplier-intro">
          <img className="supplier-print" src="/market-balance.webp" width="160" height="160" alt="" />
          <div className="supplier-copy">
            <h2 id="supplier-title">Restock supplier</h2>
            <p>Review what ran out. Your supplier receives the order when you approve it on WhatsApp.</p>
          </div>
        </div>
        <div className="supplier-address">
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
                    <span className="supplier-state" data-on={settings.enabled}>
                      {settings.enabled ? 'On' : 'Off'}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Owner’s WhatsApp</dt>
                  <dd>{phoneLabel(ownerPhone) || 'No registered number'}</dd>
                </div>
                <div>
                  <dt>Supplier</dt>
                  <dd>
                    {settings.vendor.name || 'None added'}
                    {settings.vendor.phone && <small>{phoneLabel(settings.vendor.phone)}</small>}
                  </dd>
                </div>
              </dl>
              {!draft && (
                <button type="button" className="supplier-action" onClick={openEditor}>
                  {settings.vendor.name ? 'Edit supplier' : 'Add supplier'}{' '}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {draft && (
        <form className="supplier-editor" onSubmit={save}>
          <h3>Supplier details</h3>
          <div className="restock-fields">
            <label>
              Supplier name
              <input
                required
                autoFocus
                maxLength={96}
                value={draft.name}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <label>
              Supplier WhatsApp number
              <input
                required
                type="tel"
                placeholder="+91 98765 43210"
                value={draft.phone}
                onChange={(e) => change({ phone: e.target.value, consent: false, enabled: false })}
              />
            </label>
          </div>
          <label className="stock-check">
            <input
              type="checkbox"
              checked={draft.consent}
              onChange={(e) =>
                change({ consent: e.target.checked, enabled: e.target.checked && draft.enabled })
              }
            />
            My supplier accepts purchase orders on WhatsApp.
          </label>
          <label className="stock-check">
            <input
              type="checkbox"
              disabled={!settings.connected || !draft.consent}
              checked={draft.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            Send nightly stock reviews to my registered number.
          </label>
          {!settings.connected && (
            <p>
              Nightly messaging needs a connected WhatsApp sender and two approved document templates.
            </p>
          )}
          <div className="restock-actions">
            <button className="supplier-action" disabled={busy}>
              Save supplier
            </button>
            <button
              type="button"
              className="supplier-cancel"
              disabled={busy}
              onClick={() => {
                edit(null);
                notify('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {message && (
        <p className="supplier-feedback" role="status">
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
    <section className="restock-panel">
      <header>
        <Moon size={22} aria-hidden="true" />
        <h2>Nightly restock</h2>
      </header>
      <p>
        {settings?.enabled
          ? '10 p.m. IST · Owner approval required before ordering from ' + settings.vendor.name + '.'
          : 'Set up the 10 p.m. WhatsApp review in Profile under Restock supplier.'}
      </p>
      {last && (
        <div className="restock-receipt">
          <strong>{labels[last.state] || last.state}</strong> · {last.day}
          {(last.vendorDelivery || last.ownerDelivery) && (
            <p>
              {last.vendorDelivery ? 'Supplier' : 'Owner'} WhatsApp ·{' '}
              {last.vendorDelivery || last.ownerDelivery}
            </p>
          )}
          {last.failure && <p>{last.failure}</p>}
          {['vendor_failed', 'owner_failed', 'review', 'stale'].includes(last.state) && (
            <button
              className="inv-secondary"
              disabled={busy || !settings.enabled || !settings.connected}
              onClick={retry}
            >
              {last.state === 'vendor_failed' ? 'Retry approved order' : 'Send updated review'}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!!items.length && (
        <form onSubmit={update}>
          <h3>Refill targets</h3>
          <p>
            Set how much to buy when an ingredient runs out. Without a target, Pankti uses its positive
            low-stock threshold, then the quantity for one confirmed batch of each affected dish.
          </p>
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
                {items.map((i) => (
                  <option key={i._id} value={i._id}>
                    {i.name} ({i.unit})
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
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
