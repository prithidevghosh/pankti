import { SavedShopLocation, ShopLocation } from './ShopLocation.jsx';
import React, { useState } from 'react';
import { LockKeyhole, Pencil } from 'lucide-react';
import { request } from './api.js';
import './profile.css';

const fields = [
  ['name', 'Name', 'name'],
  ['businessName', 'Business name', 'organization'],
  ['city', 'City', 'address-level2'],
];
export function Profile({ profile, restaurant, onSaved }) {
  const saved = { name: profile.name || '', businessName: restaurant?.name || '', city: restaurant?.city || '', ...(restaurant?.serviceHours && { serviceHours: restaurant.serviceHours }), ...(restaurant?.location && { location: restaurant.location }), gstRate: (restaurant?.gstBps ?? 0) / 100 };
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [locationPending, setLocationPending] = useState(false);
  const hours = draft?.serviceHours;
  const validHours = !hours || (hours.start !== '' && hours.end !== '' && Number(hours.start) >= 0 && Number(hours.end) <= 24 && Number(hours.start) < Number(hours.end));
  const [message, setMessage] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (busy || locationPending || !validHours) return;
    setBusy(true);
    setMessage('');
    try {
      const { gstRate, ...details } = draft;
      onSaved(await request('/profile', { method: 'PUT', body: { ...details, ...(hours && { serviceHours: { start: Number(hours.start), end: Number(hours.end) } }), gstBps: Math.round(Number(gstRate) * 100) } }));
      setDraft(null);
      setMessage('Profile saved.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="profile-sheet">
      <img className="profile-print" src="/open-counter.webp" alt="An abstract shop doorway in indigo and powder blue." />
      <form className="profile-paper" onSubmit={submit}>
        <header><h2>Account details</h2>
          {!draft && <button type="button" className="profile-edit" onClick={() => { setDraft(saved); setLocationPending(false); setMessage(''); }}>
            <Pencil size={15} aria-hidden="true" /> Edit details
          </button>}
        </header>
        <dl className="account-details">
          {fields.map(([key, label, autocomplete]) => (
            <div key={key}><dt>{draft ? <label htmlFor={'profile-'+key}>{label}</label> : label}</dt>
              <dd>{draft ? <input id={'profile-'+key} autoComplete={autocomplete} autoFocus={key === 'name'}
                required={key !== 'city'} maxLength={96} value={draft[key]} disabled={busy}
                onChange={e => setDraft({ ...draft, [key]: e.target.value })} /> : saved[key] || 'Not provided'}</dd>
            </div>
          ))}
          <div><dt><label htmlFor="profile-gst">GST per order (%)</label></dt>
            <dd>{draft ? <input id="profile-gst" type="number" inputMode="decimal" min="0" max="100"
              step="0.01" required disabled={busy} value={draft.gstRate}
              onChange={e => setDraft({ ...draft, gstRate: e.target.value })} /> : saved.gstRate + '%'}</dd>
          </div>
          <div><dt>Mobile number <LockKeyhole size={13} aria-label="Read only" /></dt><dd>{profile.phone || 'Not provided'}</dd></div>
        </dl>
        {draft ? <ShopLocation value={draft.location} onChange={location => setDraft(current => ({ ...current, location }))}
          onPending={setLocationPending} disabled={busy}/> : <SavedShopLocation value={saved.location}/>}
        {draft ? <fieldset className="shop-location"><legend>Dine-in service hours</legend>
          <label><span><input className="full-day-weather" type="checkbox" checked={!hours} disabled={busy}
            onChange={e => setDraft(current => ({ ...current, serviceHours: e.target.checked ? null : { start: 10, end: 22 } }))}/> Use the full day for weather</span></label>
          {hours && <><div className="pin-coordinates">{[['start','Opening hour (IST)',0,23], ['end','Closing hour (IST)',1,24]].map(([key,label,min,max]) =>
            <label key={key}>{label}<input type="number" min={min} max={max} required step="1" value={hours[key]} disabled={busy}
              onChange={e => setDraft({ ...draft, serviceHours: { ...hours, [key]: e.target.value } })}/></label>)}</div>
            <p>{validHours ? 'Use whole hours on the same day. Midnight at closing is 24.' : 'Closing hour must be later than opening hour.'}</p></>}
        </fieldset> : <p><strong>Dine-in service hours</strong> · {saved.serviceHours ? saved.serviceHours.start + ':00–' + saved.serviceHours.end + ':00 IST' : 'Full day for weather'}</p>}
        <small className="profile-weather-source">Weather data provided by <a href="https://openweathermap.org/" target="_blank" rel="noreferrer"><img src="/weather-credit.png" alt="OpenWeather"/></a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>)</small>
        {draft && <footer>
          <button className="profile-save" disabled={busy || locationPending || !validHours || !draft.name.trim() || !draft.businessName.trim()}>{busy ? 'Saving…' : 'Save changes'}</button>
          <button type="button" disabled={busy} onClick={() => { setDraft(null); setMessage(''); }}>Cancel</button>
        </footer>}
        {message && <p role="status">{message}</p>}
      </form>
    </section>
  );
}
