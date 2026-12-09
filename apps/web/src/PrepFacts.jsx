import React from 'react';

const serviceDate = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});
export const formatDate = date => serviceDate.format(new Date(date + 'T12:00:00+05:30'));
export const formatUnits = value => Number.isFinite(value) ? Number(value.toFixed(2)).toLocaleString('en-IN') : '—';

export function Scorecard({ scores }) {
  if (!scores || !scores.observations) return null;
  const { days, observations, baselineMae, chronosMae, topDays, baselineTop, chronosTop, coverage, zeroMae, zeroRows } = scores;
  return <details className="prep-scorecard"><summary>Forecast accuracy across {days} held-out days</summary>
    <p>Average portion error across {observations} dish-days with sales records and both forecasts. Bestseller counts use the same eligible dishes. Lower portion error is better.</p>
    <table><thead><tr><th>Forecast</th><th>Portion error</th><th>Correct bestseller</th></tr></thead>
      <tbody>{[['Weekday baseline', baselineMae, baselineTop], ['Chronos-2', chronosMae, chronosTop]].map(([name, mae, hits]) =>
        <tr key={name}><th>{name}</th><td>{formatUnits(mae)}</td><td>{topDays ? hits + ' / ' + topDays : '—'}</td></tr>)}
        {Number.isFinite(zeroMae) && <tr><th>Always zero</th><td>{formatUnits(zeroMae)}</td><td>—</td></tr>}</tbody>
    </table>
    {Number.isInteger(scores.chronosBottom) && <p>Among the tracked dishes, the predicted slowest seller was one of the actual lowest sellers on {scores.chronosBottom} of {topDays} recorded services. Ties count.</p>}
    {Number.isFinite(scores.weekdayOnly?.chronosMae) && <p>With weekday alone, Chronos-2 averaged {formatUnits(scores.weekdayOnly.chronosMae)} portions of error. With the available service context it averaged {formatUnits(chronosMae)}.</p>}
    {Number.isFinite(coverage) && <p>The range targeted 80% coverage and included recorded sales {Number((coverage * 100).toFixed(1))}% of the time.</p>}
    {Number.isFinite(zeroRows) && <p>{zeroRows} of {observations} scored dish-days had zero recorded portions.</p>}
    {scores.portionScenario && <>
      <h3>If the kitchen prepared the forecast quantity</h3>
      <p>Estimated portions above and below recorded sales across the scored dishes and dates.</p>
      <table><thead><tr><th>Prep scenario</th><th>Excess portions</th><th>Portions short</th></tr></thead>
        <tbody>{[['Weekday baseline', scores.portionScenario.baseline], ['Chronos-2', scores.portionScenario.chronos]].map(([name, result]) =>
          <tr key={name}><th>{name}</th><td>{formatUnits(result.excess)}</td><td>{formatUnits(result.shortfall)}</td></tr>)}</tbody>
      </table>
    </>}
  </details>;
}
