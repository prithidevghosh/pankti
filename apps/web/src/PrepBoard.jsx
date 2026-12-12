import React, { useEffect, useRef } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown, Minus, Plus } from 'lucide-react';
import { DishHistory } from './DemandChart.jsx';
import { formatUnits } from './PrepFacts.jsx';

const art = new Set(['chapati', 'bhakri', 'shev-bhaji', 'jira-rice', 'bibdi-papad', 'nagali-papad', 'bharit']);
export function dishArt(name) {
  const key = name.trim().toLowerCase().replace(/\s+/g, '-');
  return '/prep-dishes/' + (art.has(key) ? key : 'casserole') + '.webp';
}
export const typicalDemand = dish => dish.pointEstimate ?? dish.median ?? dish.baseline;
function demandLabel(dish) {
  const amount = typicalDemand(dish);
  if (!Number.isFinite(amount)) return 'Estimate unavailable';
  if (amount > 0 && amount < 1) return 'Usually under 1 portion';
  const n = Math.round(amount);
  return 'About ' + n + (n === 1 ? ' portion' : ' portions') + ' on a typical day';
}

export function ForecastHighlights({ offered, inspect }) {
  const known = offered.filter(d => Number.isFinite(typicalDemand(d)));
  if (!known.length) return <p>{offered.length ? 'Sales estimates are unavailable for this menu.' : 'All dishes are off the menu for this service.'}</p>;
  const first = known[0], last = known.at(-1);
  const different = typicalDemand(first) !== typicalDemand(last);
  const cards = different ? [first, last] : [first];
  return <div className="prep-highlights">{cards.map((dish, i) => {
    const tiedCount = known.filter(d => typicalDemand(d) === typicalDemand(dish)).length;
    const label = known.length === 1 ? 'Typical sales' : !different ? 'All dishes forecast alike'
      : (tiedCount > 1 ? 'Joint ' : 'Likely ') + (i ? 'slowest seller' : 'bestseller');
    const Icon = i ? ArrowDownRight : ArrowUpRight;
    return <button type="button" className={'dish-poster ' + (i ? 'quiet' : 'busy')} key={dish.name}
      onClick={() => inspect(dish.name)} aria-label={label + ', ' + dish.name + '. Show dish details'}>
      <span className="poster-copy"><span className="poster-label"><Icon size={18}/>{label}</span>
        <strong>{dish.name}</strong><span className="poster-estimate">{demandLabel(dish)}{different && tiedCount > 1 && ` · ${tiedCount} dishes tied`}</span></span>
      <img src={dishArt(dish.name)} alt=""/>
    </button>;
  })}</div>;
}

function PortionStepper({ name, value, disabled, onChange }) {
  const amount = Number(value) || 0;
  const count = useRef(null);
  const timer = useRef(null);
  const repeated = useRef(false);
  const motion = useRef(null);
  function stop() {
    clearTimeout(timer.current);
    timer.current = null;
  }
  useEffect(() => {
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
    };
  }, [disabled]);

  function step(current, direction, startingValue) {
    const next = Math.min(10000, Math.max(0, current + direction));
    if (current === next) return next;
    onChange(next, startingValue);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      motion.current?.cancel();
      motion.current = count.current?.animate?.([
        { transform: 'translateY(' + direction * 5 + 'px)', opacity: .55 },
        { transform: 'translateY(0)', opacity: 1 },
      ], { duration: 155, easing: 'ease-out' });
    }
    return next;
  }
  function button(direction) {
    const adding = direction > 0;
    const Icon = adding ? Plus : Minus;
    return <button type="button" className={adding ? 'portion-add' : 'portion-remove'}
      aria-label={(adding ? 'Add' : 'Remove') + ' one portion of ' + name}
      disabled={disabled || (adding ? amount >= 10000 : amount <= 0)}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        stop();
        repeated.current = false;
        let current = amount;
        const repeat = () => {
          repeated.current = true;
          current = step(current, direction, value);
          if (current > 0 && current < 10000) timer.current = setTimeout(repeat, 180);
        };
        timer.current = setTimeout(repeat, 480);
      }}
      onPointerLeave={stop} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onBlur={stop}
      onPointerMove={event => {
        if (!timer.current) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) stop();
      }}
      onContextMenu={event => event.preventDefault()}
      onClick={event => {
        stop();
        if (!event.detail || !repeated.current) step(amount, direction, value);
        repeated.current = false;
      }}><Icon aria-hidden="true" size={18} strokeWidth={2.5}/></button>;
  }
  return <div className="portion-stepper" role="group" aria-label={'Portions to cook for ' + name}>
    {button(-1)}
    <input ref={count} aria-label={'Batch portions for ' + name} type="number" inputMode="decimal"
      required min="0" max="10000" step=".25" disabled={disabled} value={value ?? ''}
      onChange={e => onChange(e.target.value, value)}/>
    {button(1)}
  </div>;
}

export function DishRow({ dish, off, expanded, onInspect, register, value, onChange, disabled, peak, rangeQualified }) {
  const { name } = dish;
  const htmlId = React.useId();
  return <li className="cook-row">
    <div className="cook-main">
      <button type="button" ref={register} onClick={onInspect} aria-expanded={expanded} aria-controls={htmlId}
        aria-label={'Inspect forecast for ' + name} className="cook-name">
        <span className="cook-dish"><img src={dishArt(name)} alt="" loading="lazy"/><strong>{name}</strong><ChevronDown size={15} aria-hidden="true"/></span>
        <span className="cook-estimate"><small>{off ? 'Off menu' : demandLabel(dish)}</small>
          {!off && <i className="cook-bar" aria-hidden="true"><i style={{width: 100 * (typicalDemand(dish) || 0) / peak + '%'}}/></i>}
        </span>
      </button>
      <PortionStepper name={name} value={off ? 0 : value} disabled={disabled || off} onChange={onChange}/>
    </div>
    <div hidden={!expanded} id={htmlId} className="cook-history">
      {expanded && <><DishHistory dish={dish}/>{Number.isFinite(dish.expectedPortions) && <small>Estimated average demand · {formatUnits(dish.expectedPortions)} portions per service</small>}<small>{Number.isFinite(dish.high) && Number.isFinite(dish.low)
        ? (rangeQualified ? 'Forecast range' : 'Early estimate') + ' · ' + Math.floor(dish.low) + '–' + Math.ceil(dish.high) + ' portions'
        : 'Estimate based on recent weekdays'}</small></>}
    </div>
  </li>;
}
