import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, UserPlus } from 'lucide-react';
import { request } from './api.js';
import './whatsapp-staff.css';

export function WhatsAppStaff() {
  const [data, setData] = useState(null),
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
    });
  }
  return (
    <section className="wa-staff" aria-labelledby="wa-title">
      <header>
        <MessageCircle size={22} />
        <h2 id="wa-title">WhatsApp staff</h2>
      </header>
      <p>
        Add the number each worker uses on WhatsApp to record orders, sales, vendor payments and
        kitchen stock.
      </p>
      {data && (
        <p className="wa-status">
          {data.connected
            ? 'Channel configured' + (data.number ? ' · ' + data.number : '')
            : 'Channel setup pending · You can add your team now.'}
        </p>
      )}
      <form onSubmit={add}>
        <label>
          Staff name
          <input required maxLength={96} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          WhatsApp number
          <input
            required
            type="tel"
            placeholder="+91"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        <button disabled={busy}>
          <UserPlus size={16} /> Add staff
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      <ul>
        {data?.staff.map((s) => (
          <li key={s.phone}>
            <span>
              <strong>{s.name}</strong>
              <small>{s.phone}</small>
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
      {data?.reviews?.length > 0 && (
        <>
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
        </>
      )}
      {data?.activity.length > 0 && (
        <>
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
        </>
      )}
    </section>
  );
}
