import { nightlyRestock } from './services/nightly-restock.mjs';
import { datedForecast } from './services/dated-forecast.mjs';
import {voiceLogger} from './services/voice-log.mjs';
import {workspaceHistory} from './services/workspace-assistant.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';
import { billTotals } from '../shared/bill-totals.mjs';
import { receivedOn } from './payment.mjs';
import { reviewMenuImport } from '../shared/menu-import.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { connect, increment } from './db/mongo.mjs';
import { vendorLedger } from './vendor-edits.mjs';
import { recipeJobs, queuedRecipe, sameRecipe } from './recipe-jobs.mjs';
import { whatsappStore } from './whatsapp-store.mjs';
import { houseBatchStore } from './services/house-batch.mjs';
import { inventoryStore, recordOrderUsage } from './inventory-store.mjs';
import { openPhoneStore } from './phone-store.mjs';
import { archiveWeather, captureOutletForecasts } from '../forecast/outlet-context.mjs';
import { publishLedger } from '../forecast/publish-ledger.mjs';
import { httpError } from './errors.mjs';

const labelKey = ({ name, variant }) => JSON.stringify([name, variant].map(normalize));
const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
const view = (doc) => {
  if (!doc) return null;
  const { _id: id, restaurant, owner, request, label_key, ...fields } = doc;
  return { id, ...fields };
};

const issueRange=(start,end)=>({$gte:new Date(start+'T00:00:00+05:30').toISOString(),
  $lt:new Date(Date.parse(end+'T00:00:00+05:30')+86400000).toISOString()});

export async function openStore(database, { wakeRecipes } = {}) {
  const { db, client, transaction:startTransaction } = await connect(database);
  const actionSession=new AsyncLocalStorage();
  const options=()=>({session:actionSession.getStore()});
  const transaction=fn=>actionSession.getStore()?fn(actionSession.getStore()):startTransaction(fn);
  const restaurants = db.collection('restaurants');
  const menu = db.collection('menu');
  const recipes = recipeJobs(db);
  const turnNotifications = new AsyncLocalStorage();
  async function notifyRecipeChanges(restaurant) {
    if (!wakeRecipes) return;
    const pending = turnNotifications.getStore();
    if (pending) { pending.add(restaurant); return; }
    const next = await recipes.nextRecipeDue(restaurant);
    if (next) {
      // Menu changes are committed even if queue delivery is temporarily down.
      // The next dashboard check redelivers the durable Mongo job.
      try { await wakeRecipes(restaurant, next); }
      catch (error) { console.warn('Recipe queue wake failed:', error.name); }
    }
  }
  const bills = db.collection('bills');
  const invoices = db.collection('vendor_invoices');
  const invoice = (restaurant, id) => invoices.findOne({ restaurant, _id:id }, {projection:{source:0,restaurant:0}});
  const events = db.collection('vendor_events');
  const edits = db.collection('vendor_edits');
  const restaurantFor = async (owner) => view(await restaurants.findOne({ owner },options()));
  const menuFor = async (restaurant) =>
    (await menu.find({ restaurant },{...options(),projection:{recipe:0,recipeWork:0}}).sort({ category: 1, name: 1, variant: 1 }).toArray()).map(view);
  const ledger = async (restaurant, session, correction) =>
    vendorLedger(
      await events.find({ restaurant }, { session }).sort({ id: 1 }).toArray(),
      await edits.find({ restaurant }, { session }).sort({ id: 1 }).toArray(),
      correction,
    );
  return {
    ...recipes,
    restockService: channel => nightlyRestock(db,channel),
    workspaceHistory:workspaceHistory(db),
    async consumeVoiceProposal(restaurant,owner,id){
      const consumed=await db.collection('overview_questions').updateOne({_id:id,restaurant,owner,'answer.proposal':{$exists:true},consumed:{$exists:false},createdAt:{$gte:new Date(Date.now()-15*60000)}},{$set:{consumed:true}},options());
      if(!consumed.modifiedCount)throw httpError(409,'This confirmation expired or was already used.');
    },
    async changeVoiceRecipient(restaurant,oldQr,qr,payee){
      return (await restaurants.updateOne({_id:restaurant,qr:oldQr},{$set:{qr,payee}},options())).matchedCount===1;
    },
    ...whatsappStore(db,transaction,(session,apply)=>actionSession.run(session,apply),options),
    staffShop:restaurant=>restaurants.findOne({_id:restaurant},{projection:{gstBps:1,name:1,city:1,qr:1,payee:1}}),
    ...inventoryStore(db, transaction),
    ...houseBatchStore(db, transaction),
    ...openPhoneStore(db, transaction, options),
    captureOutletForecasts: options => captureOutletForecasts(db, options),
    archiveWeather: (restaurant, shop, date, weather) => archiveWeather(db, restaurant, shop, date, weather),
    refreshForecast: (restaurant, asOf, options) => publishLedger({ ...options, db, restaurant, asOf }),
    // Each replay day has one durable, restaurant-scoped decision.
    datedForecast: (shop, date, now) => datedForecast(db, shop, date, now),
    nextForecast: restaurant => db.collection('prep_forecasts').findOne(
      { '_id.restaurant': restaurant, channel: 'dine-in', model: 'Pankti daily demand' }, { sort: { '_id.date': -1 } },
    ),
    async saveKitchenPlan(id, kitchen, source, demo) {
      try {
        await db.collection('prep_plans').updateOne(
          { _id: id, outcome: { $exists: false } },
          { $set: { kitchen, source, demo, savedAt: new Date() } }, { upsert: true, ...options() },
        );
      } catch (error) {
        if (error.code === 11000) throw httpError(409, 'This service has a kitchen log. Its saved plan is locked.');
        throw error;
      }
    },
    recentKitchenPlans: restaurant => db.collection('prep_plans')
      .find({ '_id.restaurant': restaurant, '_id.mode': 'next', source: { $exists: true } })
      .sort({ '_id.date': -1, savedAt: -1 }).limit(12).toArray(),
    recordKitchenOutcome: (id, savedAt, outcome) => db.collection('prep_plans').findOneAndUpdate(
      { _id: id, savedAt }, { $set: { outcome } }, { returnDocument: 'after', ...options() },
    ),
    prepPlan: (id) => db.collection('prep_plans').findOne({ _id: id },options()),
    async startPrepPlan(id, original, service) {
      try {
        await db.collection('prep_plans').insertOne({
          _id: id, original, service, revealed: false, startedAt: new Date(),
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      return db.collection('prep_plans').findOne({ _id: id });
    },
    async revisePrepPlan(id, revised) {
      await db.collection('prep_plans').updateOne(
        { _id: id, revised: { $exists: false }, revealed: false },
        { $set: { revised, revisedAt: new Date() } },
      );
      return db.collection('prep_plans').findOne({ _id: id });
    },
    async revealPrepPlan(id) {
      await db.collection('prep_plans').updateOne(
        { _id: id, revised: { $exists: true }, revealed: false },
        { $set: { revealed: true, revealedAt: new Date() } },
      );
      return db.collection('prep_plans').findOne({ _id: id });
    },
    close: () => client.close(),
    async finishTurn({id,restaurant,owner,inputHash,transcript}, apply){
      const notifications = new Set();
      const result = await startTransaction(async session=>{
        notifications.clear();
        await increment(db,session,'conversation:'+restaurant);
        const history=db.collection('overview_questions');
        const prior=await history.findOne({_id:id},{session});
        if(prior){
          if(prior.restaurant!==restaurant || prior.owner!==owner || prior.inputHash!==inputHash)
            throw httpError(409,'This turn identifier was already used.');
          return prior.answer;
        }
        const answer=await turnNotifications.run(notifications, () => actionSession.run(session,apply));
        await history.insertOne({_id:id,restaurant,owner,inputHash,transcript,answer,createdAt:new Date()},{session});
        return answer;
      });
      for (const shop of notifications) await notifyRecipeChanges(shop);
      return result;
    },
    voiceLog: voiceLogger(db),
    async recordVoiceActivity(restaurant,attempt,stage,transcript){
      const event={at:new Date(),attempt,stage,...(transcript && {transcript:transcript.slice(0,1200)})};
      await db.collection('overview_voice_activity').updateOne({_id:restaurant},
        {$push:{events:{$each:[event],$slice:-48}}},{upsert:true});
    },
    async markPlayback(restaurant,id,stage,timing){
      const result=await db.collection('overview_questions').updateOne(
        {_id:id,restaurant},{$currentDate:{['playback.'+stage]:true},...(timing && {$set:{'playback.timing':timing}})},
      );
      return result.matchedCount>0;
    },
    overviewReply(restaurant,id) {
      return db.collection('overview_questions').findOne({_id:id,restaurant},{projection:{answer:1,inputHash:1,transcript:1}});
    },
    async recordTranscript(owner, restaurant, task, transcript, _id = randomUUID()) {
      await db.collection('voice_transcripts').insertOne({
        _id, owner, restaurant, task, transcript, createdAt: new Date(),
        ...(!owner && { expiresAt: new Date(Date.now() + 86400000) }),
      });
      return _id;
    },
    restaurantFor,
    menuFor,
    async createRestaurant(owner, name, city) {
      return view(
        await restaurants.findOneAndUpdate(
          { owner },
          { $setOnInsert: { _id: randomUUID(), name, city, qr: null, payee: null } },
          { upsert: true, returnDocument: 'after' },
        ),
      );
    },
    saveQr: (id, qr, payee) => restaurants.updateOne({ _id: id }, { $set: { qr, payee } }),
    async saveMenu(restaurant, entries) {
      const changed = await transaction(async (session) => {
        let queued = false;
        for (const entry of entries) {
          const filter = {restaurant, label_key: labelKey(entry)};
          const previous = await menu.findOne(filter, {session, projection:{name:1,category:1,variant:1,recipeWork:1}});
          const reset = !sameRecipe(previous,entry) || !previous?.recipeWork;
          await menu.updateOne(filter, {
            $set:{...entry,...(reset ? {recipeWork:queuedRecipe()} : {})},
            ...(reset ? {$unset:{recipe:''}} : {}),
            $setOnInsert:{_id:randomUUID()},
          },{upsert:true,session});
          queued ||= reset;
        }
        return queued;
      });
      if (changed) await notifyRecipeChanges(restaurant);
      return menuFor(restaurant);
    },
    async importMenu(restaurant, entries) {
      const result = await transaction(async (session) => {
        await increment(db, session, 'menu-import:' + restaurant);
        const current = await menu.find({ restaurant }, { session }).toArray();
        const review = reviewMenuImport(current, entries);
        const added = entries.flatMap((entry, i) =>
          review[i].duplicate || review[i].conflict
            ? []
            : [{ ...entry, restaurant, _id: randomUUID(), label_key: labelKey(entry), recipeWork:queuedRecipe() }],
        );
        if (added.length) await menu.insertMany(added, { session });
        return { added: added.length, review };
      });
      if (result.added) await notifyRecipeChanges(restaurant);
      return { ...result, menu: await menuFor(restaurant) };
    },
    async setAvailability(restaurant, changes) {
      await transaction(async session => {
        const at = new Date();
        const day = indiaDay(at.getTime());
        for (const { item, available, offMenu } of changes) {
          const status = available ? 'offered' : offMenu ? 'off-menu' : 'sold-out';
          const previous = await menu.findOneAndUpdate({ restaurant, _id: item }, {
            $set: { availabilityDay: day, availabilityStatus: status, ...(!available && { soldOutDay: day }) },
            ...(available && { $unset: { soldOutDay: '' } }),
          }, { session, returnDocument: 'before', projection: { availabilityDay: 1, availabilityStatus: 1 } });
          if (!previous) throw httpError(422, 'A dish could not be matched to your menu.');
          if (previous.availabilityDay !== day || previous.availabilityStatus !== status) {
            // Append in transaction order, including when two changes share a timestamp.
            await db.collection('dish_availability').updateOne({ _id: { restaurant, day, item } },
              { $push: { changes: { at: at.toISOString(), status } } }, { upsert: true, session });
          }
        }
      });
      return menuFor(restaurant);
    },
    async editMenu(restaurant, id, entry) {
      try {
        const result = await transaction(async session => {
          const filter = {restaurant,_id:id};
          const previous = await menu.findOne(filter,{session});
          if (!previous) return null;
          const changed = !sameRecipe(previous,entry) || !previous.recipeWork;
          await menu.updateOne(filter, {
            $set:{...entry,label_key:labelKey(entry),...(changed ? {recipeWork:queuedRecipe()} : {})},
            ...(changed ? {$unset:{recipe:''}} : {}),
          },{session});
          return {changed};
        });
        if (result?.changed) await notifyRecipeChanges(restaurant);
        return result ? 1 : 0;
      } catch (error) {
        if (error.code === 11000) throw httpError(409, 'A menu item already has this name and portion.');
        throw error;
      }
    },
    invoice,
    listInvoices: restaurant => invoices.find({restaurant},{projection:{source:0,restaurant:0}}).sort({created:-1}).limit(30).toArray(),
    invoiceSource: (restaurant,id) => invoices.findOne({restaurant,_id:id},{projection:{source:1,mime:1}}),
    async addInvoice(restaurant,id,fields,file) {
      try {
        await invoices.insertOne({_id:id,restaurant,...fields,source:file.buffer,mime:file.mimetype,
          revision:0,created:new Date().toISOString()});
      } catch (error) { if (error.code !== 11000) throw error; }
      return invoice(restaurant,id);
    },
    async saveInvoiceCheck(restaurant,id,revision,check) {
      const saved = await invoices.findOneAndUpdate({restaurant,_id:id,revision},
        {$set:{check},$inc:{revision:1}}, {...options(),returnDocument:'after',projection:{source:0,restaurant:0}});
      if (!saved) throw httpError(409,'This check has changed. Reload before recording.');
      return saved;
    },
    vendors: (restaurant) => transaction((session) => ledger(restaurant, session)),
    correctVendor(restaurant, correction, commit) {
      return transaction(async (session) => {
        // All postings and corrections to a restaurant share this sequence.
        const id = commit ? await increment(db, session, 'vendor:' + restaurant) : null;
        const preview = await ledger(restaurant, session, correction);
        if (!commit) return preview;
        await edits.insertOne(
          {
            restaurant,
            id,
            event: correction.id,
            details: correction.details,
            created: new Date().toISOString(),
          },
          { session },
        );
        return ledger(restaurant, session);
      });
    },
    postVendor(restaurant, request, entries) {
      return transaction(async (session) => {
        const end = await increment(db, session, 'vendor:' + restaurant, entries.length);
        if (await events.findOne({ restaurant, request }, { session })) return;
        await events.insertMany(
          entries.map((entry, sequence) => ({
            ...entry,
            restaurant,
            request,
            sequence,
            vendor_key: normalize(entry.vendor),
            created: new Date().toISOString(),
            id: end - entries.length + 1 + sequence,
          })),
          { session },
        );
      });
    },
    async billFor(restaurant, id) {
      return view(await bills.findOne({ restaurant, _id: id },options()));
    },
    async pendingBill(restaurant) {
      return view(await bills.findOne({ restaurant, paid: null }, { sort: { number: -1 } }));
    },
    createBill(restaurant, request, basket, prices, expectedGst, orderNote, serviceChannel) {
      return transaction(async (session) => {
        const existing = await bills.findOne({ restaurant, request }, { session });
        if (existing) return view(existing);
        const items = await menu
          .find({ restaurant, _id: { $in: basket.map((line) => line.item) } }, { session })
          .toArray();
        const soldOut = items.find(item => item.soldOutDay === indiaDay());
        if (soldOut) throw httpError(409, soldOut.name + ' is sold out today. Remove it before billing.');
        const byId = new Map(items.map((item) => [item._id, item]));
        if (basket.some((line) => !byId.has(line.item))) return null;
        const lines = basket.map(({ item, quantity, note }) => {
          const { name, variant, price } = byId.get(item);
          if (prices && prices[item] !== price)
            throw httpError(409, 'A menu price changed. Refresh the ledger and review the bill total.');
          return { item, quantity, name, variant, price, ...(note ? { note } : {}) };
        });
        const settings = await restaurants.findOne({ _id: restaurant }, { session, projection: { gstBps: 1 } });
        const gstBps = settings?.gstBps ?? 0;
        if (expectedGst !== undefined && expectedGst !== gstBps)
          throw httpError(409, 'GST changed. Refresh the ledger and review the bill total.');
        const number = await increment(db, session, 'bill:' + restaurant);
        const doc = {
          _id: randomUUID(),
          restaurant,
          request,
          number,
          created: new Date().toISOString(),
          paid: null,
          method: null,
          ...billTotals(lines, gstBps),
          ...(serviceChannel && { serviceChannel }),
          ...(orderNote && { orderNote }),
          lines,
        };
        await bills.insertOne(doc, { session });
        await recordOrderUsage(db, session, doc, byId);
        return view(doc);
      });
    },
    async billByNumber(restaurant, number) {
      return view(await bills.findOne({ restaurant, number }));
    },
    recordPayment(restaurant, id, method, change) {
      return transaction(async (session) => {
        const bill = await bills.findOne({ restaurant, _id: id }, { session });
        if (!bill) return null;
        const previous = receivedOn(bill);
        const received = change?.received ?? bill.total;
        if (received > bill.total) throw httpError(422, 'Payment exceeds the bill total.');
        if (previous === received && (!received || method === bill.method)) return view(bill);
        if (change ? change.revision !== (bill.paymentRevision ?? 0) : !!bill.paid)
          throw httpError(409, 'This bill already has a different payment. Reopen it to review.');
        const now = new Date().toISOString();
        const movements =
          bill.movements ?? (bill.paid ? [{ at: bill.paid, amount: bill.total, method: bill.method }] : []);
        const next = {
          received,
          method: received ? method : null,
          paid: received === bill.total ? bill.paid || now : null,
          paymentRevision: (bill.paymentRevision ?? 0) + 1,
          movements: [...movements, { at: now, amount: received - previous, method }],
        };
        await bills.updateOne({ _id: id, restaurant }, { $set: next }, { session });
        return view({ ...bill, ...next });
      });
    },
    markPaid(restaurant, id, method) {
      return this.recordPayment(restaurant, id, method);
    },
    phrasesFor: (restaurant) =>
      db.collection('phrases').find({ restaurant },options()).sort({ name: 1 }).map(view).toArray(),
    async savePhrase(restaurant, id, name, lines) {
      const ids = lines.map((row) => row.item);
      if ((await menu.countDocuments({ restaurant, _id: { $in: ids } },options())) !== ids.length)
        throw httpError(422, 'Choose dishes from your saved menu.');
      const values = { name, key: normalize(name.trim()), lines };
      try {
        if (id) {
          if (
            !(await db.collection('phrases').updateOne({ restaurant, _id: id }, { $set: values },options()))
              .matchedCount
          )
            throw httpError(404, 'Phrase no longer exists.');
        } else await db.collection('phrases').insertOne({ _id: randomUUID(), restaurant, ...values },options());
      } catch (e) {
        if (e.code === 11000) throw httpError(409, 'This phrase already exists. Edit it instead.');
        throw e;
      }
      return this.phrasesFor(restaurant);
    },
    async forgetPhrase(restaurant, id) {
      await db.collection('phrases').deleteOne({ restaurant, _id: id },options());
      return this.phrasesFor(restaurant);
    },
    ordersInPeriod(restaurant,start,end){
      return bills.find({restaurant,created:issueRange(start,end)},
        {projection:{number:1,lines:1,total:1,method:1,paid:1,movements:1}}).sort({number:-1}).toArray();
    },
    checkedInvoicesInPeriod(restaurant,start,end){
      return invoices.find({restaurant,created:issueRange(start,end),'check.rows.status':'difference'},
        {projection:{vendor:1,number:1,'check.rows':1}}).sort({created:-1}).toArray();
    },
    async overviewFigures(restaurant,start,end, requested = []) {
      const range=issueRange(start,end);
      return transaction(async session=>{
        const result={billedSales:0,collections:0,billCount:0,paidCount:0,paidValue:0,unpaidCount:0,partialCount:0,outstanding:0};
        const dishes=new Map();
        const daysByMetric = new Map(requested.filter(key => ['peakSalesDay','peakCollectionDay','largestReceipt'].includes(key)).map(key => [key,new Map()]));
        const countUnits = requested.includes('unitsSold');
        if (countUnits) result.unitsSold = 0;
        function addDay(key, at, amount) {
          const days = daysByMetric.get(key);
          if (!days) return;
          const day = indiaDay(Date.parse(at));
          const previous = days.get(day) || 0;
          days.set(day, key === 'largestReceipt' ? Math.max(previous, amount) : previous + amount);
        }
        const filter={restaurant,$or:[{created:range},{paid:range},{'movements.at':range}]};
        for await(const bill of bills.find(filter,{session})) {
          for(const m of bill.movements ?? (bill.paid?[{at:bill.paid,amount:bill.total}]:[])) {
            if(m.at>=range.$gte && m.at<range.$lt) {
              result.collections+=m.amount;
              addDay('peakCollectionDay', m.at, m.amount);
              addDay('largestReceipt', m.at, m.amount);
            }
          }
          if(bill.created<range.$gte || bill.created>=range.$lt) continue;
          result.billCount++;
          result.billedSales+=bill.total;
          addDay('peakSalesDay', bill.created, bill.total);
          const received=receivedOn(bill);
          result.outstanding+=bill.total-received;
          if(bill.paid) {result.paidCount++;result.paidValue+=bill.total;}
          else if(received) result.partialCount++;
          else result.unpaidCount++;
          for(const line of bill.lines) {
            const name=[line.name,line.variant].filter(Boolean).join(' ');
            dishes.set(name,(dishes.get(name)||0)+line.quantity);
            if (countUnits) result.unitsSold += line.quantity;
          }
        }
        for (const [key, days] of daysByMetric) {
          const amount = Math.max(0, ...days.values());
          result[key] = {amount, dates:[...days.keys()].filter(day => amount > 0 && days.get(day) === amount).sort()};
        }
        const highest=Math.max(0,...dishes.values());
        result.topDish=[...dishes].filter(([,q])=>q===highest).map(([name,quantity])=>({name,quantity}));
        return result;
      });
    },
    async analytics(restaurant, date, days = 1) {
      const end = Date.parse(date + 'T00:00:00+05:30') + 86400000;
      const from = end - days * 86400000;
      const range = { $gte: new Date(from).toISOString(), $lt: new Date(end).toISOString() };
      return transaction(async (session) => {
        const createdInPeriod = { restaurant, created: range };
        const orders = await bills.countDocuments(createdInPeriod, { session });
        const recent = await bills
          .find(createdInPeriod, { session, projection: { lines: 0 } })
          .sort({ number: -1 })
          .limit(100)
          .toArray();
        const hourly = Array(24).fill(0);
        let settledTotal = 0,
          revenue = 0,
          paidCount = 0;
        const totals = new Map();
        for await (const bill of bills.find(
          { restaurant, $or: [{ paid: range }, { 'movements.at': range }] },
          { session },
        )) {
          for (const movement of bill.movements ?? [{ at: bill.paid, amount: bill.total }]) {
            if (movement.at >= range.$gte && movement.at < range.$lt) {
              hourly[Math.floor((Date.parse(movement.at) - from) / 3600000) % 24] += movement.amount;
              revenue += movement.amount;
            }
          }
          if (!bill.paid || bill.paid < range.$gte || bill.paid >= range.$lt) continue;
          settledTotal += bill.total;

          paidCount++;
          for (const line of bill.lines) {
            const key = JSON.stringify([line.item, line.name, line.variant]);
            const row = totals.get(key) || {
              name: line.name,
              variant: line.variant,
              quantity: 0,
              revenue: 0,
            };
            row.quantity += line.quantity;
            row.revenue += Math.round(line.price * line.quantity);
            totals.set(key, row);
          }
        }
        const items = [...totals.values()]
          .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || a.name.localeCompare(b.name))
          .slice(0, 8);
        return {
          date,
          orders,
          paidCount,
          revenue,
          average: paidCount ? Math.round(settledTotal / paidCount) : 0,
          hourly,
          items,
          bills: recent.map(view),
        };
      });
    },
  };
}
