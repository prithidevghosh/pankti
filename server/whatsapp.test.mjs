import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createHash } from 'node:crypto';
import { createApp } from './app.mjs';
import { testDatabase } from './test-database.mjs';
import { openStore } from './store.mjs';
import { processStaffMessage } from './services/staff-voice.mjs';
import { metaChannel } from './services/whatsapp-meta.mjs';

test('signed staff audio reaches the owning dashboard once across retries, with revocation enforced at commit', async (t) => {
  const { name, db } = await testDatabase(t);
  const audio = [],
    replies = [],
    repliesTo = [],
    enqueued = [];
  let failSend = false,
    onSpeech;
  const acknowledgements = [], receipts = [];
  const channel = {
    ready: true,
    phoneId: '1234',
    verifyToken: 'challenge-token',
    secret: 'test-secret',
    number: '',
    audio: async (media) => {
      audio.push(media);
      return { media };
    },
    reply: async (phone, id, text) => {
      if (text.startsWith('Got your voice note')) { acknowledgements.push(id); return 'ack.' + id; }
      if (failSend) {
        failSend = false;
        throw Error('temporary');
      }
      replies.push(text);
      repliesTo.push(phone);
      return 'reply.' + id;
    },
    receipt: async (phone, id, bill, pdf, caption) => {
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
      receipts.push(bill);
      replies.push(caption);
      repliesTo.push(phone);
      return 'receipt.' + id;
    },
  };
  const speech = async (file) => {
    await onSpeech?.();
    return file.media;
  };
  let dish;
  const understand = async (kind, msg, context) => {
    if (kind === 'staffSettlement') return { method: null };
    if (kind === 'inventoryLabels')
      return { labels: context.labels.map((l) => ({ ...l, category: 'grain' })) };
    const action = {
      1: 'order',
      2: 'vendor',
      3: 'inventory',
      4: 'sale',
      5: 'unclear',
      6: 'order',
      7: 'sale',
      8: 'sale',
      9: 'sale',
      10: 'vendor',
      11: 'sale',
      12: 'order',
    }[msg];
    if (kind === 'staffIntent')
      return {
        action,
        mode: action === 'inventory' ? 'receive' : null,
        method: action === 'sale' && msg !== '11' ? 'cash' : null,
        itemized: action === 'order' || ['7', '8', '9', '11'].includes(msg),
        amount: msg === '4' ? 18000 : null,
      };
    if (kind === 'order')
      return { lines: [{ item: dish, quantity: 2 }], question: null, payment: null };
    if (kind === 'vendor')
      return {
        entries: [{ kind: 'payment', amount: 25000, vendor: 'Market', note: '' }],
        recipientSource: 'named',
        editId: null,
      };
    if (kind === 'inventory')
      return { mode: 'receive', lines: [{ name: 'Rice', quantity: 2, unit: 'kg' }] };
    assert.fail(kind);
  };
  const { app, close } = await createApp({
    database: name,
    verify: async (token) => token,
    whatsapp: channel,
    dispatchWhatsApp: async (id) => enqueued.push(id),
  });
  const store = await openStore(name);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
    await store.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api';
  async function req(path, { owner = 'one', method = 'GET', body, status = 200 } = {}) {
    const r = await fetch(url + path, {
      method,
      headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result));
    return result;
  }
  await req('/workspace', { method: 'POST', body: { name: 'First', city: 'Pune' } });
  await req('/workspace', { owner: 'two', method: 'POST', body: { name: 'Second', city: 'Pune' } });
  const shop = (await req('/workspace')).restaurant.id;
  dish = (
    await req('/menu', {
      method: 'POST',
      body: [{ name: 'Thali', variant: '', category: 'Mains', price: 9000 }],
    })
  ).menu[0].id;
  const phone = '+919000001111',
    second = '+919000002222';
  for (const [number, n] of [
    [phone, 'Asha'],
    [second, 'Ravi'],
  ])
    await req('/staff', { method: 'POST', body: { phone: number, name: n }, status: 201 });
  await req('/staff', {
    owner: 'two',
    method: 'POST',
    body: { phone, name: 'Elsewhere' },
    status: 409,
  });
  assert.equal((await req('/staff')).staff.length, 2);
  const path = url + '/whatsapp/webhook';
  assert.equal(
    await (
      await fetch(path + '?hub.mode=subscribe&hub.verify_token=challenge-token&hub.challenge=test')
    ).text(),
    'test',
  );
  assert.equal(
    (await fetch(path + '?hub.mode=subscribe&hub.verify_token=bad&hub.challenge=test')).status,
    403,
  );
  async function hook(
    media,
    { sender = phone, id = 'wamid.' + media, number = '1234', signed = true, replyTo, text, button } = {},
  ) {
    const b = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: number },
                messages: [
                  {
                    id,
                    context: { id: replyTo },
                    ...(button ? { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: button } } } : text === undefined
                      ? { type: 'audio', audio: { id: media } }
                      : { type: 'text', text: { body: text } }),
                    from: sender.slice(1),
                    timestamp: String(Math.floor(Date.now() / 1000)),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const r = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256':
          'sha256=' +
          createHmac('sha256', signed ? channel.secret : 'wrong')
            .update(b)
            .digest('hex'),
      },
      body: b,
    });
    assert.equal(r.status, signed ? 200 : 403);
  }
  const work = (id) => processStaffMessage({ store, channel, speech, understand }, 'wamid.' + id);
  await hook('1', { signed: false });
  await hook('1', { number: '999' });
  await hook('1', { sender: '+919999999999' });
  assert.equal(enqueued.length, 0);
  assert.equal(audio.length, 0);
  for (const id of ['1', '2', '3', '4', '5', '7']) {
    await Promise.all([hook(id), hook(id)]);
    assert.equal(acknowledgements.filter(x => x === 'wamid.' + id).length, 1);
    await Promise.all([work(id), work(id)]);
    await work(id);
    await hook(id);
    await work(id);
  }
  assert.equal(audio.length, 6);
  const logged=await db.collection('voice_log').find({channel:'whatsapp'}).toArray();
  assert.equal(logged.length,6);
  assert.equal(new Set(logged.map(row=>row.attempt)).size,6);
  assert.ok(logged.every(row=>row.restaurant && row.member && row.transcript && row.status==='transcribed'));
  assert.equal(replies.length, 6);
  const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const analytics = await req('/analytics?date=' + date);
  assert.equal(analytics.orders, 2);
  assert.equal(analytics.revenue, 18000);
  assert.equal(analytics.paidCount, 1);
  assert.deepEqual(
    analytics.items.map((i) => i.name),
    ['Thali'],
  );
  assert.equal((await req('/inventory')).items[0].quantity, 2);
  assert.equal((await req('/vendors')).events[0].amount, 25000);
  assert.equal((await req('/staff')).activity.length, 4);
  assert.deepEqual((await req('/staff', { owner: 'two' })).activity, []);
  assert.equal((await req('/analytics?date=' + date, { owner: 'two' })).orders, 0);
  const review = (await req('/staff')).reviews[0];
  assert.equal(review._id, 'wamid.4');
  assert.match(review.summary, /180.*CASH/);
  assert.deepEqual((await req('/staff', { owner: 'two' })).reviews, []);
  await req('/staff/reviews/' + review._id + '/dismiss', {
    owner: 'two',
    method: 'POST',
    status: 404,
  });
  await hook('8', { replyTo: review._id });
  await hook('9', { replyTo: review._id });
  await Promise.all([work('8'), work('9')]);
  await work('8');
  await work('9');
  assert.equal((await req('/staff')).reviews.length, 0);
  assert.equal((await req('/analytics?date=' + date)).orders, 3);
  assert.equal((await req('/analytics?date=' + date)).revenue, 36000);
  await hook('10');
  await work('10');
  failSend = true;
  await work('10');
  await db
    .collection('whatsapp_inbox')
    .updateOne({ _id: 'wamid.10' }, { $set: { availableAt: new Date() } });
  await work('10');
  assert.equal((await req('/vendors')).events.length, 2);
  await hook('6', { sender: second });
  onSpeech = () => req('/staff/' + encodeURIComponent(second), { method: 'DELETE' });
  await work('6');
  onSpeech = null;
  assert.equal((await req('/analytics?date=' + date)).orders, 3);
  assert.equal(await store.whatsappPending('wamid.6'), null);
  await hook('6', { sender: second, id: 'after-removal' });
  assert.equal(await store.whatsappPending('after-removal'), null);
  assert.ok(repliesTo.every((p) => p === phone));
  const greeting = 'greeting';
  await hook(greeting, { text: 'hello', signed: false });
  await hook(greeting, { text: 'hello', sender: second });
  assert.equal(await work(greeting), false);
  const before = replies.length;
  const audioCount = audio.length;
  await Promise.all([hook(greeting, { text: 'heelo' }), hook(greeting, { text: 'heelo' })]);
  await Promise.all([work(greeting), work(greeting)]);
  await work(greeting);
  await hook(greeting, { text: 'heelo' });
  assert.equal(await work(greeting), false);
  assert.equal(replies.length, before + 1);
  assert.match(replies.at(-1), /send me a voice note/i);
  assert.match(replies.at(-1), /Two teas and one samosa/);
  assert.equal(repliesTo.at(-1), phone);
  assert.equal(audio.length, audioCount);
  await hook('11');
  await work('11');
  await work('11');
  const bill = receipts.at(-1);
  assert.equal(bill.paid, null);
  assert.equal((await req('/bills/' + bill.id)).bill.total, bill.total);
  const button = 'pay:' + bill.id + ':upi';
  await hook('wrong-member', { button, sender: second, replyTo: 'receipt.wamid.11' });
  assert.equal(await work('wrong-member'), false);
  await hook('pay', { button, replyTo: 'receipt.wamid.11' });
  await work('pay'); await work('pay');
  await hook('pay', { button, replyTo: 'receipt.wamid.11' });
  assert.equal(await work('pay'), false);
  let updated = (await req('/bills/' + bill.id)).bill;
  assert.equal(updated.method, 'upi');
  assert.equal(updated.movements.length, 1);
  await hook('12'); await work('12'); await work('12');
  await hook('ambiguous', { text: 'cash' }); await work('ambiguous'); await work('ambiguous');
  assert.match(replies.at(-1), /specific bill/);
  await hook('cash', { text: 'cash', replyTo: 'receipt.wamid.12' }); await work('cash'); await work('cash');
  updated = (await req('/bills/' + receipts.at(-1).id)).bill;
  assert.equal(updated.method, 'cash');
  assert.equal(updated.movements.length, 1);
  await hook('late-cash', { text: 'cash' });
  await work('late-cash'); await work('late-cash');
  assert.match(replies.at(-1), /already paid/);
  assert.equal((await req('/bills/' + receipts[0].id)).bill.paid, null);
  assert.ok(shop);
});

test('Meta transport retrieves scoped audio and rejects untrusted download hosts', async () => {
  const bytes = Buffer.from('fixture'),
    env = {
      WHATSAPP_PHONE_NUMBER_ID: '1234',
      WHATSAPP_ACCESS_TOKEN: 'test',
      WHATSAPP_APP_SECRET: 'secret',
      WHATSAPP_VERIFY_TOKEN: 'verify',
    };
  let bad = false;
  const calls = [];
  const meta = metaChannel(env, async (url, options) => {
    calls.push(String(url));
    assert.equal(options.redirect, 'error');
    if (String(url).includes('/890?'))
      return Response.json({
        mime_type: 'audio/ogg; codecs=opus',
        file_size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        url: bad ? 'https://example.org/private' : 'https://lookaside.fbsbx.com/media',
      });
    return new Response(bytes);
  });
  assert.equal((await meta.audio('890')).originalname, 'whatsapp.ogg');
  assert.ok(calls[0].endsWith('phone_number_id=1234'));
  bad = true;
  await assert.rejects(meta.audio('890'), /host/);
  assert.equal(calls.length, 3);
});

test('WhatsApp sends the PDF and bill-specific payment choices together and omits choices for paid bills', async () => {
  const sends = [];
  const meta = metaChannel({
    WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'test', WHATSAPP_APP_SECRET: 'test', WHATSAPP_VERIFY_TOKEN: 'test',
  }, async (url, options) => {
    if (url.endsWith('/media')) {
      assert.equal(options.body.get('file').type, 'application/pdf');
      return Response.json({ id: '123456' });
    }
    sends.push(JSON.parse(options.body));
    return Response.json({ messages: [{ id: 'wamid.reply' }] });
  });
  const bill = { id: 'test-bill', number: 3 };
  await meta.receipt('+919000001111', 'wamid.voice', bill, Buffer.from('%PDF'), 'Bill #0003');
  assert.equal(sends[0].context.message_id, 'wamid.voice');
  assert.equal(sends[0].interactive.header.document.filename, 'Pankti-Bill-0003.pdf');
  assert.deepEqual(sends[0].interactive.action.buttons.map(b => b.reply.id), ['pay:test-bill:cash', 'pay:test-bill:upi']);
  await meta.receipt('+919000001111', 'wamid.paid', { ...bill, paid: true }, Buffer.from('%PDF'), 'Paid');
  assert.equal(sends[1].document.id, '123456');
});

test('restock uses chat documents in an open recipient window and resolves approved template language outside it', async () => {
  const sends = [];
  const channel = metaChannel({ WHATSAPP_PHONE_NUMBER_ID:'123', WHATSAPP_ACCESS_TOKEN:'test',
    WHATSAPP_RESTOCK_OWNER_TEMPLATE:'evening_pdf' }, async (url, options) => {
    if (url.endsWith('/media')) return Response.json({ id:'pdf' });
    if (url.includes('/message_templates?')) return Response.json({data:[{name:'evening_pdf',language:'en_GB',status:'APPROVED'}]});
    sends.push(JSON.parse(options.body));
    return Response.json({messages:[{id:'wamid.test'}]});
  });
  const report = { token:'test', day:'2026-12-13', attempt:'a', businessAccountId:'12345' };
  for(const role of ['owner','vendor']) await channel.stockDocument(role,'+919000000001',{...report,replyWindowOpen:true},Buffer.from('PDF'));
  await channel.stockDocument('owner','+919000000001',report,Buffer.from('PDF'));
  assert.equal(sends[0].interactive.action.buttons[0].reply.id,'restock:test:approve');
  assert.equal(sends[1].type,'document');
  assert.equal(sends[2].template.language.code,'en_GB');
  await channel.stockDocument('owner','+919000000001',{...report,replyWindowOpen:true,orderable:false,
    lines:[{name:'Amchur',qty:null},{name:'Onion',qty:3}]},Buffer.from('PDF'));
  assert.equal(sends[3].interactive.header.type,'document');
  assert.match(sends[3].interactive.body.text,/1 ingredient needs a refill quantity \(Amchur\)/);
  assert.deepEqual(sends[3].interactive.action.buttons.map(b => b.reply), [
    {id:'restock:test:approve',title:'Approve order'}, {id:'restock:test:decline',title:'Decline'}
  ]);
});
