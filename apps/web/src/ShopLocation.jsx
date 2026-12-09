import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Crosshair, LoaderCircle, MapPinned, Pencil } from 'lucide-react';
import { resolveIndiaRegion } from '../../../shared/resolve-india-region.mjs';
import './shop-location.css';

const emptyPin = { latitude: '', longitude: '' };
function validPin(pin) {
  return pin.latitude !== '' && pin.longitude !== '' &&
    Number.isFinite(Number(pin.latitude)) && Math.abs(Number(pin.latitude)) <= 90 &&
    Number.isFinite(Number(pin.longitude)) && Math.abs(Number(pin.longitude)) <= 180;
}

function pinMapUrl(pin) {
  return 'https://www.openstreetmap.org/?mlat=' + pin.latitude + '&mlon=' + pin.longitude + '#map=17/' + pin.latitude + '/' + pin.longitude;
}

function PinHeading({ pin, title, busy, description }) {
  return <div className="shop-pin-heading">
    <span className="shop-pin-icon" aria-hidden="true">{busy ? <LoaderCircle className="pin-spinner"/> : <MapPinned/>}</span>
    <div aria-live="polite"><strong>{title}</strong>
      {pin && <a href={pinMapUrl(pin)} target="_blank" rel="noreferrer">View shop pin on map <ArrowUpRight size={14}/></a>}
      {description && <p>{description}</p>}
    </div>
  </div>;
}

export function SavedShopLocation({ value }) {
  return <section className="shop-pin shop-pin-readout" aria-label="Shop location">
    <h3>Shop location</h3>
    <div className="shop-pin-card"><PinHeading pin={value} title={value?.region || 'Add your shop pin'}
      description={value ? '' : 'Choose Edit details to set your kitchen’s location.'}/></div>
  </section>;
}

export function ShopLocation({ value, onChange, onPending, disabled }) {
  const [manual, setManual] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; onPending(false); }, [onPending]);

  function close() {
    sequence.current++;
    setManual(null);
    setBusy('');
    setError('');
    onPending(false);
  }
  function edit() {
    sequence.current++;
    setManual(value || emptyPin);
    setBusy('');
    setError('');
    onPending(true);
  }

  async function applyPin(pin, id) {
    if (id !== sequence.current) return;
    const latitude = Number(pin.latitude), longitude = Number(pin.longitude);
    setBusy('Finding the state…');
    let region;
    try {
      region = await resolveIndiaRegion(latitude, longitude);
    } catch {
      if (id !== sequence.current) return;
      setError('The location map could not load. Try again.');
    }
    if (id !== sequence.current) return;
    if (!region) {
      if (region === null) setError('We couldn’t match this pin to an Indian state or union territory. Check the coordinates.');
      setManual(pin);
      setBusy('');
      return;
    }
    onChange({ latitude, longitude, region });
    close();
  }
  function locate() {
    const id = ++sequence.current;
    setManual(null);
    setError('');
    onPending(true);
    function unavailable(message) {
      if (id !== sequence.current) return;
      setBusy('');
      setError(message);
      setManual(value || emptyPin);
    }
    if (!navigator.geolocation) {
      unavailable('This browser can’t share a location. Enter the shop pin instead.');
      return;
    }
    setBusy('Finding your shop…');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      void applyPin({ latitude: Number(coords.latitude.toFixed(5)), longitude: Number(coords.longitude.toFixed(5)) }, id);
    }, failure => {
      unavailable(failure.code === 1 ? 'Location access is off. Allow it in your browser or enter the shop pin.' :
        'Your device could not find a pin. Try again or enter the shop coordinates.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  const settled = value && !manual && !busy;
  const title = busy || (manual ? 'Enter the shop pin' : value ? value.region : 'Pin your shop');

  return <fieldset className="shop-pin" disabled={disabled}>
    <legend>Shop location</legend>
    <div className={settled ? 'shop-pin-card pin-settled' : 'shop-pin-card'}>
      <PinHeading title={title} pin={settled ? value : null} busy={busy}
        description={!manual && !value && !busy ? 'Local weather and festival dates for your kitchen.' : ''}/>
      {error && <p className="shop-pin-error" role="alert">{error}</p>}
      {manual && <div className="shop-pin-fields">{[['latitude','Latitude',-90,90], ['longitude','Longitude',-180,180]].map(([key,label,min,max]) =>
        <label key={key}>{label}<input type="number" inputMode="decimal" min={min} max={max} step="any" disabled={Boolean(busy)}
          value={manual[key]} onChange={e => { setManual({ ...manual, [key]: e.target.value }); setError(''); }}/></label>)}
      </div>}
      <div className="shop-pin-actions">
        {manual && !busy && <button className="pin-primary" type="button" disabled={!validPin(manual)} onClick={() => {
          setError(''); void applyPin(manual, ++sequence.current);
        }}><Check size={16}/>Use this pin</button>}
        {!busy && !settled && <button type="button" className={manual ? 'pin-link' : 'pin-primary'} onClick={locate}>
          <Crosshair size={16}/>{manual ? 'Use device location' : 'Use my current location'}</button>}
        {busy || manual ? <button type="button" className="pin-link" onClick={close}>{value ? 'Cancel' : 'Add later'}</button> :
          <button type="button" className="pin-link" onClick={edit}>{settled && <Pencil size={14} aria-hidden="true"/>}{settled ? 'Change pin' : 'Enter coordinates'}</button>}
      </div>
    </div>
  </fieldset>;
}
