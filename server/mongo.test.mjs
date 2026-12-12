import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './test-database.mjs';
import { openStore } from './store.mjs';
import { ensureSchema } from './db/schema.mjs';

test('version 1 bills can upgrade when Atlas denies validator changes', async (t) => {
  const { db } = await testDatabase(t);
  const [{ options }] = await db.listCollections({ name: 'bills' }).toArray();
  const { validator } = options;
  const properties = validator.$jsonSchema.properties;
  delete properties.received;
  delete properties.paymentRevision;
  delete properties.movements;
  delete properties.lines.items.properties.note;
  await db.collection('bills').drop();
  await db.createCollection('bills', { validator });
  await db.collection('phrases').drop();
  await db.collection('schema_versions').deleteMany({ _id: { $gte: 2 } });

  const bills = db.collection('bills');
  const receipt = {
    _id: 'legacy-bill', restaurant: 'counter', number: 1, request: randomUUID(),
    created: '2026-11-27T10:00:00.000Z', total: 1500, paid: null, method: null,
    lines: [{ item: 'tea', name: 'Tea', variant: '', price: 1500, quantity: 1 }],
  };
  await bills.insertOne(receipt);

  // Exercise the actual migration on hosted MongoDB. Simulate the Atlas
  // permission error locally so this path stays covered without credentials.
  const restrictedDb = {
    collection: db.collection.bind(db),
    createCollection: db.createCollection.bind(db),
    command: async (command) => {
      assert.equal(command.collMod, 'bills');
      throw Object.assign(new Error('user is not allowed to do action [collMod] on [database.bills]'), {
        code: 8000,
        codeName: 'AtlasError',
      });
    },
  };
  await ensureSchema(process.env.MONGODB_URI?.startsWith('mongodb+srv://') ? db : restrictedDb);

  assert.deepEqual(await bills.findOne({ _id: receipt._id }), receipt);
  assert.ok(await db.collection('schema_versions').findOne({ _id: 2 }));
  assert.ok(await bills.indexExists('restaurant_1_movements.at_1'));
  assert.ok(await db.collection('phrases').indexExists('restaurant_1_key_1'));
  await bills.updateOne({ _id: receipt._id }, { $set: { received: 1000, 'lines.0.note': 'Less sugar' } });
  await assert.rejects(bills.updateOne({ _id: receipt._id }, { $set: { 'lines.0.quantity': 0.1 } }), { code: 121 });
});

test('concurrent duplicate bills share one number and malformed documents are rejected', async (t) => {
  const { name, db } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const restaurant = await store.createRestaurant('owner', 'Counter', 'Mumbai');
  const [item] = await store.saveMenu(restaurant.id, [
    { name: 'Tea', category: 'Drinks', variant: '', price: 1500 },
  ]);
  const request = randomUUID(),
    basket = [{ item: item.id, quantity: 0.5 }];
  const results = await Promise.all(
    Array.from({ length: 6 }, () => store.createBill(restaurant.id, request, basket)),
  );
  assert.equal(new Set(results.map((b) => b.id)).size, 1);
  assert.equal(results[0].total, 750);
  const second = await store.createBill(restaurant.id, randomUUID(), basket);
  assert.equal(second.number, 2);
  await assert.rejects(
    db.collection('bills').updateOne({ _id: second.id }, { $set: { 'lines.0.quantity': 0.1 } }),
    { code: 121 },
  );
});

test('photo imports skip matches across pages and concurrent uploads while protecting changed prices', async (t) => {
  const { name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const restaurant = await store.createRestaurant('owner', 'Kitchen', 'Pune');
  const dish = { name: 'Butter Naan', variant: 'Full', category: 'Breads', price: 3500 };
  const repeat = { ...dish, name: 'BUTTER-NAN', category: ' breads ' };
  const results = await Promise.all([1, 2].map(() => store.importMenu(restaurant.id, [dish, repeat])));
  assert.equal(
    results.reduce((n, r) => n + r.added, 0),
    1,
  );
  assert.ok(results.some((r) => r.review[1].duplicate === 'Repeated on upload'));
  assert.ok(results.some((r) => r.review[0].duplicate === 'Already on menu'));
  const next = await store.importMenu(restaurant.id, [
    { ...dish, price: 4000 },
    { ...dish, variant: 'Half', price: 2000 },
  ]);
  assert.equal(next.review[0].conflict, true);
  assert.equal(next.added, 1);
  assert.equal(next.menu.find((row) => row.variant === 'Full').price, 3500);
});

test('shop phrases, kitchen notes and partial payments stay scoped and retry safely', async (t) => {
  const { name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const r = await store.createRestaurant('a', 'A', 'Delhi'),
    other = await store.createRestaurant('b', 'B', 'Delhi');
  const [chole] = await store.saveMenu(r.id, [
    { name: 'Chole', variant: '', category: 'Mains', price: 30000 },
  ]);
  const lines = [{ item: chole.id, quantity: 1, note: 'Less onion. Extra chilli on the side.' }];
  const [phrase] = await store.savePhrase(r.id, null, 'Office set', lines);
  assert.equal((await store.phrasesFor(other.id)).length, 0);
  await assert.rejects(store.savePhrase(other.id, null, 'Office set', lines), { status: 422 });
  await store.savePhrase(r.id, phrase.id, 'Lunch set', lines);
  const bill = await store.createBill(r.id, randomUUID(), lines);
  assert.equal((await store.billFor(r.id, bill.id)).lines[0].note, lines[0].note);
  assert.equal(await store.billByNumber(other.id, bill.number), null);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(
    new Date(),
  );
  const part = { received: 10000, revision: 0 };
  const settled = await Promise.all([1, 2].map(() => store.recordPayment(r.id, bill.id, 'cash', part)));
  assert.ok(settled.every((b) => !b.paid && b.received === 10000 && b.movements.length === 1));
  assert.equal((await store.analytics(r.id, day)).revenue, 10000);
  await assert.rejects(store.recordPayment(r.id, bill.id, 'cash', { received: 20000, revision: 0 }), {
    status: 409,
  });
  await assert.rejects(store.recordPayment(r.id, bill.id, 'cash', { received: 40000, revision: 1 }), {
    status: 422,
  });
  const paid = await store.recordPayment(r.id, bill.id, 'upi', { received: 30000, revision: 1 });
  assert.ok(paid.paid);
  assert.equal((await store.analytics(r.id, day)).revenue, 30000);
  await store.recordPayment(r.id, bill.id, 'upi', { received: 25000, revision: 2 });
  assert.equal((await store.analytics(r.id, day)).revenue, 25000);
  assert.deepEqual(await store.forgetPhrase(r.id, phrase.id), []);
});

test('reporting periods include both IST boundary days and combine matching hours', async (t) => {
  const { name, db } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const r = await store.createRestaurant('owner', 'Counter', 'Delhi');
  const [tea] = await store.saveMenu(r.id, [{ name: 'Tea', variant: '', category: '', price: 1500 }]);
  for (const [index, at] of [
    '2026-11-21T18:29:59.999Z', '2026-11-21T18:30:00.000Z',
    '2026-11-27T18:30:00.000Z', '2026-11-28T18:30:00.000Z',
  ].entries()) {
    const bill = await store.createBill(r.id, randomUUID(), [{ item: tea.id, quantity: index + 1 }]);
    await store.recordPayment(r.id, bill.id, 'cash');
    await db.collection('bills').updateOne({ _id: bill.id }, {
      $set: { created: at, paid: at, 'movements.0.at': at },
    });
  }
  const week = await store.analytics(r.id, '2026-11-28', 7);
  assert.equal(week.orders, 2);
  assert.equal(week.hourly.length, 24);
  assert.equal(week.hourly[0], 7500);
  assert.equal(week.revenue, 7500);
  assert.equal(week.items[0].quantity, 5);
  assert.equal((await store.analytics(r.id, '2026-11-28', 14)).orders, 3);
  assert.equal((await store.analytics(r.id, '2026-11-28')).orders, 1);
});

test('issued bills keep their GST snapshot through rate changes and retries', async (t) => {
  const { name, db } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const shop = await store.createRestaurant('gst-owner', 'Counter', 'Delhi');
  const [dish] = await store.saveMenu(shop.id, [{ name: 'Tea', variant: '', category: '', price: 1999 }]);
  const basket = [{ item: dish.id, quantity: 0.5 }];
  const issue = (request, expected) => store.createBill(shop.id, request, basket, undefined, expected);
  assert.equal((await issue(randomUUID(), 0)).total, 1000);
  await db.collection('restaurants').updateOne({ _id: shop.id }, { $set: { gstBps: 725 } });
  await assert.rejects(issue(randomUUID(), 0), { status: 409 });
  const request = randomUUID();
  const bill = await issue(request, 725);
  assert.deepEqual([bill.subtotal, bill.gstAmount, bill.total], [1000, 73, 1073]);
  await db.collection('restaurants').updateOne({ _id: shop.id }, { $set: { gstBps: 0 } });
  assert.deepEqual(await issue(request, 725), bill);
});

test('daily menu availability is scoped, atomic and expires for billing the next day', async t => {
  const { name, db } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const shop = await store.createRestaurant('daily-owner', 'Counter', 'Delhi');
  const [dish] = await store.saveMenu(shop.id, [{ name: 'Dal Palak', variant: '', category: 'Main', price: 9000 }]);
  const issue = () => store.createBill(shop.id, randomUUID(), [{ item: dish.id, quantity: 1 }]);
  const change = { item: dish.id, available: false };
  await assert.rejects(store.setAvailability('other-shop', [change]), {status:422});
  await assert.rejects(store.setAvailability(shop.id, [change, {item:randomUUID(),available:false}]), {status:422});
  const history = db.collection('dish_availability');
  assert.equal(await history.countDocuments({}), 0);
  await issue();
  await store.setAvailability(shop.id, [change]);
  await store.setAvailability(shop.id, [change]);
  await assert.rejects(issue(), {status:409});
  await store.setAvailability(shop.id, [{...change, available:true}]);
  await issue();
  await store.setAvailability(shop.id, [{...change, offMenu:true}]);
  const log = await history.findOne({'_id.restaurant':shop.id, '_id.item':dish.id});
  assert.deepEqual(log.changes.map(e=>e.status), ['sold-out','offered','off-menu']);
  assert.ok(log.changes.every(e=>Number.isFinite(Date.parse(e.at))));
  await db.collection('menu').updateOne({_id:dish.id}, {$set:{soldOutDay:'2000-01-01'}});
  await issue();
});

test('spoken reporting counts all bills at IST boundaries and separates payments, statuses and units', async t=>{
  const {name,db}=await testDatabase(t);
  const store=await openStore(name);t.after(()=>store.close());
  const at='2026-11-27T18:30:00.000Z', yesterday='2026-11-27T18:29:59.999Z';
  const bills=Array.from({length:104},(_,n)=>({
    _id:randomUUID(),restaurant:n===103?'other':'shop',number:n+1,request:randomUUID(),
    created:n===102?yesterday:at,total:100,paid:n>=100?at:null,method:n>=100?'cash':null,
    received:n>=100?100:n===0?40:0,
    movements:n>=100?[{at,amount:100,method:'cash'}]:n===0?[{at,amount:40,method:'upi'}]:[],
    lines:[{item:'tea',name:'Tea',quantity:1,price:100,variant:''}],
  }));
  await db.collection('bills').insertMany(bills);
  const figures=await store.overviewFigures('shop','2026-11-28','2026-11-28');
  assert.deepEqual(figures,{billedSales:10200,collections:340,billCount:102,paidCount:2,paidValue:200,
    partialCount:1,unpaidCount:99,outstanding:9960,topDish:[{name:'Tea',quantity:102}]});
});

test('sales days, collection days and individual receipts rank different ledger events in India time',async t=>{
  const {name,db}=await testDatabase(t);
  const store=await openStore(name);t.after(()=>store.close());
  const before='2026-12-05T18:29:59.999Z', first='2026-12-05T18:30:00.000Z', second='2026-12-06T18:30:00.000Z';
  const bill=(number,created,total,extra={})=>({_id:randomUUID(),request:randomUUID(),restaurant:'shop',number,created,total,
    paid:null,method:null,lines:[{item:'tea',name:'Tea',variant:'',price:100,quantity:2}],...extra});
  await db.collection('bills').insertMany([
    bill(1,first,10000),bill(2,second,10000),bill(3,before,90000,{movements:[
      {at:first,method:'cash',amount:4000},{at:second,method:'upi',amount:3000},{at:second,method:'upi',amount:3000},{at:second,method:'cash',amount:-500}]}),
    bill(4,before,500,{paid:first}),bill(5,first,1000000,{restaurant:'other',paid:first}),
  ]);
  const keys=['peakSalesDay','peakCollectionDay','largestReceipt','unitsSold'];
  const result=await store.overviewFigures('shop','2026-12-06','2026-12-12',keys);
  assert.deepEqual(result.peakSalesDay,{amount:10000,dates:['2026-12-06','2026-12-07']});
  assert.deepEqual(result.peakCollectionDay,{amount:5500,dates:['2026-12-07']});
  assert.deepEqual(result.largestReceipt,{amount:4000,dates:['2026-12-06']});
  assert.equal(result.unitsSold,4);
  const empty=await store.overviewFigures('shop','2026-12-08','2026-12-12',keys);
  assert.deepEqual(empty.peakSalesDay,{amount:0,dates:[]});
});
