import React from 'react';
import { formatDate } from './PrepFacts.jsx';

const signed = new Intl.NumberFormat('en-IN',{signDisplay:'exceptZero',maximumFractionDigits:1});
const rupees = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',signDisplay:'exceptZero',maximumFractionDigits:0});
function SavingsRow({label,result}) {
  return <tr><th scope="row">{label}</th><td>{signed.format(result.kg)} kg</td><td>{rupees.format(result.netPaise/100)}</td></tr>;
}
export function PrepSavings({savings, date}) {
  const estimate=savings?.estimate, cumulative=savings?.benchmark;
  return <section className="prep-impact" aria-label="Food and money savings">
    <h2>Estimated savings</h2>
    {(estimate || cumulative) && <table><thead><tr><th>Service</th><th>Food waste avoided</th><th>Net money saved</th></tr></thead>
      <tbody>{estimate && <SavingsRow label={formatDate(date)} result={estimate}/>}
      {cumulative && <SavingsRow label={'35 outlet services through ' + formatDate(cumulative.through)} result={cumulative}/>}</tbody></table>}
    {!estimate && <p>There are too few matching sales or prices for a service estimate.</p>}
    <details><summary>How savings are calculated</summary>
      {estimate && <p>The service estimate compares predicted dish sales with the buffered seven-sale average, using {estimate.days} matching weekday services. It uses the original forecast before kitchen edits.</p>}
      <p>Each surplus portion counts as 300 g. Ingredient cost is 32% of {savings?.priceBasis ?? 'the portion price'}. Net savings deduct the margin on fewer portions served. Negative amounts mean more surplus or less money saved.</p>
      {cumulative && <p>Across the 35 outlet services, the usual plan served {cumulative.habitServed} portions with {cumulative.habitSurplus.toLocaleString('en-IN')} extra. The forecast served {cumulative.forecastServed} with {cumulative.forecastSurplus} extra. The {cumulative.fewerServed} fewer portions served are included in net savings.</p>}
    </details>
  </section>;
}
