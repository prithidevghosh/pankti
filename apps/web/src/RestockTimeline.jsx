import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, CheckCheck, ChevronRight, FileText, MessageCircle, PackageCheck, Reply, RotateCcw, Pause } from 'lucide-react';

const clock = new Intl.DateTimeFormat('en-IN', {timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'});
const stateLabels = {
  clear:'No shortages', owner_queued:'Review queued', owner_sending:'Sending owner review',
  review:'Awaiting owner decision', stale:'Stock changed since the review',
  declined:'Owner declined the order', approved:'Purchase order queued', vendor_sending:'Sending purchase order',
  ordered:'WhatsApp accepted the purchase order', owner_failed:'Owner review couldn’t be sent',
  vendor_failed:'Supplier order couldn’t be sent', owner_uncertain:'Owner delivery unconfirmed',
  vendor_uncertain:'Supplier delivery unconfirmed',
};
export function reviewHeadline(last) {
  if (last.state === 'ordered' && last.vendorDelivery === 'read') return 'Supplier read the purchase order';
  if (last.state === 'ordered' && last.vendorDelivery === 'delivered') return 'Purchase order delivered to supplier';
  return stateLabels[last.state] || 'Checking delivery status';
}
function clockTime(value) {
  return value ? clock.format(new Date(value)) : '';
}

function dispatchStep(last, role) {
  const owner = role === 'owner';
  const doc = last[role + 'Document'];
  const receipt = last[role + 'Delivery'];
  const times = last[role + 'Times'] || {};
  const content = last[role + 'Content'];
  const accepted = last[role + 'AcceptedAt'];
  const failed = receipt === 'failed' || last.state === role + '_failed';
  const sending = last.state === role + '_sending' || last.state === (owner ? 'owner_queued' : 'approved');
  const status = failed ? 'Failed' : ({read:'Read', delivered:'Delivered', sent:'Sent'})[receipt]
    || (last.state === role + '_uncertain' ? 'Unconfirmed' : doc ? 'Accepted' : sending ? 'Sending' : last.state === 'declined' ? 'Skipped' : 'Pending');
  const recipient = owner ? 'Owner' : last.supplierName || 'Supplier';
  const suffix = owner ? last.ownerSuffix : last.supplierSuffix;
  const milestones = [
    ['Accepted', accepted], ['Sent', times.sent], ['Delivered', times.delivered], ['Read', times.read], ['Failed', times.failed],
  ].filter(([, time]) => time);
  return {
    role, name:owner ? 'Stock review' : 'Purchase order', Icon:owner ? MessageCircle : PackageCheck,
    recipient, suffix, status, at:times[receipt] || accepted, milestones,
    text:doc ? content?.text : null, template:doc && content?.template,
    empty:doc ? 'The message text was not recorded.' : failed ? 'WhatsApp reported a delivery failure.' : sending ? 'Pankti is sending the document.' : status === 'Unconfirmed' ? 'WhatsApp has not confirmed delivery.' : owner ? 'The review has not been sent.' : last.state === 'declined' ? 'The owner declined this purchase.' : 'The purchase order is sent after owner approval.',
    reference:!owner && doc && last.poReference,
    link:doc && '/api/inventory/restock/documents/' + last.day + '/' + last.token + '/' + role,
  };
}
function decisionStep(last) {
  const decision = last.decision || (last.state === 'declined' ? 'decline' : last.decidedAt && last.state !== 'stale' ? 'approve' : null);
  const status = decision === 'approve' ? 'Approved' : decision === 'decline' ? 'Declined' : 'Pending';
  return {role:'decision',name:'Owner reply',Icon:Reply,recipient:'Owner',suffix:last.ownerSuffix,
    status, at:last.decidedAt, text:last.replyText,
    empty:last.state === 'stale' ? 'Stock changed. A fresh review is needed.' : decision === 'approve' ? 'The owner approved the quantities for purchase.' : decision === 'decline' ? 'The owner declined the proposed order.' : 'Waiting for the owner to approve or decline.',
    milestones:last.decidedAt ? [['Decision recorded',last.decidedAt]] : [],
  };
}
export function RestockTimeline({last}) {
  const [picked, select] = useState(null);
  const [playing, play] = useState(false);
  const refs = useRef([]);
  const id = useId();
  const steps = [dispatchStep(last,'owner'), decisionStep(last), dispatchStep(last,'vendor')];
  const latest = last.vendorDocument || /^(vendor_|ordered$|approved$)/.test(last.state) ? 2
    : last.decidedAt || last.state === 'declined' ? 1 : 0;
  const selected = picked ?? latest;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (selected >= latest) { play(false); select(null); }
      else select(selected + 1);
    }, 2400);
    return () => clearTimeout(timer);
  }, [playing, selected, latest]);
  if (last.state === 'clear') return null;

  function choose(index) { play(false); select(index); }
  function keydown(e, i) {
    const next = { ArrowRight:(i+1)%3, ArrowDown:(i+1)%3, ArrowLeft:(i+2)%3, ArrowUp:(i+2)%3, Home:0, End:2 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    choose(next);
    refs.current[next]?.focus();
  }
  return <div className="dispatch-book" data-playing={playing}>
    <div className="dispatch-index">
      <div className="dispatch-index-head"><strong>WhatsApp activity</strong>
        {latest > 0 && <button type="button" className="dispatch-replay" onClick={() => {
          if (playing) play(false); else { select(0); play(true); }
        }}>{playing ? <Pause size={13}/> : <RotateCcw size={13}/>} {playing ? 'Pause' : 'Replay'}</button>}
      </div>
      <div className="dispatch-tabs" role="tablist" aria-label="Restock activity" style={{'--station':selected}}>
        {steps.map(({role,name,status,at,Icon},i) => <button key={role} type="button" role="tab"
          id={id+'-tab-'+i} aria-controls={id+'-panel-'+i} aria-selected={i===selected} tabIndex={i===selected ? 0 : -1}
          ref={el => {refs.current[i]=el;}} onClick={() => choose(i)} onKeyDown={e=>keydown(e,i)}>
          <Icon size={19} strokeWidth={1.6} aria-hidden="true"/>
          <span><strong>{name}</strong><small>{status}{at && <time dateTime={at}>{clockTime(at)}</time>}</small></span>
          <ChevronRight className="dispatch-pointer" size={15} aria-hidden="true"/>
        </button>)}
      </div>
    </div>
    <div className="dispatch-desk">
      {steps.map((step,i) => <article key={step.role} className="dispatch-slip" role="tabpanel"
        id={id+'-panel-'+i} aria-labelledby={id+'-tab-'+i} aria-hidden={i!==selected} tabIndex={i===selected ? 0 : -1}>
        <header><span>{step.role === 'decision' ? 'From' : 'To'} {step.recipient}{step.suffix && <> · •••• {step.suffix}</>}</span>
          <span className="dispatch-stamp" data-status={step.status}>{step.status === 'Read' && <CheckCheck size={13}/>} {step.status}</span></header>
        <h4>{step.role === 'owner' ? 'Stock requisition' : step.role === 'vendor' ? 'Purchase order' : 'Owner’s reply'}</h4>
        {step.text ? <blockquote>{step.text}</blockquote> : <p>{step.template ? 'WhatsApp template · '+step.template : step.empty}</p>}
        {step.link && <a className="dispatch-pdf" href={step.link} onClick={()=>play(false)} target="_blank" rel="noreferrer"
          aria-label={step.role === 'owner' ? 'Open stock review PDF' : 'Open purchase order PDF'}>
          <FileText size={21}/><span><strong>{step.reference || 'Stock review'}</strong><small>PDF · {last.lines.length} {last.lines.length === 1 ? 'ingredient' : 'ingredients'}</small></span><ArrowUpRight size={17}/>
        </a>}
        {!!step.milestones.length && <footer aria-label="Message times in India">
          {step.milestones.map(([label,time])=><span key={label}>{label}<time dateTime={time}>{clockTime(time)} IST</time></span>)}
          {last.receiptTimeSource === 'database' && step.role !== 'decision' && <small>Times recorded by Pankti</small>}
        </footer>}
      </article>)}
    </div>
  </div>;
}
