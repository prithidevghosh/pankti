import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { testDatabase } from './test-database.mjs';
import { createApp } from './app.mjs';
import { nightlyRestock, stockSnapshot } from './services/nightly-restock.mjs';
import { metaChannel } from './services/whatsapp-meta.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

const owner = '+919000000001',
  vendor = '+919000000002',
  item = 'a'.repeat(64);
const batch = {
  house: {
    portions: 5,
    lines: [{ mode: 'track', stockItem: item, unit: 'g', quantity: 800, name: 'Paneer' }],
  },
};
const menu = [{ _id: 'dish', name: 'Paneer fry', variant: '', soldOutDay: '2026-12-12', recipe: batch }];
test('sales and recipes size purchases, with recorded usage, deliveries and comparable pantry items as fallbacks', () => {
  const base = { _id: item, name: 'Paneer', quantity: 0, unit: 'kg' };
  const other = { ...base, _id:'other', name:'Other' };
  const snap = (pantry, history = {}) => stockSnapshot({ _id:'shop' }, pantry, menu, '2026-12-12', history);
  assert.equal(snap([base]).lines[0].qty, 0.8);
  assert.equal(snap([base], {portions:new Map([['dish',10]])}).lines[0].qty, 1.6);
  assert.equal(snap([other], {usage:new Map([['other',2]])}).lines[0].qty, 2);
  assert.equal(snap([other], {receipts:new Map([['other',3]])}).lines[0].qty, 3);
  const mixed = snap([other, base]);
  assert.deepEqual(mixed.unestimated,['Other']);
  assert.equal(mixed.orderable,true);
  assert.deepEqual(mixed.affected,['Paneer fry']);
  const peers = [2,4,9].map(n => ({ ...base, _id:String(n), quantity:5, threshold:n, category:'dairy' }));
  const estimated = snap([...peers,{...other, category:'dairy'}]);
  assert.equal(estimated.lines[0].qty,4);
  assert.match(estimated.lines[0].basis,/Provisional/);
  assert.equal(snap([...peers,{...other,category:'dairy',unit:'L'}]).orderable,false);
  assert.equal(snap([{ ...base, quantity: 3 }]).lines.length, 0);
});

test('nightly job, signed owner approval, supplier document, redeliveries and decline', async (t) => {
  const { name, db } = await testDatabase(t),
    messages = [],
    files = [];
  const channel = metaChannel(
    {
      WHATSAPP_PHONE_NUMBER_ID: '123',
      WHATSAPP_APP_SECRET: 'secret',
      WHATSAPP_VERIFY_TOKEN: 'verify',
      WHATSAPP_ACCESS_TOKEN: 'test',
      WHATSAPP_RESTOCK_OWNER_TEMPLATE: 'review',
      WHATSAPP_RESTOCK_VENDOR_TEMPLATE: 'purchase',
    },
    async (url, options) => {
      if (url.endsWith('?fields=id')) return Response.json({ id: '123' });
      if (url.endsWith('/media')) {
        const pdf = options.body.get('file');
        files.push(pdf.name);
        assert.equal(
          Buffer.from(await pdf.arrayBuffer())
            .subarray(0, 5)
            .toString(),
          '%PDF-',
        );
        return Response.json({ id: 'media.' + files.length });
      }
      messages.push(JSON.parse(options.body));
      return Response.json({ messages: [{ id: 'wamid.' + messages.length }] });
    },
  );
  const service = nightlyRestock(db, channel);
  const { app, close } = await createApp({ database: name, verify: async (s) => s, whatsapp: channel });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
  });
  const root = 'http://127.0.0.1:' + server.address().port + '/api';
  async function api(path, method = 'GET', body) {
    const r = await fetch(root + path, {
      method,
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.ok(r.ok, await r.clone().text());
    return r.json();
  }
  const webhook = async (value, signed = true) => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        { changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123' }, ...value } }] },
      ],
    });
    return fetch(root + '/whatsapp/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signed
          ? 'sha256=' + createHmac('sha256', 'secret').update(body).digest('hex')
          : 'invalid',
      },
      body,
    });
  };
  await db
    .collection('restaurants')
    .insertOne({
      _id: 'shop',
      owner: 'owner',
      name: 'Test Kitchen',
      city: 'Delhi',
      qr: null,
      payee: null,
    });
  await db.collection('phone_accounts').insertOne({ _id: owner, uid: 'owner', disabled: false });
  await db
    .collection('inventory_items')
    .insertOne({ _id: item, restaurant: 'shop', unit: 'kg', name: 'Paneer', quantity: 0 });
  await db
    .collection('menu')
    .insertOne({
      ...menu[0],
      _id: 'dish',
      restaurant: 'shop',
      label_key: 'paneer',
      category: 'Main',
      price: 18000,
    });
  await api('/profile/restock', 'PUT', {
    enabled: true,
    vendorConsent: true,
    vendor: { name: 'Market', phone: vendor },
  });

  const now = new Date(),
    day = indiaDay(+now),
    at = new Date(day + 'T22:00:00+05:30');
  assert.equal((await service.run(new Date(+at - 1))).due, false);
  assert.equal(messages.length, 0);
  await Promise.all([service.run(at), service.run(at)]);
  assert.equal(messages.length, 1);
  const [review] = messages;
  assert.equal(review.to, owner.slice(1));
  assert.equal(review.template.name, 'review');
  assert.equal(review.template.components[0].parameters[0].document.id, 'media.1');
  const buttons = review.template.components.slice(1).map((c) => c.parameters[0].payload);
  const click = (payload, phone = owner, signed = true) =>
    webhook(
      {
        messages: [
          {
            from: phone.slice(1),
            timestamp: String(Math.floor(Date.now() / 1000)),
            id: 'click',
            type: 'button',
            button: { payload, text:payload.endsWith('approve') ? 'Approve order' : 'Decline' },
          },
        ],
      },
      signed,
    );
  assert.equal((await click(buttons[0], owner, false)).status, 403);
  assert.equal(await db.collection('whatsapp_reply_windows').countDocuments(), 0);
  await click(buttons[0], vendor);
  assert.equal(messages.length, 1);
  await Promise.all([click(buttons[0]), click(buttons[0])]);
  const orders = messages.filter((m) => m.type === 'document' && m.to === vendor.slice(1));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].to, vendor.slice(1));
  assert.deepEqual(files, ['Pankti-Stock-' + day + '.pdf', 'Pankti-PO-' + day + '.pdf']);
  assert.equal((await api('/inventory/restock')).last.state, 'ordered');
  const supplierId = 'wamid.' + (messages.indexOf(orders[0]) + 1);
  const statusCallback = await webhook({
    statuses: [
      {
        id: supplierId,
        status: 'delivered', timestamp: '1797134583',
        biz_opaque_callback_data: orders[0].biz_opaque_callback_data,
        recipient_id: vendor.slice(1),
      },
    ],
  });
  assert.equal(statusCallback.status,200,await statusCallback.text());
  const { last } = await api('/inventory/restock');
  assert.equal(last.vendorDelivery, 'delivered');
  assert.equal(last.vendorTimes.delivered, new Date(1797134583000).toISOString());
  assert.equal(last.ownerContent.template, 'review');
  assert.equal(last.vendorContent.text, orders[0].document.caption);
  assert.equal(last.replyText, 'Approve order');
  assert.equal(last.decision, 'approve');
  assert.equal(last.supplierSuffix, vendor.slice(-4));
  const documentUrl = root + '/inventory/restock/documents/' + day + '/' + last.token + '/vendor';
  const po = await fetch(documentUrl, {headers:{Authorization:'Bearer owner'}});
  assert.equal(po.status,200);
  assert.equal(Buffer.from(await po.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
  assert.notEqual((await fetch(documentUrl)).status,200);
  const receipt = {id:supplierId, biz_opaque_callback_data:orders[0].biz_opaque_callback_data, recipient_id:vendor.slice(1)};
  await service.delivery({...receipt,status:'read',timestamp:'1797134590'});
  await service.delivery({...receipt,status:'sent',timestamp:'1797134579'});
  const completed = (await service.settings('shop')).last;
  assert.equal(completed.vendorDelivery,'read');
  assert.equal(+completed.vendorTimes.sent,1797134579000);
  const next = new Date(+at + 86400000);
  await db.collection('whatsapp_reply_windows').updateMany({}, { $set: { expiresAt: new Date(0) } });
  await service.run(next);
  const decline = messages.at(-1).template.components[2].parameters[0].payload;
  await click(decline);
  await click(decline.replace('decline', 'approve'));
  assert.equal((await api('/inventory/restock')).last.state, 'declined');
  assert.equal(messages.filter((m) => m.type === 'document' && m.to === vendor.slice(1)).length, 1);
  await service.run(new Date(+next + 86400000));
  const approve = messages.at(-1).interactive.action.buttons[0].reply.id;
  await db.collection('inventory_items').updateOne({ _id: item }, { $set: { quantity: 3 } });
  await click(approve);
  assert.equal((await api('/inventory/restock')).last.state, 'stale');
  await service.run(new Date(+next + 2 * 86400000));
  assert.equal((await api('/inventory/restock')).last.state, 'clear');
  assert.equal(messages.filter((m) => m.type === 'document' && m.to === vendor.slice(1)).length, 1);
  assert.equal(await db.collection('bills').countDocuments({}), 0);
  assert.equal(await db.collection('vendor_events').countDocuments({}), 0);
  const hello = { messages: [{ from: owner.slice(1), id: 'owner-hello', timestamp: String(Math.floor(Date.now()/1000)),
    type: 'text', text: { body: 'hello' } }] };
  await webhook(hello);
  await webhook(hello);
  const greetings = messages.filter(m => m.context?.message_id === 'owner-hello');
  assert.equal(greetings.length, 1);
  assert.match(greetings[0].text.body, /owner WhatsApp is connected/);

});

test('sample documents reach their intended role and sample receipts cannot change live orders', async (t) => {
  const { db } = await testDatabase(t);
  const sent = [];
  const { readFile } = await import('node:fs/promises');
  const channel = metaChannel({ WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'test' }, async (url, options) => {
    if (url.endsWith('/media')) {
      const file = options.body.get('file');
      assert.equal(file.type, 'application/pdf');
      const role = file.name === 'SAMPLE-Stock-Review.pdf' ? 'owner' : 'vendor';
      const approved = await readFile(new URL('../apps/web/public/whatsapp/' + role + '-sample.pdf', import.meta.url));
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), approved);
      return Response.json({ id: role });
    }
    sent.push(JSON.parse(options.body));
    return Response.json({ messages: [{ id: 'wamid.sample' }] });
  });
  const svc = nightlyRestock(db, channel);
  for (const [role, phone] of [['owner', owner], ['vendor', vendor]]) {
    const reference = crypto.randomUUID();
    const pdf = await readFile(new URL('../apps/web/public/whatsapp/' + role + '-sample.pdf', import.meta.url));
    await channel.sampleDocument(role, phone, pdf, reference);
    const msg = sent.at(-1);
    assert.equal(msg.type, 'document');
    assert.equal(msg.document.id, role);
    assert.equal(msg.to, phone.slice(1));
    assert.match(msg.document.caption, /sample/i);
    const samples = db.collection('restock_sample_sends');
    await samples.insertOne({ _id: reference, phone, rank: 0 });
    const status = { biz_opaque_callback_data: msg.biz_opaque_callback_data, recipient_id: phone.slice(1), id: 'wamid.sample' };
    await svc.delivery({ ...status, status: 'delivered', recipient_id: '123' });
    assert.equal((await samples.findOne({ _id: reference })).rank, 0);
    await svc.delivery({ ...status, status: 'failed', errors: [{ code: 131047 }] });
    assert.equal((await samples.findOne({ _id: reference })).providerCode, 131047);
    await svc.delivery({ ...status, status: 'delivered' });
    await svc.delivery({ ...status, status: 'sent' });
    assert.equal((await samples.findOne({ _id: reference })).delivery, 'delivered');
  }
  assert.equal(await db.collection('restock_reports').countDocuments(), 0);
});

test('Profile distinguishes missing template names from an expired sender token', async () => {
  const config = { WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'test',
    WHATSAPP_APP_SECRET: 'test', WHATSAPP_VERIFY_TOKEN: 'test', WHATSAPP_RESTOCK_OWNER_TEMPLATE: 'owner' };
  let calls = 0;
  const expired = async () => {
    calls++;
    return Response.json({ error: { code: 190, error_subcode: 463 } }, { status: 401 });
  };
  assert.match(await metaChannel(config, expired).restockNotice(), /template name for the supplier purchase order/);
  assert.equal(calls, 0);
  config.WHATSAPP_RESTOCK_VENDOR_TEMPLATE = 'vendor';
  const channel = metaChannel(config, expired);
  const results = await Promise.all([channel.restockNotice(), channel.restockNotice()]);
  assert.ok(results.every(text => text.includes('access token has expired')));
  assert.equal(calls, 1);
  assert.equal(await metaChannel(config, async () => Response.json({ id: '123' })).restockNotice(), null);
});

test('manual checks refresh shortages, preserve approval and share the nightly report', async (t) => {
  const { db } = await testDatabase(t);
  const messages = [];
  const service = nightlyRestock(db, { ready: true, stockReady: true, stockDocument: async (role, phone, report) => {
    messages.push({role, phone, token: report.token});
    return 'wamid.' + messages.length;
  } });
  const today = indiaDay(Date.now());
  const morning = new Date(today + 'T08:00:00+05:30');
  const evening = new Date(today + 'T22:00:00+05:30');
  await db.collection('restaurants').insertOne({ _id: 'shop', owner: 'owner', name: 'Test Kitchen', city: 'Delhi', qr: null, payee: null });
  await db.collection('phone_accounts').insertOne({ _id: owner, uid: 'owner', disabled: false });
  await assert.rejects(service.checkNow('shop', morning), /consenting WhatsApp supplier/);
  const config = { enabled: false, vendorConsent: true, vendor: { name: 'Market', phone: vendor } };
  await service.configure('shop', config);
  await service.checkNow('shop', morning);
  assert.equal((await service.settings('shop')).last.state, 'clear');
  assert.equal(messages.length, 0);
  await db.collection('inventory_items').insertOne({ _id: item, restaurant: 'shop', name: 'Onion', unit: 'kg', quantity: 0, threshold: 3 });
  await Promise.all([service.checkNow('shop', morning), service.checkNow('shop', morning)]);
  assert.deepEqual(messages.map(m => m.role), ['owner']);
  await service.configure('shop', { ...config, enabled: true });
  await db.collection('inventory_items').updateOne({ _id: item }, { $set: { threshold: 4 } });
  await Promise.all([service.run(evening), service.checkNow('shop', evening)]);
  assert.deepEqual(messages.map(m => m.role), ['owner', 'owner']);
  await service.decide(messages[0].token, owner, 'approve', evening);
  assert.equal(messages.length, 2);
  await service.run(evening);
  await service.checkNow('shop', evening);
  assert.equal(messages.length, 2);
  await service.decide(messages[1].token, owner, 'approve', evening);
  await service.checkNow('shop', evening);
  assert.deepEqual(messages.map(m => m.role), ['owner', 'owner', 'vendor']);
  assert.equal(await db.collection('restock_reports').countDocuments(), 1);
});
