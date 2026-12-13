import { WhatsAppTemplatePreview } from './WhatsAppTemplatePreview.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, UserRoundMinus } from 'lucide-react';
import { ProfileContactHeader, formatContactPhone } from './ProfileContactHeader.jsx';
import { request } from './api.js';
import './whatsapp-staff.css';

const dayLabel = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});
const timeLabel = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

function StaffEntries({ entries, onDismiss, busy }) {
  const days = new Map();
  for (const entry of entries) {
    const stamp = new Date(entry.completedAt);
    const date = Number.isFinite(stamp.valueOf()) ? stamp : null;
    const label = date ? dayLabel.format(date) : 'Date unavailable';
    if (!days.has(label)) days.set(label, []);
    days.get(label).push({ entry, date });
  }
  return [...days].map(([day, rows]) => (
    <div className="wa-day" key={day}>
      <h4>{day}</h4>
      <ol>
        {rows.map(({ entry, date }, index) => (
          <li key={entry._id || index}>
            {date && (
              <time dateTime={date.toISOString()} title={day + ', ' + timeLabel.format(date) + ' IST'}>
                {timeLabel.format(date)}
              </time>
            )}
            <div className="wa-entry">
              <p>{entry.summary}</p>
              <small>{entry.name}</small>
              {onDismiss && (
                <button className="wa-quiet" disabled={busy} onClick={() => onDismiss(entry)}>
                  Dismiss
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  ));
}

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
        artwork="/staff-call-and-response.webp"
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
      <WhatsAppTemplatePreview staff />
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
      {data && (data.staff.length > 0 || data.activity.length > 0 || data.reviews.length > 0) && (
        <div className="wa-book">
          <section className="wa-roster" aria-labelledby="wa-roster-heading">
            <h3 id="wa-roster-heading">Team members</h3>
            {data.staff.length ? (
              <ul>
                {data.staff.map((s) => (
                  <li key={s.phone}>
                    <div className="wa-person">
                      <strong>{s.name}</strong>
                      <span>{formatContactPhone(s.phone)}</span>
                    </div>
                    <button
                      className="wa-quiet"
                      disabled={busy}
                      aria-label={'Remove ' + s.name}
                      onClick={() =>
                        change(() =>
                          request('/staff/' + encodeURIComponent(s.phone), { method: 'DELETE' }),
                        )
                      }
                    >
                      <UserRoundMinus size={15} aria-hidden="true" /> Remove access
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="wa-empty">No staff have access.</p>
            )}
          </section>
          <div className="wa-journal">
            {data.reviews.length > 0 && (
              <section className="wa-reviews">
                <h3>Sales awaiting dish details</h3>
                <StaffEntries
                  entries={data.reviews}
                  busy={busy}
                  onDismiss={(r) =>
                    change(() =>
                      request('/staff/reviews/' + encodeURIComponent(r._id) + '/dismiss', { body: {} }),
                    )
                  }
                />
              </section>
            )}
            <section aria-labelledby="wa-activity-heading">
              <h3 id="wa-activity-heading">Recent staff entries</h3>
              {data.activity.length ? (
                <StaffEntries entries={data.activity} />
              ) : (
                <p className="wa-empty">
                  Entries appear here when staff record a sale, payment or stock update.
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </section>
  );
}
