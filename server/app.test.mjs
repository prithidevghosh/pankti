import test from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase } from './test-database.mjs';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { createApp } from './app.mjs';

async function start(t, options = {}) {
  const application = await createApp({
    verify: async (token) => (['owner', 'other'].includes(token) ? token : null),
    database: options.database ?? (await testDatabase(t)).name,
    ...options,
  });
  const server = application.app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await application.close();
  });
  return async function call(path, { token = 'owner', method = 'GET', body, status = 200 } = {}) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      headers,
      method,
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };
}
const restaurant = { name: 'The Corner Counter', city: 'Kolkata' };
const samosa = { name: 'Samosa', category: 'Snacks', variant: '', price: 1900 };

test('voice order goes through billing, records payment once and appears in owner analytics', async (t) => {
  const { name: database, db } = await testDatabase(t);
  const call = await start(t, {
    database,
    speech: async (file, terms) => {
      assert.equal(file.mimetype, 'audio/mp4');
      return terms.length ? 'do samosa, nahi ek samosa' : 'restaurant details';
    },
    understand: async (task, transcript, context) => {
      if (task === 'onboarding') return { ...restaurant, question: null };
      if (task === 'menu') return { entries: [samosa], question: null };
      assert.equal(transcript, 'do samosa, nahi ek samosa');
      return { lines: [{ item: context.menu[0].id, quantity: 1 }], question: null, readyToBill: false };
    },
  });
  const record = (task) => {
    const data = new FormData();
    data.append('audio', new Blob(['local provider test input'], { type: 'audio/mp4' }), 'recording.m4a');
    return call('/voice/' + task, { method: 'POST', body: data });
  };
  await call('/workspace', { token: null, status: 401 });
  assert.equal((await call('/workspace')).restaurant, null);
  const { result: proposed } = await record('onboarding');
  const { restaurant: saved } = await call('/workspace', {
    method: 'POST',
    body: { name: proposed.name, city: proposed.city },
  });
  assert.equal(saved.name, restaurant.name);
  const { result: draftMenu } = await record('menu');
  const { menu } = await call('/menu', { method: 'POST', body: draftMenu.entries });
  assert.equal(menu[0].price, 1900);
  const { result: draft } = await record('order');
  assert.equal(await db.collection('voice_transcripts').countDocuments({ owner: 'owner' }), 3);
  assert.equal((await db.collection('voice_transcripts').findOne({ restaurant: saved.id, task: 'order' })).transcript, 'do samosa, nahi ek samosa');
  const logged=await db.collection('voice_log').findOne({restaurant:saved.id,task:'order'});
  assert.equal(logged.transcript,'do samosa, nahi ek samosa');
  assert.equal(logged.status,'transcribed');
  assert.equal(await db.collection('voice_log').countDocuments({owner:'owner'}),3);
  const body = { request: randomUUID(), basket: draft.lines };
  const { bill } = await call('/bills', { method: 'POST', status: 201, body });
  assert.equal(bill.lines[0].quantity, 1);
  assert.equal(bill.total, 1900);
  assert.equal((await call('/workspace')).pendingBill.id, bill.id);
  assert.equal((await call('/bills', { method: 'POST', status: 201, body })).bill.id, bill.id);
  assert.equal((await call('/analytics')).revenue, 0);
  const first = await call('/bills/' + bill.id + '/payment', { method: 'POST', body: { method: 'cash' } });
  const second = await call('/bills/' + bill.id + '/payment', { method: 'POST', body: { method: 'cash' } });
  assert.equal(first.bill.paid, second.bill.paid);
  await call('/bills/' + bill.id + '/payment', { method: 'POST', body: { method: 'upi' }, status: 409 });
  const stats = await call('/analytics');
  assert.equal(stats.revenue, 1900);
  assert.equal(stats.paidCount, 1);
  assert.equal(stats.orders, 1);
  assert.equal(stats.items[0].quantity, 1);
  const restarted = await start(t, { database });
  assert.equal((await restarted('/analytics')).revenue, 1900);
  await call('/workspace', { method: 'POST', body: { name: 'Other Counter', city: 'Pune' }, token: 'other' });
  const separate = await call('/analytics', { token: 'other' });
  assert.equal(separate.revenue, 0);
  await call('/bills/' + bill.id, { token: 'other', status: 404 });
});

test('detects a reusable UPI code on a photographed card and saves only the QR', async (t) => {
  const call = await start(t);
  await call('/workspace', { method: 'POST', body: restaurant });
  const payload = 'upi://pay?pa=counter%40upi&pn=The%20Counter';
  const qr = await QRCode.toBuffer(payload, { width: 250 });
  const card = await sharp({ create: { width: 480, height: 610, channels: 3, background: '#d4b985' } })
    .composite([{ input: qr, left: 100, top: 155 }])
    .jpeg()
    .toBuffer();
  const form = new FormData();
  form.append('photo', new Blob([card], { type: 'image/jpeg' }), 'card.jpg');
  const preview = await call('/qr/preview', { method: 'POST', body: form });
  assert.equal(preview.uri, payload);
  assert.equal(preview.payee, 'The Counter');
  assert.match(preview.image, /^data:image\/png;base64,/);
  await call('/qr', { method: 'PUT', body: { uri: preview.uri } });
  assert.equal((await call('/workspace')).restaurant.qr, preview.image);
});

test('editing an imported menu keeps its ID and fractional bills retain their original price', async (t) => {
  const call = await start(t, { scan: async () => [{ ...samosa, price: null }] });
  await call('/workspace', { method: 'POST', body: restaurant });
  const photo = new FormData();
  photo.append('photo', new Blob(['image']), 'menu.jpg');
  const scan = await call('/menu/scan', { method: 'POST', body: photo });
  assert.equal(scan.entries[0].price, null);
  const { menu } = await call('/menu', { method: 'POST', body: [{ ...scan.entries[0], price: 30001 }] });
  const item = menu[0].id;
  const { bill } = await call('/bills', {
    method: 'POST',
    status: 201,
    body: { request: randomUUID(), basket: [{ item, quantity: 0.5 }] },
  });
  assert.equal(bill.total, 15001);
  const updated = await call('/menu/' + item, {
    method: 'PUT',
    body: { ...samosa, name: 'Renamed samosa', price: 28000 },
  });
  await call('/bills', {
    method: 'POST',
    status: 409,
    body: { request: randomUUID(), basket: [{ item, quantity: 1 }], prices: { [item]: 30001 } },
  });
  assert.equal(updated.menu.length, 1);
  assert.equal(updated.menu[0].id, item);
  assert.equal((await call('/bills/' + bill.id)).bill.lines[0].price, 30001);
});

test('supplier orders, purchases, partial payments and balances post once and stay private', async (t) => {
  const call = await start(t);
  for (const token of ['owner', 'other'])
    await call('/workspace', { method: 'POST', token, body: restaurant });
  const entries = [
    ['order', 100000],
    ['purchase', 80000],
    ['payment', 30000],
  ].map(([kind, amount]) => ({ kind, amount, vendor: 'Mohan', note: 'Potatoes' }));
  const body = { request: randomUUID(), entries };
  await call('/vendors', { method: 'POST', body });
  const ledger = await call('/vendors', { method: 'POST', body });
  assert.equal(ledger.events.length, 3);
  assert.equal(ledger.balances[0].due, 50000);
  const adjustment = await call('/vendors', {
    method: 'POST',
    body: { request: randomUUID(), entries: [{ ...entries[0], kind: 'balance', amount: 25000 }] },
  });
  assert.equal(adjustment.balances[0].due, 25000);
  assert.deepEqual((await call('/vendors', { token: 'other' })).events, []);
});

test('vendor corrections preview and replay balances without double charging or overwriting concurrent edits', async (t) => {
  const call = await start(t);
  for (const token of ['owner', 'other'])
    await call('/workspace', { method: 'POST', token, body: restaurant });
  const { revision, events } = await call('/vendors', {
    method: 'POST',
    body: {
      request: randomUUID(),
      entries: [
        { vendor: 'Mohan', kind: 'purchase', amount: 80000, note: 'Potatoes' },
        { vendor: 'Mohan', kind: 'payment', amount: 30000, note: 'Cash' },
      ],
    },
  });
  const purchase = events.find((e) => e.kind === 'purchase');
  assert.equal(purchase.paid, 30000);
  const details = { vendor: 'Mohan Foods', note: 'Potatoes', amount: 90000, paid: 90000 };
  const path = '/vendors/' + purchase.id;
  const preview = await call(path + '/preview', { method: 'POST', body: { revision, details } });
  assert.deepEqual(preview.balances, [{ vendor: 'Mohan Foods', due: 0 }]);
  assert.equal((await call('/vendors')).balances[0].due, 50000);
  await call(path, { method: 'PUT', token: 'other', body: { revision, details }, status: 404 });
  const saved = await call(path, { method: 'PUT', body: { revision, details } });
  assert.equal(saved.events.find((e) => e.kind === 'payment').paid, 90000);
  await call(path, { method: 'PUT', body: { revision, details }, status: 409 });
  const reset = await call('/vendors', {
    method: 'POST',
    body: {
      request: randomUUID(),
      entries: [{ vendor: 'Mohan Foods', kind: 'balance', amount: 5000, note: 'Reconciled' }],
    },
  });
  const replay = await call(path, {
    method: 'PUT',
    body: { revision: reset.revision, details: { ...details, paid: 0 } },
  });
  assert.equal(replay.balances[0].due, 5000);
});

test('supplier invoice check compares a scoped upload and spoken delivery without posting a payable', async t => {
  const call = await start(t, {
    readInvoice: async () => ({vendor:'Dairy',number:'D12',lines:[{name:'Paneer',unit:'kg',quantity:10,ratePaise:32000}]}),
    speech: async ()=>'दस किलो ऑर्डर किया था, नौ किलो आया',
    understand: async ()=>({claims:[{line:0,name:'Paneer',ordered:{quantity:10,unit:'kg'},received:{quantity:9000,unit:'g'}}]}),
  });
  for (const token of ['owner','other']) await call('/workspace',{token,method:'POST',body:restaurant});
  const photo=new FormData();photo.append('bill',new Blob(['sample'],{type:'image/png'}),'invoice.png');
  const invoice=await call('/vendor-invoices',{method:'POST',body:photo});
  assert.equal((await call('/vendor-invoices',{method:'POST',body:photo}))._id,invoice._id);
  assert.equal((await call('/vendor-invoices',{token:'other'})).invoices.length,0);
  const audio=new FormData();audio.append('audio',new Blob(['speech'],{type:'audio/webm'}),'delivery.webm');audio.append('revision','0');
  const path='/vendor-invoices/'+invoice._id+'/check';
  await call(path,{method:'POST',body:audio,token:'other',status:404});
  const saved=await call(path,{method:'POST',body:audio});
  assert.equal(saved.check.rows[0].shortage,1);
  assert.equal(saved.check.rows[0].differencePaise,32000);
  assert.equal(saved.check.rows[0].orderDifference,0);
  assert.equal(saved.check.rows[0].status,'difference');
  await call(path,{method:'POST',body:audio,status:409});
  assert.deepEqual((await call('/vendor-invoices')).invoices[0].check,saved.check);
  assert.equal((await call('/vendors')).events.length,0);
});

test('overview speaks only server-rendered answers saved for the signed-in shop', async t => {
  const spoken = [];
  const {name:database,db}=await testDatabase(t);
  const call = await start(t, {
    database,
    speech:async()=>spoken[0],
    understand: async () => ({
      period:'selected', days:1, start:null, end:null, language:'en-IN', metrics:[],
      empty:'New Delhi', clarification:'The capital is New Delhi.',
    }),
    readAloud: async text => { spoken.push(text); return 'audio'; },
  });
  await call('/workspace',{method:'POST',body:restaurant,status:200});
  await call('/workspace',{token:'other',method:'POST',body:restaurant,status:200});
  const answer=await call('/overview/live/report',{method:'POST',body:{
    question:'What is the capital of India?',date:'2026-11-28',days:'7',
  }});
  assert.deepEqual(answer.facts,[]);
  assert.match(answer.text,/your Pankti/);
  assert.doesNotMatch(answer.text,/Delhi/);
  await call('/overview/live/say',{method:'POST',body:{text:'four',language:'en-IN'},status:404});
  const path='/overview/'+answer.voiceId+'/speech';
  await call(path,{token:'other',method:'POST',status:404});
  await call(path,{method:'POST',body:{text:'four'}});
  assert.deepEqual(spoken,[answer.text]);
  const pathPlayback='/overview/'+answer.id+'/playback';
  await call(pathPlayback,{token:'other',method:'POST',body:{stage:'finished'},status:404});
  await call(pathPlayback,{method:'POST',body:{stage:'finished'}});
  const {playback}=await db.collection('overview_questions').findOne({_id:answer.id});
  for(const stage of ['requested','generated','finished'])assert.ok(playback[stage] instanceof Date);
  const reply=await db.collection('voice_log').findOne({attempt:answer.id,speaker:'pankti'});
  assert.equal(reply.transcript,answer.text);
  assert.equal(reply.status,'generated');
  const audio=new FormData();
  audio.append('audio',new Blob(['echo'],{type:'audio/wav'}),'input.wav');
  audio.append('replyId',answer.id);
  await call('/overview/live/reply-input',{method:'POST',token:'other',body:audio,status:404});
  assert.deepEqual(await call('/overview/live/reply-input',{method:'POST',body:audio}),{addressed:false});
  assert.equal(await db.collection('overview_questions').countDocuments(),1);
});

test('a text-only voice language keeps its reply and follow-up context', async t=>{
  let previous;
  const call=await start(t,{
    speech:async(_file,_terms,options)=>{
      assert.equal(options.language,undefined);
      return {transcript:'آج کتنی فروخت ہوئی؟',language:'ur-IN'};
    },
    understand:async(_kind,_text,context)=>{
      previous=context.previousFacts;
      return {period:'today',days:1,start:null,end:null,language:'ur-IN',
        metrics:[{key:'billedSales',label:'فروخت'}],empty:'کوئی نہیں',clarification:null};
    },
  });
  await call('/workspace',{method:'POST',body:restaurant});
  const body=new FormData();
  body.append('audio',new Blob(['fixture'],{type:'audio/wav'}),'question.wav');
  body.append('date','2026-11-28');body.append('days','7');
  const first=await call('/overview/live/report',{method:'POST',body});
  assert.equal(first.language,'ur-IN');
  assert.match(first.text,/\p{Script=Arabic}/u);
  assert.equal(first.voiceId,null);
  body.append('previousId',first.id);
  await call('/overview/live/report',{method:'POST',body});
  assert.equal(previous[0].key,'billedSales');
  await call('/overview/'+first.id+'/speech',{method:'POST',status:422});
});

test('conversation payments commit once with their receipt and use the saved ledger balance', async t=>{
  let interpreted=0;
  const call=await start(t,{understand:async (task,transcript)=>{
    if(task==='overview') return {
      period:'today',days:1,start:null,end:null,language:'en-IN',metrics:[],empty:'none',clarification:null,scope:'shop',
      explicitBillNumber:transcript==='supplier'?null:1,
      action:{kind:transcript==='supplier'?'vendor':'billPayment',target:null},
    };
    if(task==='vendor') return {entries:[{kind:'payment',vendor:'Sonu',amount:20000,note:''}]};
    interpreted++;
    return {question:null,payment:{number:1,additional:1000,due:null,received:null,method:'cash'}};
  }});
  await call('/workspace',{method:'POST',body:restaurant});
  const {menu}=await call('/menu',{method:'POST',body:[samosa]});
  const {bill}=await call('/bills',{method:'POST',status:201,body:{request:randomUUID(),basket:[{item:menu[0].id,quantity:3}]}});
  const body={question:'instalment',turnId:randomUUID(),date:new Date().toISOString().slice(0,10),days:'7'};
  const report=body=>call('/overview/live/report',{method:'POST',body});
  const [a,b]=await Promise.all([report(body),report(body)]);
  assert.equal(a.text,b.text);assert.equal(a.id,b.id);
  assert.match(a.text,/₹47/);
  const paid=(await call('/bills/'+bill.id)).bill;
  assert.equal(paid.received,1000);assert.equal(paid.movements.length,1);
  const calls=interpreted;
  assert.equal((await report(body)).id,a.id);assert.equal(interpreted,calls);
  await call('/overview/live/report',{method:'POST',body:{...body,question:'different'},status:409});
  await call('/vendors',{method:'POST',body:{request:randomUUID(),entries:[{kind:'balance',vendor:'Sonu',amount:50000,note:''}]}});
  const supplier={...body,turnId:randomUUID(),question:'supplier'};
  const replies=await Promise.all([report(supplier),report(supplier)]);
  assert.match(replies[0].text,/₹300/);assert.equal(replies[0].text,replies[1].text);
  assert.equal((await call('/vendors')).events.length,2);
});

test('bill focus is scoped to the previous shop answer and an explicit number takes precedence',async t=>{
  const call=await start(t,{understand:async(task,text,context)=>{
    if(task==='order') return {payment:{number:context.resolvedBillNumber,method:'cash',additional:1000}};
    const plan={period:'today',days:1,start:null,end:null,language:'en-IN',metrics:[],empty:'none',clarification:null,scope:'shop'};
    if(text==='list') return {...plan,metrics:[{key:'orders',label:'Bills'}]};
    if(text==='balance') return {...plan,explicitBillNumber:2,action:{kind:'billBalance',target:null}};
    return {...plan,explicitBillNumber:text==='switch'?1:null,action:{kind:'billPayment',target:null}};
  }});
  await call('/workspace',{method:'POST',body:restaurant});
  const {menu}=await call('/menu',{method:'POST',body:[samosa]});
  const bills=[];
  for(let i=0;i<2;i++) bills.push((await call('/bills',{method:'POST',status:201,
    body:{request:randomUUID(),basket:[{item:menu[0].id,quantity:2}]}})).bill);
  const report=(question,previousId)=>call('/overview/live/report',{method:'POST',body:{
    date:new Date().toISOString().slice(0,10),days:'1',question,previousId,turnId:randomUUID()}});
  const list=await report('list');
  assert.deepEqual(list.billRefs.toSorted(),[1,2]);
  assert.ok(!(await report('instalment',list.id)).changed);
  const focus=await report('balance');
  assert.deepEqual(focus.billRefs,[2]);
  assert.deepEqual((await report('instalment',focus.id)).billRefs,[2]);
  assert.deepEqual((await report('switch',focus.id)).billRefs,[1]);
  assert.ok(!(await report('instalment')).changed);
  for(const bill of bills) assert.equal((await call('/bills/'+bill.id)).bill.received,1000);
});

test('prep replay keeps forecasts blind, decisions tenant-scoped and revealed sales immutable', async t => {
  const call = await start(t);
  await call('/prep', { token: null, status: 401 });
  await call('/prep', { status: 409 });
  for (const token of ['owner', 'other']) {
    await call('/workspace', { token, method: 'POST', body: restaurant });
  }
  const day = await call('/prep');
  assert.ok(day.dishes.length >= 2);
  assert.equal(day.plan, null);
  assert.equal(day.scorecard, null);
  assert.ok(day.dishes.every(dish => Object.keys(dish).length === 1 && dish.name));
  const portions = Object.fromEntries(day.dishes.map(({ name }) => [name, 4]));
  const updated = { ...portions, [day.dishes[0].name]: 2.25 };
  const save = (stage, values, status = 200) => call('/prep/plan', {
    method: 'POST', status, body: { date: day.date, stage, portions: values },
  });
  await call('/prep?date=2000-01-01', { status: 404 });
  await save('reveal', undefined, 409);
  await save('original', {}, 400);
  await save('original', { ...updated, [day.dishes[0].name]: -2 }, 400);
  const [first, retry] = await Promise.all([save('original', portions), save('original', portions)]);
  assert.deepEqual(first, retry);
  assert.ok(first.dishes.some(dish => Number.isFinite(dish.median)));
  assert.ok(first.dishes.every(dish => !('actual' in dish)));
  await save('original', updated, 409);
  assert.equal((await call('/prep', { token: 'other' })).plan, null);
  await save('revised', updated);
  await save('revised', updated);
  const revealed = await save('reveal');
  assert.deepEqual(revealed.plan.revised, updated);
  assert.ok(revealed.dishes.every(dish => Object.hasOwn(dish, 'actual')));
  assert.ok(revealed.scorecard.observations > 0);
  assert.deepEqual(await save('reveal'), revealed);
  await save('revised', portions, 409);
  assert.deepEqual(await call('/prep'), revealed);
  const next = await call('/prep?date=' + day.dates[1]);
  assert.equal(next.plan, null);
  const offMenu = next.dishes[0].name;
  const original = Object.fromEntries(next.dishes.map(({ name }) => [name, name === offMenu ? 0 : 4]));
  const service = { event: 'Local festival', excluded: [offMenu] };
  const scenario = await call('/prep/plan', {
    method: 'POST', body: { date: next.date, stage: 'original', portions: original, service },
  });
  assert.deepEqual(scenario.plan.service, service);
  await call('/prep/plan', {
    method: 'POST', status: 400,
    body: { date: next.date, stage: 'revised', portions: { ...original, [offMenu]: 5 } },
  });
});

test('Overview looks up cross-area records and applies a grounded stock count once', async t=>{
  const plan = {scope:'shop',period:'selected',days:1,start:null,end:null,language:'en-IN',metrics:[],empty:'None',clarification:null};
  const call=await start(t,{understand:async(task,text,ctx)=>{
    if(task==='overview')return {...plan,action:{kind:text==='count'?'workspaceEdit':'workspaceRead',target:text.includes('prep example')?'prepExample':null}};
    if(task==='inventoryLabels')return {labels:ctx.labels.map((l,index)=>({...l,index,category:'grain'}))};
    assert.equal(task,'workspaceStep');
    const step=(op,args={},message='Working')=>({op,args:JSON.stringify(args),text:message});
    assert.equal(Object.hasOwn(ctx.tools,'prepExample'),text.includes('prep example'));
    if(!ctx.observations.length)return step('inventory');
    if(text==='remaining'){
      if(ctx.observations.length===1) return step('changeStock',{body:{mode:'count'}});
      assert.ok(ctx.observations.at(-1).readOnlyRejection);
      return step('answer',{},'There would be 2 kg of rice left.');
    }
    if(text==='count')return step('changeStock',{body:{version:ctx.observations[0].result.version,mode:'count',lines:[{name:'Rice',unit:'kg',quantity:4}]}},'Recorded 4 kg of rice.');
    if(!ctx.observations[1])return step('vendors');
    if(!ctx.observations[2])return step('prepExample');
    assert.equal(ctx.observations[0].result.items.rows[0].quantity,4);
    assert.equal(ctx.observations[1].result.balances.rows[0].due,'₹500');
    assert.equal(ctx.observations[1].result.events.rows[0].amount,'₹500');
    assert.equal(ctx.observations[2].demo,true);
    return step('answer',{},'4 kg rice, ₹500 due. The prep example is available.');
  }});
  await call('/workspace',{method:'POST',body:restaurant});
  await call('/vendors',{method:'POST',body:{request:randomUUID(),entries:[{vendor:'Mohan',kind:'purchase',amount:50000,note:'Rice'}]}});
  const ask=(question,id=randomUUID())=>call('/overview/live/report',{method:'POST',body:{question,turnId:id,date:'2026-12-12',days:'1'}});
  const id=randomUUID();
  const [first,again]=await Promise.all([ask('count',id),ask('count',id)]);
  assert.deepEqual(first,again);
  assert.equal((await call('/inventory')).activity.length,1);
  assert.match((await ask('remaining')).text,/2 kg/);
  assert.equal((await call('/inventory')).items[0].quantity,4);
  assert.match((await ask('compare with the prep example')).text,/₹500/);
});

test('Overview confirms exact UPI and staff changes, scopes confirmations to their owner and consumes them once',async t=>{
  const plan={scope:'shop',period:'selected',days:1,start:null,end:null,language:'en-IN',metrics:[],empty:'None',clarification:null};
  const call=await start(t,{understand:async(task,text,ctx)=>{
    if(task==='overview')return {...plan,action:{kind:'workspaceEdit',target:null}};
    if(task==='workspaceConsent')return {decision:text==='yes'?'yes':'no',text:text==='yes'?'Saved.':'Cancelled.'};
    if(text==='bank')return {op:'setRecipient',args:JSON.stringify({body:{address:'corner@upi',payee:'Corner Counter'}}),text:'Save this change?'};
    if(text==='staff')return {op:'addStaff',args:JSON.stringify({body:{phone:'+919000006548',name:'Mira'}}),text:'Add Mira?'};
    return {op:'clarify',args:'{}',text:'Which change?'};
  }});
  await call('/workspace',{method:'POST',body:restaurant});
  await call('/workspace',{token:'other',method:'POST',body:{...restaurant,name:'Other'}});
  const ask=(question,previousId,options={})=>call('/overview/live/report',{method:'POST',body:{turnId:randomUUID(),date:'2026-12-12',days:'1',question,previousId},...options});
  const proposed=await ask('bank');
  assert.match(proposed.text,/corner@upi/);assert.equal(proposed.proposal,undefined);
  assert.equal((await call('/workspace')).restaurant.payee,null);
  assert.equal((await ask('yes',proposed.id,{token:'other'})).changed,undefined);
  await ask('no',proposed.id);
  await ask('yes',proposed.id,{status:409});
  const bank=await ask('bank');assert.equal((await ask('yes',bank.id)).changed,true);
  assert.equal((await call('/workspace')).restaurant.payee,'Corner Counter');
  const team=await ask('staff');assert.equal((await call('/staff')).staff.length,0);
  await ask('yes',team.id);await ask('yes',team.id,{status:409});
  assert.deepEqual((await call('/staff')).staff,[{phone:'+919000006548',name:'Mira'}]);
  assert.deepEqual((await call('/staff',{token:'other'})).staff,[]);
});

test('Overview receives the verified quantities on a supplier bill once and preserves other dish prep amounts', async t => {
  let invoiceId, next, dish;
  const {db,name:database} = await testDatabase(t);
  const call = await start(t, {database,
    readInvoice: async () => ({vendor:'Dairy',number:'D12',lines:[{name:'Paneer',unit:'kg',quantity:10,ratePaise:32000}]}),
    speech: async () => 'Nine kilos arrived.',
    understand: async (task,text,ctx) => {
      if(task==='overview')return {scope:'shop',period:'selected',days:1,start:null,end:null,language:'en-IN',metrics:[],empty:'None',clarification:null,action:{kind:'workspaceEdit',target:null}};
      if(task==='deliveryClaim')return {claims:[{line:0,name:'Paneer',ordered:{quantity:10,unit:'kg'},received:{quantity:9,unit:'kg'}}]};
      if(task==='inventoryLabels')return {labels:ctx.labels.map((l,index)=>({...l,index,category:'dairy'}))};
      assert.equal(task,'workspaceStep');
      if(text==='receive')return {op:'receiveInvoiceStock',args:JSON.stringify({params:{id:invoiceId}}),text:'Received the delivery.'};
      if(!ctx.observations.length)return {op:'prep',args:'{}',text:''};
      return {op:'savePrep',args:JSON.stringify({body:{portions:{[dish]:8}}}),text:'Saved eight portions.'};
    }
  });
  const {restaurant:shop}=await call('/workspace',{method:'POST',body:restaurant});
  const fixture=(await import('./prep-example.json',{with:{type:'json'}})).default;
  await db.collection('prep_forecasts').insertOne({...fixture,_id:{restaurant:shop.id,date:fixture.nextService.date},
    channel:'dine-in',version:'1'.repeat(64)});
  const ask=question=>call('/overview/live/report',{method:'POST',body:{question,turnId:randomUUID(),date:'2026-12-12',days:'1'}});
  const photo=new FormData();photo.append('bill',new Blob(['sample'],{type:'image/png'}),'invoice.png');
  invoiceId=(await call('/vendor-invoices',{method:'POST',body:photo}))._id;
  const audio=new FormData();audio.append('audio',new Blob(['speech'],{type:'audio/webm'}),'delivery.webm');audio.append('revision','0');
  await call('/vendor-invoices/'+invoiceId+'/check',{method:'POST',body:audio});
  assert.equal((await ask('receive')).changed,true);
  assert.equal((await ask('receive')).changed,undefined);
  const stock=await call('/inventory');
  assert.equal(stock.items[0].quantity,9);
  assert.equal(stock.activity.length,1);
  next=await call('/prep/next');
  const dishes=next.nextService.dishes;
  dish=dishes[0].name;
  const portions=Object.fromEntries(dishes.map(d=>[d.name,2]));
  const costs={[dishes[1].name]:1500};
  await call('/prep/next',{method:'PUT',body:{version:next.version,date:next.nextService.date,policy:'balanced',portions,costs}});
  const receipt=await ask('prep');
  assert.equal(receipt.changed,true);
  assert.ok(receipt.text.includes(next.nextService.date));
  assert.ok(receipt.text.includes(dish+' × 8'));
  const saved=(await call('/prep/next')).saved;
  assert.deepEqual(saved.portions,{...portions,[dish]:8});
  assert.deepEqual(saved.costs,costs);
});

test('Menu availability reads the owner’s daily switches for each portion', async t => {
  const call = await start(t);
  for (const token of ['owner', 'other']) {
    await call('/workspace', {token, method:'POST', body:restaurant});
  }
  const read = () => call('/menu/availability');
  assert.equal((await read()).total, 0);
  const {menu} = await call('/menu', {method:'POST', body:[
    {...samosa,variant:'Small'}, {...samosa,variant:'Large'},
  ]});
  const small = menu.find(item => item.variant === 'Small');
  await call('/menu/availability', {method:'PUT',body:[{item:small.id,available:false}]});
  const status = await read();
  assert.deepEqual(status.soldOut.map(item=>item.id), [small.id]);
  assert.deepEqual(status.available.map(item=>item.variant), ['Large']);
  assert.equal(status.total, 2);
  assert.equal(status.soldOutCount, 1);
  assert.equal(status.availableCount, 1);
  assert.equal((await call('/menu/availability', {token:'other'})).total, 0);
  await call('/menu/availability', {method:'PUT',body:[{item:small.id,available:true}]});
  assert.equal((await read()).soldOutCount, 0);
});

test('opening audio is checked before any conversation turn is saved',async t=>{
  const {name:database,db}=await testDatabase(t);
  let transcript='Oh.';
  const call=await start(t,{database,speech:async()=>({transcript,language:'en-IN'}),understand:async(task,text,ctx)=>{
    assert.equal(task,'openingInterruption');
    assert.ok(ctx.greeting.includes('Pankti'));
    return {addressed:text==='How much rice is left?'};
  }});
  await call('/workspace',{method:'POST',body:restaurant});
  const check=()=>{
    const body=new FormData();
    body.append('audio',new Blob(['fixture'],{type:'audio/wav'}),'opening.wav');
    body.append('language','en-IN');
    return call('/overview/live/opening-input',{method:'POST',body});
  };
  assert.deepEqual(await check(),{addressed:false});
  transcript='What would you like to check?';
  assert.deepEqual(await check(),{addressed:false});
  transcript='How much rice is left?';
  assert.deepEqual(await check(),{addressed:true,transcript,inputLanguage:'en-IN'});
  assert.equal(await db.collection('overview_questions').countDocuments(),0);
});

test('checking a conversational pause can wait, ignore chatter or accept either speaker without saving a turn',async t=>{
  const {name:database,db}=await testDatabase(t);
  let decision='waiting';
  const call=await start(t,{database,speech:async()=>({transcript:'question',language:'hi-IN'}),
    understand:async(task)=>{assert.equal(task,'conversationTurn');return {decision};}});
  const {restaurant:shop}=await call('/workspace',{method:'POST',body:restaurant});
  const attempt=randomUUID();
  await call('/overview/live/activity',{method:'POST',body:{attempt,stage:'micReady'}});
  const body=new FormData();
  body.append('attempt',attempt);
  body.append('audio',new Blob(['fixture'],{type:'audio/wav'}),'turn.wav');
  const check=()=>call('/overview/live/turn-input',{method:'POST',body});
  assert.deepEqual(await check(),{decision:'waiting'});
  decision='background';
  assert.deepEqual(await check(),{decision:'background'});
  decision='ready';
  assert.deepEqual(await check(),{decision:'ready',transcript:'question',inputLanguage:'hi-IN'});
  assert.equal(await db.collection('overview_questions').countDocuments(),0);
  const activity=db.collection('overview_voice_activity');
  let events=[];
  for(let i=0;i<50;i++){
    events=(await activity.findOne({_id:shop.id})).events;
    if(events.some(e=>e.stage==='ready'))break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.deepEqual(events.filter(e=>e.stage!=='checkingPause').map(e=>e.stage),['micReady','waiting','background','ready']);
  assert.deepEqual(events.filter(e=>e.transcript).map(e=>[e.attempt,e.transcript]),[[attempt,'question']]);
  for(let i=0;i<49;i++)await call('/overview/live/activity',{method:'POST',body:{attempt,stage:'speechDetected'}});
  assert.equal((await activity.findOne({_id:shop.id})).events.length,48);
  const checks=await db.collection('voice_log').find({restaurant:shop.id,attempt}).sort({createdAt:1}).toArray();
  assert.deepEqual(checks.map(row=>row.status),['waiting','background','ready']);
  assert.ok(checks.every(row=>row.transcript==='question' && row.inputLanguage==='hi-IN'));
  await call('/overview/live/activity',{method:'POST',token:null,status:401,body:{attempt,stage:'micReady'}});
});

test('the full question plan reads fresh stock for the authenticated shop',async t=>{
  const question='What is in the kitchen?';
  const call=await start(t,{speech:async()=>({transcript:question,language:'en-IN'}),understand:async (task,text,ctx)=>{
    if(task==='inventoryLabels')return {labels:ctx.labels.map((row,index)=>({...row,index,category:'grain'}))};
    if(task==='conversationTurn')return {decision:'ready',stockRead:'*'};
    assert.equal(task,'overview');
    return {scope:'shop',period:'today',days:1,start:null,end:null,language:'en-IN',metrics:[{key:'stockQuantity',label:'Stock'}],empty:'None',clarification:null};
  }});
  for(const token of ['owner','other'])await call('/workspace',{method:'POST',body:restaurant,token});
  const audio=new FormData();audio.append('audio',new Blob(['question'],{type:'audio/wav'}),'question.wav');
  const heard=await call('/overview/live/turn-input',{method:'POST',body:audio});
  const data={question:heard.transcript,inputLanguage:heard.inputLanguage,date:'2026-12-12',days:'1'};
  await call('/inventory/entries',{method:'POST',body:{request:randomUUID(),mode:'count',version:0,source:'manual',
    lines:[{name:'Rice',quantity:2,unit:'kg'},{name:'Oil',quantity:1,unit:'L'}]}});
  const answer=await call('/overview/live/report',{method:'POST',body:data});
  assert.match(answer.text,/Rice.*2 kilograms/i);assert.match(answer.text,/Oil.*1 lit(re|er)/i);
  const other=await call('/overview/live/report',{method:'POST',token:'other',body:{...data,stockRead:'*'}});
  assert.doesNotMatch(other.text,/Rice|Oil/);
});

test('overlap intent planning with pause detection and consume it only for the accepted shop turn',async t=>{
  const {name:database,db}=await testDatabase(t);
  let prepared=0,replanned=0;
  const plan=key=>({scope:'shop',period:'today',days:1,language:'hi-IN',metrics:[{key,label:key}],empty:'None',clarification:null,start:null,end:null});
  const question='आज का सेल्स कितना हुआ है?';
  const call=await start(t,{database,speech:async()=>({transcript:question,language:'hi-IN'}),
    planOverviewEarly:async task=>{assert.equal(task,'overview');prepared++;return plan('billedSales');},
    understand:async task=>{
      if(task==='conversationTurn')return {decision:'ready',stockRead:null};
      assert.equal(task,'overview');replanned++;return plan('billCount');
    }});
  for(const token of ['owner','other'])await call('/workspace',{method:'POST',body:restaurant,token});
  const id=randomUUID(),audio=new FormData();
  audio.append('audio',new Blob(['voice'],{type:'audio/wav'}),'question.wav');audio.append('attempt',id);
  await call('/overview/live/turn-input',{method:'POST',body:audio});
  assert.equal(await db.collection('overview_questions').countDocuments(),0);
  const body={turnId:id,question,inputLanguage:'hi-IN',date:'2026-12-12',days:'1'};
  const {menu}=await call('/menu',{method:'POST',body:[samosa]});
  await call('/bills',{method:'POST',status:201,body:{request:randomUUID(),basket:[{item:menu[0].id,quantity:2}]}});
  const answer=await call('/overview/live/report',{method:'POST',body});
  assert.equal(prepared,1);assert.equal(replanned,0);
  assert.equal(answer.facts[0].key,'billedSales');assert.match(answer.facts[0].value,/38/);
  // Same recognized question and context, after the ledger changed.
  await call('/bills',{method:'POST',status:201,body:{request:randomUUID(),basket:[{item:menu[0].id,quantity:1}]}});
  const repeat=randomUUID();audio.set('attempt',repeat);
  await call('/overview/live/turn-input',{method:'POST',body:audio});
  const refreshed=await call('/overview/live/report',{method:'POST',body:{...body,turnId:repeat}});
  assert.equal(prepared,1);assert.match(refreshed.facts[0].value,/57/);
  const second=randomUUID();audio.set('attempt',second);
  await call('/overview/live/turn-input',{method:'POST',body:audio});
  const foreign=await call('/overview/live/report',{method:'POST',token:'other',body:{...body,turnId:second}});
  assert.equal(foreign.facts[0].key,'billCount');
  const third=randomUUID();audio.set('attempt',third);
  await call('/overview/live/turn-input',{method:'POST',body:audio});
  const corrected=await call('/overview/live/report',{method:'POST',body:{...body,turnId:third,question:'कितने बिल बने?'}});
  assert.equal(corrected.facts[0].key,'billCount');
});

test('a read separated from later microphone audio cannot post a write after replanning',async t=>{
  const call=await start(t,{understand:async()=>({scope:'shop',period:'today',days:1,start:null,end:null,
    language:'en-IN',metrics:[],action:{kind:'workspaceEdit',target:null},empty:'None',clarification:null})});
  await call('/workspace',{method:'POST',body:restaurant});
  const before=await call('/inventory');
  await call('/overview/live/report',{method:'POST',status:409,body:{question:'Change the stock',
    splitRead:true,turnId:randomUUID(),date:'2026-12-12',days:'1'}});
  assert.equal((await call('/inventory')).version,before.version);
});
