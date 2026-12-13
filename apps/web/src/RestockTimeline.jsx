import React from 'react';
import { CheckCheck, FileText, MessageCircle, Send, CornerDownRight } from 'lucide-react';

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
function Time({value}) {
  if (!value) return null;
  return <time dateTime={value} title={new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}) + ' IST'}>{clock.format(new Date(value))} IST</time>;
}
function MessageStep({last,role}) {
  const owner = role === 'owner', current = last[role+'Delivery'], doc = last[role+'Document'];
  const content = last[role+'Content'], times = last[role+'Times'] || {};
  const failed = current === 'failed' || last.state === role+'_failed';
  const active = [role+'_sending',owner ? 'owner_queued' : 'approved'].includes(last.state);
  const uncertain = last.state === role+'_uncertain';
  const status = failed ? 'Delivery failed' : ({read:'Read',delivered:'Delivered',sent:'Sent'})[current]
    || (doc ? 'Accepted by WhatsApp' : uncertain ? 'Delivery unconfirmed' : active ? 'Sending…' : last.state === 'declined' ? 'Skipped' : 'Waiting');
  const suffix = owner ? last.ownerSuffix : last.supplierSuffix;
  const recipient = (owner ? 'Owner' : last.supplierName || 'Supplier') + (suffix ? ' · •••• ' + suffix : '');
  const Icon = owner ? MessageCircle : Send;
  const statusAt = times[current] || (!current && doc ? last[role+'AcceptedAt'] : null);
  return <li className="restock-stop" data-stage={failed ? 'failed' : active ? 'active' : doc ? 'done' : 'waiting'}>
    <span className="restock-stop-icon"><Icon size={18} aria-hidden="true"/></span>
    <h4>{owner ? 'Stock review' : 'Supplier purchase order'}</h4>
    <div className="restock-recipient">{recipient}</div>
    <div className="restock-receipt" key={status}>{current === 'read' && <CheckCheck size={16} aria-hidden="true"/>}{status}<Time value={statusAt}/></div>
    {times.delivered && current === 'read' && <small className="restock-arrived">Delivered <Time value={times.delivered}/></small>}
    {doc && <>
      {content?.text ? <blockquote>{content.text}</blockquote>
        : content?.template ? <p>Message template · {content.template} ({content.language})</p>
        : <p>Message text was not recorded.</p>}
      {!owner && last.poReference && <small className="restock-po-ref">{last.poReference} · {last.lines.length} {last.lines.length === 1 ? 'ingredient' : 'ingredients'}</small>}
      <a className="restock-document" target="_blank" rel="noreferrer" href={'/api/inventory/restock/documents/'+last.day+'/'+last.token+'/'+role}>
        <FileText size={16} aria-hidden="true"/>{owner ? 'Open stock review PDF' : 'Open purchase order PDF'}
      </a>
    </>}
  </li>;
}
export function RestockTimeline({last}) {
  if (last.state === 'clear') return null;
  const decision = last.decision || (last.state === 'declined' ? 'decline' : last.decidedAt && last.state !== 'stale' ? 'approve' : null);
  const waiting = last.state === 'review';
  return <><ol className="restock-trail" aria-label="WhatsApp activity">
    <MessageStep role="owner" last={last}/>
    <li className="restock-stop" data-stage={decision ? 'done' : waiting ? 'active' : 'waiting'}>
      <span className="restock-stop-icon"><CornerDownRight size={18} aria-hidden="true"/></span>
      <h4>Owner reply</h4>
      <div className="restock-receipt" key={decision || 'pending'}>{decision ? decision === 'approve' ? 'Approved' : 'Declined' : waiting ? 'Awaiting reply' : 'No decision recorded'} <Time value={last.decidedAt}/></div>
      {last.replyText && <blockquote>{last.replyText}</blockquote>}
      {last.state === 'stale' && <p>The stock changed. A fresh review is needed.</p>}
    </li>
    <MessageStep role="vendor" last={last}/>
  </ol>{last.receiptTimeSource === 'database' && <small className="restock-arrived">Delivery and read times show when Pankti recorded each receipt.</small>}</>;
}
