import React, { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin } from 'lucide-react';
import { indiaRegions } from '../../../shared/india-regions.mjs';
import './shop-location.css';

export function ShopLocation({ value, onChange, onPending, disabled }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);

  function open() {
    setDraft(value || { latitude: '', longitude: '', region: '' });
    setNote('');
    onPending(true);
  }
  function close() {
    sequence.current++;
    setBusy(false);
    setDraft(null);
    setNote('');
    onPending(false);
  }
  function locate() {
    open();
    const id = ++sequence.current;
    if (!navigator.geolocation) {
      setNote('Enter the coordinates of your shop below.');
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(position => {
      if (id !== sequence.current) return;
      setBusy(false);
      const { latitude, longitude } = position.coords;
      setDraft(previous => ({ ...previous, latitude: latitude.toFixed(5), longitude: longitude.toFixed(5) }));
      setNote('Review the pin and choose the state or union territory where your shop operates.');
    }, () => {
      if (id !== sequence.current) return;
      setBusy(false);
      setNote('Location unavailable. Enter your shop coordinates or add the location later in Profile.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  const lat = Number(draft?.latitude), lon = Number(draft?.longitude);
  const hasPin = draft && draft.latitude !== '' && draft.longitude !== '' &&
    Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180;
  const valid = hasPin && indiaRegions.includes(draft?.region);
  function confirm() {
    if (!valid || busy) return;
    onChange({ latitude: lat, longitude: lon, region: draft.region });
    close();
  }
  return <fieldset className="shop-location" disabled={disabled}>
    <legend><MapPin size={16} aria-hidden="true"/>Shop location</legend>
    {!draft && <><p>{value ? value.region + ' · ' + value.latitude + ', ' + value.longitude :
      'Use the shop’s location for local weather and festival dates.'}</p>
      <div className="location-actions"><button type="button" onClick={locate}><LocateFixed size={15}/> Use my current location</button>
        <button type="button" onClick={open}>{value ? 'Edit coordinates' : 'Enter coordinates'}</button></div></>}
    {draft && <>
      {note && <p role="status">{note}</p>}
      {busy && <p role="status">Locating your device…</p>}
      <div className="pin-coordinates">{[['latitude','Latitude',-90,90], ['longitude','Longitude',-180,180]].map(([key,label,min,max]) =>
        <label key={key}>{label}<input type="number" inputMode="decimal" min={min} max={max} step="any" disabled={busy}
          value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })}/></label>)}</div>
      <label>State or union territory<select disabled={busy} value={draft.region} onChange={e => setDraft({ ...draft, region: e.target.value })}>
        <option value="">Choose region</option>{indiaRegions.map(region => <option key={region}>{region}</option>)}</select></label>
      {hasPin && <a target="_blank" rel="noreferrer" href={'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=16/' + lat + '/' + lon}>Review shop pin on map ↗</a>}
      <div className="location-actions"><button type="button" disabled={!valid || busy} onClick={confirm}>Confirm shop location</button>
        <button type="button" onClick={close}>{value ? 'Cancel location change' : 'Add later'}</button></div>
    </>}
  </fieldset>;
}
