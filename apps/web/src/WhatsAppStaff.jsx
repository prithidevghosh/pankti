import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ProfileContactHeader, formatContactPhone } from './ProfileContactHeader.jsx';
import { request } from './api.js';
import './whatsapp-staff.css';

export function WhatsAppStaff() {
  const [data, setData] = useState(null),
    [editing, setEditing] = useState(false),
    [name, setName] = useState(''),
    [phone, setPhone] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = useCallback(async (signal) => setData(await request('/staff', { signal })), []);
  useEffect(() => {
    const abort = new AbortController();
    const refresh = () => {
      if (!document.hidden)
        load(abort.signal).catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        });
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [load]);
  async function change(task) {
    setBusy(true);
    setError('');
    try {
      await task();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function add(e) {
    e.preventDefault();
    const digits = phone.replace(/[\s()+-]/g, '');
    const full = '+' + (digits.length === 10 ? '91' : '') + digits;
    if (!/^\+91[6-9]\d{9}$/.test(full)) {
      setError('Enter an Indian mobile number.');
      return;
    }
    void change(async () => {
      await request('/staff', { body: { name, phone: full } });
      setName('');
      setPhone('');
      setEditing(false);
    });
  }
  return (
    <section className="profile-contact wa-staff" aria-labelledby="wa-title">
      <ProfileContactHeader
        id="wa-title"
        title="WhatsApp staff"
        artwork="/bill-handoff.webp"
        description="Your team can send voice notes to record orders, sales, vendor payments and kitchen stock."
      >
        {data ? (
          <>
            <dl>
              <div>
                <dt>WhatsApp channel</dt>
                <dd>{data.connected ? 'Configured' : 'Setup pending'}</dd>
              </div>
              {data.connected && data.number && (
                <div>
                  <dt>Send notes to</dt>
                  <dd>{formatContactPhone(data.number)}</dd>
                </div>
              )}
              <div>
                <dt>Team access</dt>
                <dd>
                  {data.staff.length
                    ? data.staff.length + (data.staff.length === 1 ? ' member' : ' members')
                    : 'No staff added'}
                </dd>
              </div>
            </dl>
            {!editing && (
              <button
                type="button"
                className="contact-action"
                onClick={() => {
                  setEditing(true);
                  setError('');
                }}
              >
                Add staff <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
          </>
        ) : (
          <p role={error ? 'alert' : 'status'}>{error || 'Loading staff access…'}</p>
        )}
      </ProfileContactHeader>
      {editing && (
        <form className="contact-editor" onSubmit={add}>
          <h3>Add a team member</h3>
          <div className="restock-fields">
            <label>
              Staff name
              <input
                autoFocus
                required
                maxLength={96}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              WhatsApp number
              <input
                required
                type="tel"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="restock-actions">
            <button className="contact-action" disabled={busy}>
              {busy ? 'Saving…' : 'Save staff member'}
            </button>
            <button
              type="button"
              className="contact-cancel"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setName('');
                setPhone('');
                setError('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {data && error && !editing && (
        <p className="wa-alert" role="alert">
          {error}
        </p>
      )}
      {!!data?.staff.length && (
        <section className="wa-register">
          <h3>Team members</h3>
          <ul>
            {data.staff.map((s) => (
              <li key={s.phone}>
                <span>
                  <strong>{s.name}</strong>
                  <small>{formatContactPhone(s.phone)}</small>
                </span>
                <button
                  disabled={busy}
                  aria-label={'Remove ' + s.name}
                  onClick={() =>
                    change(() => request('/staff/' + encodeURIComponent(s.phone), { method: 'DELETE' }))
                  }
                >
                  Remove access
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data?.reviews?.length > 0 && (
        <section className="wa-register">
          <h3>Sales awaiting dish details</h3>
          <ul>
            {data.reviews.map((r) => (
              <li key={r._id}>
                <span>
                  {r.summary}
                  <small>
                    {r.name} ·{' '}
                    {new Date(r.completedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </small>
                </span>
                <button
                  disabled={busy}
                  onClick={() =>
                    change(() =>
                      request('/staff/reviews/' + encodeURIComponent(r._id) + '/dismiss', {
                        body: {},
                      }),
                    )
                  }
                >
                  Dismiss
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data?.activity.length > 0 && (
        <section className="wa-register">
          <h3>Recent staff entries</h3>
          <ul>
            {data.activity.map((a, i) => (
              <li key={i}>
                <span>
                  {a.summary}
                  <small>
                    {a.name} ·{' '}
                    {new Date(a.completedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
