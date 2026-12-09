import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown, Minus, Plus, Square, Volume2 } from 'lucide-react';
import { DishHistory } from './DemandChart.jsx';
import { formatUnits } from './PrepFacts.jsx';

const art = new Set(['chapati', 'bhakri', 'shev-bhaji', 'jira-rice', 'bibdi-papad', 'nagali-papad', 'bharit']);
function dishArt(name) {
  const key = name.trim().toLowerCase().replace(/\s+/g, '-');
  return '/prep-dishes/' + (art.has(key) ? key : 'casserole') + '.webp';
}
const demand = dish => dish.median ?? dish.baseline;
function demandLabel(dish) {
  const amount = demand(dish);
  if (!Number.isFinite(amount)) return 'Estimate unavailable';
  if (amount > 0 && amount < 1) return 'Under 1 portion expected';
  const n = Math.round(amount);
  return 'About ' + n + (n === 1 ? ' portion' : ' portions') + ' expected';
}

export function ListenToPlan({ lines, demo, offered }) {
  const [language, setLanguage] = useState('en-IN');
  const [speaking, setSpeaking] = useState(false);
  const [message, setMessage] = useState('');
  const utterance = useRef(null);
  const synth = window.speechSynthesis;
  const hindi = language === 'hi-IN';
  const first = offered[0], last = offered.at(-1);
  const ranked = first && last && Number.isFinite(demand(last)) && demand(first) > demand(last);
  const sentences = [
    demo && (hindi ? 'यह जलगाँव का उदाहरण है।' : 'This is the Jalgaon sample plan.'),
    ranked && (hindi ? first.name + ' की बिक्री सबसे अधिक हो सकती है।' : first.name + ' is expected to sell most.'),
    ranked && (hindi ? last.name + ' की बिक्री सबसे कम हो सकती है।' : last.name + ' is expected to sell least.'),
    ...lines.map(([name, amount]) => hindi ? name + ' की ' + amount + ' सर्विंग तैयार करें।'
      : name + ', prepare ' + amount + (amount === 1 ? ' portion.' : ' portions.')),
  ].filter(Boolean);
  const script = sentences.join(' ');
  useEffect(() => {
    setSpeaking(false);
    setMessage('');
    return () => {
      if (utterance.current) {
        utterance.current = null;
        synth?.cancel();
      }
    };
  }, [script, synth]);
  if (!synth || !window.SpeechSynthesisUtterance || !lines.length) return null;
  function listen() {
    if (speaking) {
      utterance.current = null;
      synth.cancel();
      setSpeaking(false);
      return;
    }
    function read(index) {
      const speech = new SpeechSynthesisUtterance(sentences[index]);
      speech.lang = language;
      speech.rate = .9;
      speech.onend = () => {
        if (utterance.current !== speech) return;
        if (index + 1 < sentences.length) return read(index + 1);
        utterance.current = null;
        setSpeaking(false);
      };
      speech.onerror = () => {
        if (utterance.current !== speech) return;
        utterance.current = null;
        setSpeaking(false);
        setMessage('Audio unavailable. Check your device voice settings.');
      };
      utterance.current = speech;
      synth.speak(speech);
    }
    setMessage('');
    setSpeaking(true);
    read(0);
  }
  return <div className="prep-listen">
    <button type="button" onClick={listen}>{speaking ? <Square size={17}/> : <Volume2 size={19}/>}
      {speaking ? 'Stop' : 'Hear plan'}</button>
    <select aria-label="Spoken language" value={language} onChange={e => setLanguage(e.target.value)}>
      <option value="en-IN">English</option><option value="hi-IN" lang="hi">हिन्दी</option>
    </select>
    {message && <small role="status">{message}</small>}
  </div>;
}

export function ForecastHighlights({ offered, inspect }) {
  const known = offered.filter(d => Number.isFinite(demand(d)));
  if (!known.length) return <p>{offered.length ? 'Sales estimates are unavailable for this menu.' : 'All dishes are off the menu for this service.'}</p>;
  const first = known[0], last = known.at(-1);
  const different = demand(first) !== demand(last);
  const cards = different ? [first, last] : [first];
  return <div className="prep-highlights">{cards.map((dish, i) => {
    const tied = known.filter(d => demand(d) === demand(dish)).length > 1;
    const label = known.length === 1 ? 'Expected sales' : !different ? 'All dishes forecast alike'
      : (tied ? 'Joint ' : 'Likely ') + (i ? 'slowest seller' : 'bestseller');
    const Icon = i ? ArrowDownRight : ArrowUpRight;
    return <button type="button" className={'dish-poster ' + (i ? 'quiet' : 'busy')} key={dish.name}
      onClick={() => inspect(dish.name)} aria-label={label + ', ' + dish.name + '. Show dish details'}>
      <span className="poster-copy"><span className="poster-label"><Icon size={18}/>{label}</span>
        <strong>{dish.name}</strong><span className="poster-estimate">{demandLabel(dish)}</span></span>
      <img src={dishArt(dish.name)} alt=""/>
    </button>;
  })}</div>;
}

export function DishRow({ dish, off, expanded, onInspect, register, value, onChange, disabled, peak, rangeQualified }) {
  const { name } = dish;
  const amount = Number(value) || 0;
  const htmlId = React.useId();
  return <li className="cook-row">
    <div className="cook-main">
      <button type="button" ref={register} onClick={onInspect} aria-expanded={expanded} aria-controls={htmlId}
        aria-label={'Inspect forecast for ' + name} className="cook-name">
        <img src={dishArt(name)} alt="" loading="lazy"/>
        <span><strong>{name}</strong><small>{off ? 'Off menu' : demandLabel(dish)}</small>
          {!off && <i className="cook-bar" aria-hidden="true"><i style={{width: 100 * (demand(dish) || 0) / peak + '%'}}/></i>}
        </span><ChevronDown size={16} aria-hidden="true"/>
      </button>
      <div className="portion-stepper">
        <button type="button" aria-label={'Remove one portion of ' + name} disabled={disabled || off || amount <= 0}
          onClick={() => onChange(Math.max(0, amount - 1))}><Minus size={17}/></button>
        <input aria-label={'Batch portions for ' + name} type="number" inputMode="decimal" required min="0" max="10000" step=".25"
          disabled={disabled || off} value={off ? 0 : value ?? ''} onChange={e => onChange(e.target.value)}/>
        <button type="button" aria-label={'Add one portion of ' + name} disabled={disabled || off || amount >= 10000}
          onClick={() => onChange(Math.min(10000, amount + 1))}><Plus size={17}/></button>
      </div>
    </div>
    <div hidden={!expanded} id={htmlId} className="cook-history">
      {expanded && <><DishHistory dish={dish}/><small>{Number.isFinite(dish.high) && Number.isFinite(dish.low)
        ? (rangeQualified ? 'Forecast range' : 'Early estimate') + ' · ' + Math.floor(dish.low) + '–' + Math.ceil(dish.high) + ' portions'
        : 'Estimate based on recent weekdays'}</small></>}
    </div>
  </li>;
}
