import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { impact, serviceImpact, swaadBenchmark } from './services/prep-impact.mjs';

test('Swaad figures reconcile to matched outlet and service rows in both reports',()=>{
  function rows(file,method) {
    const [header,...lines]=readFileSync(new URL('../forecast/reports/'+file,import.meta.url),'utf8').trim().split(/\r?\n/);
    return lines.map(line=>Object.fromEntries(line.split(',').map((v,i)=>[header.split(',')[i],v])))
      .filter(r=>r.outlet.startsWith('Swaad - ')&&(!method||r.method===method));
  }
  const habit=rows('2026-12-12-release/simple/prep.csv'),fc=rows('india-dish-research/production.csv','production typical');
  const result=swaadBenchmark();
  for(const outlet of result.outlets) for(const [source,served,surplus,key] of [[habit,'habitServed','habitSurplus','surplus'],[fc,'forecastServed','forecastSurplus','excess']]){
    const subset=source.filter(r=>r.outlet==='Swaad - '+outlet.outlet);
    assert.deepEqual(subset.map(r=>r.date).sort(),outlet.serviceDates);
    assert.equal(outlet[served],subset.reduce((s,r)=>s+Number(r.filled),0));
    assert.equal(outlet[surplus],subset.reduce((s,r)=>s+Number(r[key]),0));
  }
  const mapped=swaadBenchmark(679);
  assert.equal(mapped.through,'2026-12-10');
  assert.equal(mapped.outlets.find(o=>o.outlet==='Shahdara').serviceDates[0],'2026-11-12');
  assert.equal(Math.round(result.netPaise),7014952);
  assert.equal(Number(result.kg.toFixed(1)),333.6);
  assert.ok(impact(0,1,34700).netPaise<0);
});
test('future impact can show a loss and skips missing observations',()=>{
 const history=Array.from({length:14},(_,i)=>({date:'2026-12-'+String(i+1).padStart(2,'0'),portions:2}));
 const result=serviceImpact({date:'2026-12-21',asOf:'2026-12-14',dishes:[{itemId:'a',pointEstimate:0,history}]},new Map([['a',34700]]));
 assert.equal(result.days,2);assert.equal(result.fewerServed,2);assert.equal(result.kg,0);assert.ok(result.netPaise<0);
});
