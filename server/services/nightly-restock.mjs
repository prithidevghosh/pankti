import { incompleteReviewText } from './restock-review.mjs';
import { randomUUID } from 'node:crypto';
import { indiaDay } from '../../shared/menu-availability.mjs';
import { stockIdentity } from '../inventory-store.mjs';
import { batchDraft } from './house-batch.mjs';
import { stockBase } from './metric-recipe.mjs';
import { restockPdf, restockReference } from './restock-pdf.mjs';
import { httpError } from '../errors.mjs';

function proposalLine(item, amount, basis) {
  const precision = ['kg', 'L'].includes(item.unit) ? 1000 : 1;
  const qty = Math.max(1, Math.ceil(amount * precision - 1e-10)) / precision;
  return {id: item._id, name: item.name, unit: item.unit, qty, basis};
}

export function stockSnapshot(shop, pantry, menu, day, history = {}) {
  const inventory = new Map(
    pantry.map((i) => [i._id, { item: i, batch: 0, demand: 0 }]),
  );
  const affected = new Set(),
    soldOut = new Set();
  for (const dish of menu) {
    const name = [dish.name, dish.variant].filter(Boolean).join(' / ');
    if (dish.soldOutDay === day) soldOut.add(name);
    if (!dish.recipe) continue;
    const recipe = batchDraft(dish.recipe, pantry);
    for (const line of recipe.lines) {
      if (line.mode !== 'track') continue;
      const [unit, factor] = stockBase(line.unit);
      const id =
        line.stockItem ||
        stockIdentity(shop._id, line.name.normalize('NFKC').trim().replace(/\s+/g, ' '), unit).itemId;
      const row = inventory.get(id);
      if (row && row.item.unit === unit) {
        if (row.item.quantity === 0) affected.add(name);
        const amount = line.quantity * factor;
        row.batch += amount;
        row.demand += amount / recipe.portions * (history.portions?.get(dish._id) || 0);
      }
    }
  }
  const lines = [], unestimated = [];
  const peers = new Map(), unresolved = [];
  for (const { item, demand, batch } of inventory.values()) {
    const past = history.usage?.get(item._id);
    const candidates = [
      [demand, 'Recipe portions × average dish sales per service day (last 7 full days)'],
      [past, 'Average recorded kitchen usage per active day (last 7 full days)'],
      [batch, 'Estimated starter quantity: one recipe batch per linked dish'],
      [history.receipts?.get(item._id), 'Most recent delivery quantity in the last 30 full days'],
      [item.threshold, 'Existing low-stock threshold'],
    ];
    const estimate = candidates.find(([value]) => Number.isFinite(value) && value > 0);
    if (!estimate) {
      if (item.quantity === 0) unresolved.push(item);
      continue;
    }
    if (item.category) {
      const group = item.category + '/' + item.unit;
      if (!peers.has(group)) peers.set(group, []);
      peers.get(group).push(estimate[0]);
    }
    if (item.quantity === 0) lines.push(proposalLine(item, ...estimate));
  }
  for (const item of unresolved) {
    const comparable = peers.get(item.category + '/' + item.unit);
    if (!comparable || comparable.length < 3) {
      unestimated.push(item.name);
      continue;
    }
    comparable.sort((a,b) => a - b);
    const mid = Math.floor(comparable.length / 2);
    const median = (comparable[mid] + comparable[Math.floor((comparable.length - 1) / 2)]) / 2;
    lines.push(proposalLine(item, median, 'Provisional estimate: median of ' + comparable.length + ' other ' + item.category + ' ingredients in this kitchen, measured in ' + item.unit));
  }
  lines.sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    lines, unestimated: unestimated.sort(),
    affected: [...affected].sort(),
    soldOut: [...soldOut].sort(),
    orderable: lines.length > 0,
  };
}

export async function restockPlan(db, shop, day) {
  const end = Date.parse(day + 'T00:00:00+05:30');
  const range = days => ({ $gte: new Date(end - days * 86400000).toISOString(), $lt: new Date(end).toISOString() });
  const [pantry, menu, sales, entries] = await Promise.all([
    db.collection('inventory_items')
      .find(
        { restaurant: shop._id },
        { projection: { name: 1, category: 1, unit: 1, quantity: 1, threshold: 1 } },
      )
      .toArray(),
    db
      .collection('menu')
      .find(
        { restaurant: shop._id },
        { projection: { name: 1, variant: 1, recipe: 1, soldOutDay: 1 } },
      )
      .toArray(),
    db.collection('bills').find({restaurant:shop._id, created:range(7)}, {projection:{created:1,'lines.item':1,'lines.quantity':1}}).toArray(),
    db.collection('inventory_entries').find({restaurant:shop._id, mode:{$in:['use','receive']}, created:range(30)},
      {projection:{mode:1, created:1, changes:1}}).sort({created:1,_id:1}).toArray(),
  ]);
  const serviceDays = new Set(), useDays = new Set(), portions = new Map(), usage = new Map(), receipts = new Map();
  for (const bill of sales) {
    serviceDays.add(indiaDay(Date.parse(bill.created)));
    for (const line of bill.lines) portions.set(line.item, (portions.get(line.item) || 0) + line.quantity);
  }
  for (const id of portions.keys()) portions.set(id, portions.get(id) / serviceDays.size);
  const since = range(7).$gte;
  for (const entry of entries) {
    if (entry.mode === 'use' && entry.created < since) continue;
    for (const change of entry.changes || []) {
      if (entry.mode === 'receive' && change.delta > 0) receipts.set(change.itemId, change.delta);
      if (entry.mode === 'use' && change.delta < 0) {
        useDays.add(indiaDay(Date.parse(entry.created)));
        usage.set(change.itemId, (usage.get(change.itemId) || 0) - change.delta);
      }
    }
  }
  for (const id of usage.keys()) usage.set(id, usage.get(id) / useDays.size);
  return stockSnapshot(shop, pantry, menu, day, {portions, usage, receipts});
}

export function nightlyRestock(db, channel) {
  const reports = db.collection('restock_reports'),
    shops = db.collection('restaurants');
  const connected = !!(channel.ready && channel.stockReady);
  let businessAccountId;
  async function rememberBusinessAccount(id) {
    if (businessAccountId === id) return;
    await db.collection('whatsapp_senders').updateOne({ _id: channel.phoneId }, { $set: { businessAccountId: id } }, { upsert: true });
    businessAccountId = id;
  }
  const windows = db.collection('whatsapp_reply_windows');
  async function recordInbound(phone, timestamp) {
    const expiresAt = new Date((timestamp + 86400) * 1000);
    await windows.updateOne({ _id: channel.phoneId + '/' + phone }, { $max: { expiresAt } }, { upsert: true });
  }
  async function acknowledgeOwner(phone, messageId, timestamp) {
    const owner = await db.collection('phone_accounts').findOne({ _id: phone, disabled: false });
    if (!owner || !await shops.findOne({ owner: owner.uid }, { projection: { _id: 1 } })) return;
    const key = { _id: channel.phoneId + '/' + phone };
    // Replies to older webhook deliveries must not restart the conversation.
    const claimed = await windows.updateOne({ ...key, $or: [
      { ownerWelcomeAt: { $exists: false } }, { ownerWelcomeAt: { $lt: timestamp } }
    ] }, { $set: { ownerWelcomeAt: timestamp } });
    if (!claimed.modifiedCount) return;
    try {
      await channel.reply(phone, messageId, 'Hi, this is Pankti. Your owner WhatsApp is connected. Open Inventory → Nightly restock → Check stock now to request your review. You can approve or decline it here.');
    } catch (error) {
      if (error.providerStatus)
        await windows.updateOne({ ...key, ownerWelcomeAt: timestamp }, { $unset: { ownerWelcomeAt: '' } });
      throw error;
    }
  }
  async function account(shop) {
    return db
      .collection('phone_accounts')
      .findOne({ uid: shop.owner, disabled: false }, { projection: { _id: 1 } });
  }
  async function scope(report) {
    const shop = await shops.findOne({ _id: report.restaurant, ...(report.onDemandOnly ? { 'restock.vendorConsent': true } : { 'restock.enabled': true }) });
    if (
      !shop ||
      shop.restock.vendor.phone !== report.vendor.phone ||
      shop.restock.vendor.name !== report.vendor.name ||
      (await account(shop))?._id !== report.ownerPhone
    )
      return null;
    return shop;
  }
  async function send(report, role) {
    const from = role === 'owner' ? 'owner_queued' : 'approved',
      sending = role + '_sending';
    const filter = { _id: report._id, token: report.token };
    const attempt = randomUUID();
    if (
      !channel.ready ||
      !(
        await reports.updateOne(
          { ...filter, state: from },
          { $set: { state: sending, attemptedAt: new Date(), [role + 'Attempt']: attempt } },
        )
      ).modifiedCount
    )
      return;
    let started = false;
    try {
      const shop = await scope(report);
      if (
        !shop ||
        (role === 'vendor' &&
          JSON.stringify((await restockPlan(db, shop, report.day)).lines) !== JSON.stringify(report.lines))
      ) {
        await reports.updateOne({ ...filter, state: sending }, { $set: { state: 'stale' } });
        return;
      }
      const pdf = await restockPdf(report, role);
      if (!businessAccountId && channel.phoneId)
        businessAccountId = (await db.collection('whatsapp_senders').findOne({ _id: channel.phoneId }))?.businessAccountId;
      const recipient = role === 'owner' ? report.ownerPhone : report.vendor.phone;
      const activeWindow = await windows.findOne({ _id: channel.phoneId + '/' + recipient, expiresAt: { $gt: new Date(Date.now() + 60000) } });
      started = true;
      const id = await channel.stockDocument(
        role,
        recipient,
        { ...report, attempt, businessAccountId, replyWindowOpen: Boolean(activeWindow) },
        pdf,
        details => reports.updateOne({ ...filter, [role + 'Attempt']: attempt }, {
          $set: { [role + 'Content']: details },
        }),
      );
      await reports.updateOne({ ...filter, [role + 'Attempt']: attempt }, {
        $set: { [role + 'AcceptedAt']: new Date() },
      });
      await reports.updateOne(
        { ...filter, state: sending },
        { $set: { state: role === 'owner' ? 'review' : 'ordered', [role + 'Message']: id } },
      );
    } catch (error) {
      const rejected =
        !started || error.beforeDispatch || (error.providerStatus >= 400 && error.providerStatus < 500);
      await reports.updateOne(
        { ...filter, state: sending },
        {
          $set: {
            state: role + (rejected ? '_failed' : '_uncertain'),
            needsRecipientChat: Boolean(error.templateSetup),
            failure: error.providerStatus || error.templateSetup
              ? error.message
              : rejected
                ? 'Document preparation or upload failed.'
                : 'Provider acceptance could not be confirmed.',
          },
        },
      );
    }
  }
  async function prepare(shop, day, manual = false) {
    const key = shop._id + '/' + day;
    const prior = await reports.findOne({ _id: key });
    if (prior?.state === 'owner_queued') {
      await send(prior, 'owner');
      return;
    }
    // Each outlet has one daily purchase order. Preserve decisions and in-flight dispatches.
    const retryOwner = manual && prior?.state === 'owner_failed';
    if (prior && !retryOwner && (!['clear', 'review', 'stale'].includes(prior.state) ||
        (!manual && !prior.awaitingNightlyCheck))) return;
    const profile = await account(shop);
    if (!profile) {
      if (manual) throw httpError(409, 'A registered owner number is required for the stock review.');
      return;
    }
    const contents = await restockPlan(db, shop, day);
    const filter = prior && { _id: key, token: prior.token, state: prior.state };
    if (prior && !retryOwner && prior.state !== 'stale' && prior.ownerPhone === profile._id &&
        prior.vendor.phone === shop.restock.vendor.phone && prior.vendor.name === shop.restock.vendor.name &&
        ['lines', 'affected', 'soldOut', 'unestimated'].every(field => JSON.stringify(prior[field]) === JSON.stringify(contents[field]))) {
      if (!manual) await reports.updateOne(filter, { $set: { awaitingNightlyCheck: false } });
      return;
    }
    const report = {
      _id: key,
      token: randomUUID(),
      restaurant: shop._id,
      shop: shop.name,
      day,
      ownerPhone: profile._id,
      vendor: shop.restock.vendor,
      onDemandOnly: manual && !shop.restock.enabled,
      awaitingNightlyCheck: manual && (!prior || !!prior.awaitingNightlyCheck),
      ...contents,
      state: contents.lines.length || contents.soldOut.length || contents.unestimated.length ? 'owner_queued' : 'clear',
      expiresAt: new Date(Date.parse(day + 'T22:00:00+05:30') + 86400000),
    };
    if (prior) {
      if (!(await reports.replaceOne(filter, report)).matchedCount) return;
    } else {
      try {
        await reports.insertOne(report);
      } catch (error) {
        if (error.code !== 11000) throw error;
        return;
      }
    }
    if (report.state === 'owner_queued') await send(report, 'owner');
  }
  async function run(now = new Date()) {
    if (!connected)
      throw httpError(503, 'Configure WhatsApp and both approved restock templates first.');
    const day = indiaDay(+now),
      due = +now >= Date.parse(day + 'T22:00:00+05:30');
    // Do not repeat a send after a crash between provider acceptance and saving its message ID.
    for (const role of ['owner', 'vendor'])
      await reports.updateMany(
        { state: role + '_sending', attemptedAt: { $lt: new Date(+now - 5 * 60000) } },
        {
          $set: {
            state: role + '_uncertain',
            failure: 'Dispatch interrupted. Check the WhatsApp delivery status.',
          },
        },
      );
    for await (const pending of reports.find({ state: 'approved', expiresAt: { $gt: now } }))
      await send(pending, 'vendor');
    if (!due) return { day, due, shops: 0 };
    let count = 0,
      failures = 0,
      batch = [];
    for await (const shop of shops.find({ 'restock.enabled': true })) {
      batch.push(
        prepare(shop, day).catch(() => {
          failures++;
        }),
      );
      count++;
      if (batch.length === 4) {
        await Promise.all(batch);
        batch = [];
      }
    }
    await Promise.all(batch);
    if (failures) throw httpError(503, failures + ' nightly stock checks need another run.');
    return { day, due, shops: count };
  }
  async function decide(token, phone, decision, now = new Date(), replyText) {
    const report = await reports.findOne({ token, ownerPhone: phone });
    if (!report || !(await scope(report))) return;
    if (report.expiresAt <= now) return 'That evening review has expired.';
    if (report.state === 'approved') {
      await send(report, 'vendor');
      return;
    }
    if (
      report.state !== 'review' &&
      report.state !== 'owner_sending' &&
      report.state !== 'owner_uncertain'
    )
      return;
    const filter = { _id: report._id, token, state: report.state };
    let state, message;
    if (decision === 'decline') {
      state = 'declined';
      message = 'Declined. No purchase order was sent.';
    } else {
      if (!report.orderable)
        return incompleteReviewText(report);
      const shop = await scope(report);
      if (
        !shop ||
        JSON.stringify((await restockPlan(db, shop, report.day)).lines) !== JSON.stringify(report.lines)
      ) {
        state = 'stale';
        message =
          'Stock or supplier details changed. Review the latest stock in Inventory before ordering.';
      } else state = 'approved';
    }
    if (!(await reports.updateOne(filter, { $set: { state, decidedAt: now, decision, ...(replyText && { replyText: replyText.slice(0, 100) }) } })).modifiedCount) return;
    if (state !== 'approved') return message;
    await send({ ...report, decidedAt: now }, 'vendor');
    const result = await reports.findOne({ _id: report._id });
    return result.state === 'ordered'
      ? 'Approved. Purchase order sent to ' + report.vendor.name + '.'
      : 'Approval saved. Check the dispatch status in Inventory.';
  }
  async function delivery(status) {
    const sample = /^restock-sample:([0-9a-f-]{36})$/.exec(status.biz_opaque_callback_data || '');
    if (sample) {
      const ranks = { sent: 1, failed: 2, delivered: 3, read: 4 };
      if (!Object.hasOwn(ranks, status.status) || typeof status.id !== 'string') return;
      const code = status.errors?.[0]?.code;
      await db.collection('restock_sample_sends').updateOne({
        _id: sample[1], phone: '+' + status.recipient_id, rank: { $lt: ranks[status.status] },
        $or: [{ message: null }, { message: status.id }],
      }, { $set: { message: status.id, delivery: status.status, rank: ranks[status.status],
        providerCode: Number.isInteger(code) ? code : null } });
      return;
    }
    const match = /^restock:([a-f0-9-]{36}):(owner|vendor):([a-f0-9-]{36})$/.exec(
      status.biz_opaque_callback_data || '',
    );
    if (!match || !['sent', 'delivered', 'read', 'failed'].includes(status.status)) return;
    const [, token, role, attempt] = match,
      field = role + 'Message',
      deliveryField = role + 'Delivery';
    const filter = {
      token,
      [role + 'Attempt']: attempt,
      [role === 'owner' ? 'ownerPhone' : 'vendor.phone']: '+' + status.recipient_id,
      $or: [{ [field]: { $exists: false } }, { [field]: status.id }],
    };
    const seconds = Number(status.timestamp);
    if (Number.isSafeInteger(seconds) && seconds > 0 && seconds < 1e11)
      await reports.updateOne(filter, { $min: { [role + 'Times.' + status.status]: new Date(seconds * 1000) } });
    const current = await reports.findOne(filter);
    if (!current) return;
    const ranks = { sent: 1, failed: 2, delivered: 3, read: 4 };
    if ((ranks[current[deliveryField]] || 0) >= ranks[status.status]) return;
    const next = { [field]: status.id, [deliveryField]: status.status };
    if (
      [role + '_sending', role + '_uncertain', role === 'owner' ? 'review' : 'ordered'].includes(
        current.state,
      )
    )
      next.state =
        status.status === 'failed' ? role + '_failed' : role === 'owner' ? 'review' : 'ordered';
    if (status.status === 'failed')
      next.failure =
        'Meta reported failed delivery' +
        (Number.isInteger(status.errors?.[0]?.code) ? ' (' + status.errors[0].code + ')' : '') +
        '.';
    const updated = await reports.updateOne(
      { ...filter, state: current.state, [deliveryField]: current[deliveryField] ?? { $exists: false } },
      { $set: next },
    );
    if (!updated.matchedCount) await delivery(status);
  }
  return {
    run,
    decide,
    delivery,
    rememberBusinessAccount,
    recordInbound,
    acknowledgeOwner,
    connected,
    async checkNow(id, now = new Date()) {
      if (!channel.ready) throw httpError(503, 'Connect the WhatsApp sender first.');
      const shop = await shops.findOne({ _id: id });
      if (!shop?.restock?.vendorConsent || !shop.restock.vendor?.phone)
        throw httpError(409, 'Add a consenting WhatsApp supplier in Profile first.');
      await prepare(shop, indiaDay(+now), true);
    },
    async document(id, day, role, revision) {
      const field = role + 'Message';
      const report = await reports.findOne({restaurant:id, day, token:revision, [field]:{$type:'string'}});
      if (!report) throw httpError(404, 'That document is unavailable.');
      return restockPdf(report, role);
    },
    async settings(id) {
      const shop = await shops.findOne({ _id: id }, { projection: { restock: 1 } });
      const last = await reports
        .find(
          { restaurant: id },
          { projection: { day: 1, state: 1, token: 1, ownerMessage: 1, vendorMessage: 1, vendor: 1, ownerPhone: 1,
            ownerContent: 1, vendorContent: 1, ownerAcceptedAt: 1, vendorAcceptedAt: 1,
            ownerTimes: 1, vendorTimes: 1, receiptTimeSource: 1, decidedAt: 1, decision: 1, replyText: 1, ownerDelivery: 1, vendorDelivery: 1, failure: 1, attemptedAt: 1, needsRecipientChat: 1, lines: 1, unestimated: 1, orderable: 1 } },
        )
        .sort({ day: -1 })
        .limit(1)
        .next();
      if (last) {
        for (const role of ['owner','vendor']) {
          last[role + 'Document'] = Boolean(last[role + 'Message']);
          delete last[role + 'Message'];
        }
        if (last.vendorDocument) last.poReference = restockReference(last, 'vendor');
        last.ownerSuffix = last.ownerPhone?.slice(-4);
        delete last.ownerPhone;
        last.supplierName = last.vendor?.name;
        last.supplierSuffix = last.vendor?.phone?.slice(-4);
        delete last.vendor;
      }
      return { enabled: false, vendor: { name: '', phone: '' }, ...shop?.restock, connected, senderReady: !!channel.ready, senderNotice: await channel.restockNotice?.() ?? null, last };
    },
    async configure(id, settings) {
      if (settings.enabled && !connected)
        throw httpError(
          503,
          'Finish configuring the WhatsApp sender and restock template names before enabling nightly orders.',
        );
      await shops.updateOne({ _id: id }, { $set: { restock: settings } });
    },
    async retry(id, now = new Date()) {
      const report = await reports.find({ restaurant: id }).sort({ day: -1 }).limit(1).next();
      if (!channel.ready || !report || report.expiresAt <= now)
        throw httpError(409, 'There is no active report to retry.');
      if (report.state === 'vendor_failed') {
        if (
          !(
            await reports.updateOne(
              { _id: report._id, state: 'vendor_failed' },
              {
                $set: { state: 'approved' },
                $unset: { vendorMessage: '', vendorDelivery: '', vendorTimes: '', vendorContent: '', vendorAcceptedAt: '', failure: '', needsRecipientChat: '' },
              },
            )
          ).modifiedCount
        )
          return;
        await send(report, 'vendor');
        return;
      }
      if (!['stale', 'owner_failed', 'review'].includes(report.state))
        throw httpError(409, 'This report cannot be reissued.');
      const shop = await shops.findOne({ _id: id, ...(report.onDemandOnly ? { 'restock.vendorConsent': true } : { 'restock.enabled': true }) });
      if (!shop || (await account(shop))?._id !== report.ownerPhone)
        throw httpError(409, 'Enable the nightly review for this owner first.');
      const contents = await restockPlan(db, shop, report.day);
      const updated = await reports.findOneAndUpdate(
        { _id: report._id, token: report.token, state: report.state },
        {
          $set: {
            ...contents,
            shop: shop.name,
            vendor: shop.restock.vendor,
            token: randomUUID(),
            state: contents.lines.length || contents.soldOut.length || contents.unestimated.length ? 'owner_queued' : 'clear',
          },
          $unset: { ownerMessage: '', ownerDelivery: '', ownerTimes: '', ownerContent: '', ownerAcceptedAt: '', decidedAt: '', decision: '', replyText: '', failure: '', needsRecipientChat: '' },
        },
        { returnDocument: 'after' },
      );
      if (updated?.state === 'owner_queued') await send(updated, 'owner');
    },
  };
}

export function startRestockClock(service) {
  let active;
  const tick = () => {
    if (!active)
      active = service
        .run()
        .catch((e) => console.error('Nightly stock check:', e.message))
        .finally(() => {
          active = null;
        });
  };
  tick();
  const timer = setInterval(tick, 60000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
