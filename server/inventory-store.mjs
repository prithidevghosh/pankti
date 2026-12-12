import { indiaDay } from '../shared/menu-availability.mjs';
import { batchDraft } from './services/house-batch.mjs';
import { createHash } from 'node:crypto';
import { recipeRevision, stockBase } from './services/metric-recipe.mjs';
import { stockPrintStore } from './services/stock-print.mjs';
import { englishStockLines } from './services/stock-language.mjs';
import { normalizeLegacyInventory } from './services/legacy-stock.mjs';
import { z } from 'zod';
import { increment } from './db/mongo.mjs';
import { httpError } from './errors.mjs';

const label = (max) =>
  z
    .string()
    .normalize('NFKC')
    .trim()
    .min(1)
    .max(max)
    .transform((s) => s.replace(/\s+/g, ' '));
const units = new Map();
for (const [unit, factor, names] of [
  ['kg', 1, 'kg kgs kilo kilos kilogram kilograms'],
  ['kg', 0.001, 'g gm gms gram grams'],
  ['L', 1, 'l lt ltr ltrs liter liters litre litres'],
  ['L', 0.001, 'ml milliliter milliliters millilitre millilitres'],
  ['pcs', 1, 'pc pcs piece pieces nos each'],
  ['pack', 1, 'pack packs'],
  ['box', 1, 'box boxes'],
  ['bag', 1, 'bag bags'],
  ['bottle', 1, 'bottle bottles'],
  ['tin', 1, 'tin tins'],
])
  for (const name of names.split(' ')) units.set(name, { unit, factor });
const number = z.number().min(0).max(100000000);
const line = z.object({
  name: label(160),
  unit: label(60),
  quantity: number,
  threshold: number.optional(),
});
export const movement = z
  .object({
    request: z.uuid(),
    mode: z.enum(['receive', 'use', 'count']),
    source: z.enum(['manual', 'voice', 'bill']),
    billId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    billRevision: z.number().int().nonnegative().optional(),
    version: z.number().int().nonnegative(),
    lines: z.array(line).min(1).max(200),
  })
  .refine(
    (v) => (v.source === 'bill') === Boolean(v.billId) && (!v.billId || v.mode === 'receive'),
  );
const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const round = (n) => Math.round(n * 1e6) / 1e6;

export function stockIdentity(shop, name, unit) {
  const normalized = units.get(unit.toLowerCase()) ?? { unit: unit.toLowerCase(), factor: 1 };
  return { ...normalized, itemId: hash(shop, name.toLowerCase(), normalized.unit) };
}

// Calculate order usage from the active batch in the pantry’s base units.
async function orderPlan(db, session, bill, menu) {
  const pantry = await db
    .collection('inventory_items')
    .find({ restaurant: bill.restaurant }, { session, projection: { name: 1, unit: 1 } })
    .toArray();
  const issues = [],
    required = new Map();
  const recipes = [];
  for (const line of bill.lines) {
    const recipe = menu.get(line.item)?.recipe;
    const batch = recipe && batchDraft(recipe, pantry);
    const basis = recipe?.house ? 'kitchen' : batch?.lines.length ? 'draft' : 'missing';
    recipes.push({
      dish: line.item,
      basis,
      batch: recipe?.houseVersion || (basis === 'draft' ? recipeRevision(batch) : null),
    });
    if (!batch?.lines.length || !(batch.portions > 0)) {
      issues.push(line.name + ' · recipe unavailable');
      continue;
    }
    for (const ingredient of batch.lines) {
      if (ingredient.mode === 'omit') continue;
      if (ingredient.mode === 'pending') {
        issues.push(line.name + ' · set a batch measure for ' + ingredient.name);
        continue;
      }
      const [unit, factor] = stockBase(ingredient.unit);
      const name = ingredient.name.normalize('NFKC').trim().replace(/\s+/g, ' ');
      const itemId = ingredient.stockItem || stockIdentity(bill.restaurant, name, unit).itemId;
      const target = required.get(itemId) || { itemId, name, unit, needed: 0 };
      target.needed += (ingredient.quantity * factor * line.quantity) / batch.portions;
      required.set(itemId, target);
    }
  }
  const targets = [...required.values()].map((t) => ({ ...t, needed: round(t.needed) }));
  return { issues, targets, recipes };
}

async function stockDifference(db, session, restaurant, targets, previous, orderVersion, issues) {
  const changes = [],
    balances = [],
    notes = [];
  const next = new Map(targets.map((t) => [t.itemId, t]));
  for (const old of previous) {
    if (!next.has(old.itemId)) next.set(old.itemId, { ...old, needed: 0 });
  }
  const ids = [...next.keys()];
  const rows = await db
    .collection('inventory_items')
    .find({ restaurant, _id: { $in: ids } }, { session })
    .toArray();
  const pantry = new Map(rows.map((r) => [r._id, r]));
  for (const t of targets)
    if (pantry.get(t.itemId)?.unit !== t.unit)
      issues.push(t.name + ' · link a stock item measured in ' + t.unit);
  const partial = issues.length > 0;
  const countedItems = new Set(
    orderVersion == null || !ids.length
      ? []
      : await db.collection('inventory_entries').distinct(
          'changes.itemId',
          {
            restaurant,
            mode: 'count',
            version: { $gt: orderVersion },
            'changes.itemId': { $in: ids },
          },
          { session },
        ),
  );
  for (const t of next.values()) {
    const old = previous.find((p) => p.itemId === t.itemId);
    const prior = old?.needed ?? 0,
      booked = old?.booked ?? 0;
    // An unresolved recipe may still refer to this ingredient. Defer credits
    // until the complete replacement recipe is known.
    const needed = partial ? Math.max(prior, t.needed) : t.needed;
    if (partial && prior > t.needed)
      notes.push(t.name + ' · credit deferred until all ingredients are resolved');
    const difference = round(needed - prior);
    const stock = pantry.get(t.itemId);
    if (!stock || stock.unit !== t.unit) {
      if (old) balances.push(old);
      continue;
    }
    const counted = difference !== 0 && countedItems.has(t.itemId);
    const delta = counted
      ? 0
      : difference >= 0
        ? -Math.min(stock.quantity, difference)
        : Math.max(0, round(booked - needed));
    if (counted) notes.push(stock.name + ' · covered by a later shelf count');
    if (difference > 0 && !counted && stock.quantity < difference)
      notes.push(
        stock.name + ' · short by ' + round(difference - stock.quantity) + ' ' + stock.unit,
      );
    if (delta)
      changes.push({
        itemId: t.itemId,
        name: stock.name,
        unit: stock.unit,
        before: stock.quantity,
        after: round(stock.quantity + delta),
        delta: round(delta),
      });
    balances.push({
      itemId: t.itemId,
      name: stock.name,
      unit: stock.unit,
      needed,
      booked: round(booked - delta),
    });
  }
  return { changes, balances, notes };
}
async function applyDifference(db, session, restaurant, created, changes) {
  if (changes.length)
    await db.collection('inventory_items').bulkWrite(
      changes.map((c) => ({
        updateOne: {
          filter: { _id: c.itemId, restaurant },
          update: { $set: { quantity: c.after, updated: created } },
        },
      })),
      { session },
    );
}
export async function recordOrderUsage(db, session, bill, menu) {
  const { restaurant, created } = bill;
  const version = await increment(db, session, 'inventory:' + restaurant);
  const { issues, targets, recipes } = await orderPlan(db, session, bill, menu);
  const { changes, balances, notes } = await stockDifference(
    db,
    session,
    restaurant,
    targets,
    [],
    null,
    issues,
  );
  await applyDifference(db, session, restaurant, created, changes);
  await db.collection('inventory_entries').insertOne(
    {
      _id: 'order:' + bill._id,
      restaurant,
      created,
      version,
      source: 'order',
      mode: 'use',
      recipes,
      orderNumber: bill.number,
      changes,
      issues: [...issues, ...notes],
      pending: issues.length > 0,
      balances,
    },
    { session },
  );
}

export function inventoryStore(db, transaction) {
  const stock = db.collection('inventory_items'),
    history = db.collection('inventory_entries');
  const invoices = db.collection('vendor_invoices');
  return {
    async dailyUsage(restaurant, date, days = 1) {
      const midnight = Date.parse(date + 'T00:00:00+05:30');
      const dayMs = 86400000;
      const first = midnight - (days - 1) * dayMs;
      const created = { $gte: new Date(first).toISOString(), $lt: new Date(midnight + dayMs).toISOString() };
      const byDate = new Map(Array.from({ length: days }, (_, i) => [
        indiaDay(first + i * dayMs), { orders: 0, incompleteOrders: 0, ingredients: new Map() }
      ]));
      const entries = history.find({ restaurant, created, mode: 'use', source: { $in: ['order', 'manual', 'voice'] } },
        { projection: { created: 1, source: 1, balances: 1, changes: 1, issues: 1, pending: 1 } });
      for await (const entry of entries) {
        const day = byDate.get(indiaDay(Date.parse(entry.created)));
        const ingredients = day.ingredients;
        const sale = entry.source === 'order';
        // Reconciliation updates the original order's balances, including returns to stock.
        const lines = sale && entry.balances ? entry.balances : entry.changes.map(c => ({ ...c, booked: -c.delta, needed: -c.delta }));
        if (sale) {
          day.orders++;
          if ((entry.pending ?? Boolean(entry.issues?.length)) || lines.some(l => l.needed > l.booked)) day.incompleteOrders++;
        }
        for (const l of lines) {
          if (!l.needed && !l.booked) continue;
          const key = l.itemId;
          const item = ingredients.get(key) ?? { name: l.name, unit: l.unit, sales: 0, kitchen: 0, short: 0 };
          if (sale) {
            item.sales = round(item.sales + l.booked);
            item.short = round(item.short + Math.max(0, l.needed - l.booked));
          } else item.kitchen = round(item.kitchen + l.booked);
          ingredients.set(key, item);
        }
      }
      const trend = Array.from(byDate, ([date, day]) => ({
        date, orders: day.orders, incompleteOrders: day.incompleteOrders,
        ingredients: [...day.ingredients.values()].sort((a, b) => a.name.localeCompare(b.name))
      }));
      return days === 1 ? trend[0] : { ...trend.at(-1), trend };
    },
    pendingOrders: (restaurant, before = Number.MAX_SAFE_INTEGER) =>
      history
        .find(
          {
            restaurant,
            source: 'order',
            orderNumber: { $lt: before },
            $or: [
              { pending: true },
              { pending: { $exists: false }, 'issues.0': { $exists: true } },
            ],
          },
          { projection: { orderNumber: 1, issues: 1 } },
        )
        .sort({ orderNumber: -1 })
        .limit(31)
        .toArray(),
    reviewOrder: (restaurant, number, token) =>
      transaction(async (session) => {
        const bill = await db.collection('bills').findOne({ restaurant, number }, { session });
        if (!bill) throw httpError(404, 'Order not found.');
        const entry = await history.findOne({ _id: 'order:' + bill._id, restaurant }, { session });
        if (!entry)
          throw httpError(
            409,
            'This order predates inventory tracking. Use a shelf count to establish its balance.',
          );
        const items = await db
          .collection('menu')
          .find({ restaurant, _id: { $in: bill.lines.map((l) => l.item) } }, { session })
          .toArray();
        const { issues, targets, recipes } = await orderPlan(
          db,
          session,
          bill,
          new Map(items.map((r) => [r._id, r])),
        );
        const previous =
          entry.balances ||
          entry.changes.map((c) => ({ ...c, needed: -c.delta, booked: -c.delta }));
        const result = await stockDifference(
          db,
          session,
          restaurant,
          targets,
          previous,
          entry.version,
          issues,
        );
        const revision = recipeRevision([entry._id, entry.reviewVersion, recipes, issues, result]);
        const response = {
          number,
          issues,
          notes: result.notes,
          posted: previous
            .filter((i) => i.booked > 0)
            .map(({ name, unit, booked }) => ({ name, unit, booked })),
          changes: result.changes,
          revision,
          dishes: bill.lines.map((l) => ({ id: l.item, name: l.name, quantity: l.quantity })),
          changed:
            recipeRevision(previous) !== recipeRevision(result.balances) ||
            JSON.stringify(issues) !== JSON.stringify(entry.pendingIssues ?? entry.issues),
        };
        if (!token || !response.changed) return response;
        const receipt = await history.findOne(
          { _id: 'review:' + token, restaurant, orderNumber: number },
          { session },
        );
        if (receipt) return { ...response, duplicate: true };
        if (revision !== token)
          throw httpError(409, 'Stock or the recipe changed. Review the new difference.');
        const version = await increment(db, session, 'inventory:' + restaurant),
          created = new Date().toISOString();
        await applyDifference(db, session, restaurant, created, result.changes);
        await history.insertOne(
          {
            _id: 'review:' + token,
            restaurant,
            created,
            version,
            source: 'recipe-correction',
            mode: 'use',
            orderNumber: number,
            recipes,
            changes: result.changes,
            issues: [...issues, ...result.notes],
          },
          { session },
        );
        await history.updateOne(
          { _id: entry._id, restaurant },
          {
            $set: {
              balances: result.balances,
              pending: issues.length > 0,
              pendingIssues: issues,
              reviewVersion: version,
            },
          },
          { session },
        );
        return { ...response, saved: true };
      }),
    stockPrint: stockPrintStore(db),
    englishStockLines: (shop, lines, understand) => englishStockLines(db, shop, lines, understand),
    ensureEnglishInventory: (shop, understand) =>
      normalizeLegacyInventory(db, transaction, shop, understand, stockIdentity),
    inventoryNames: (restaurant) => stock.distinct('name', { restaurant }),
    inventory: (restaurant) =>
      transaction(async (session) => {
        const items = await stock
          .find({ restaurant }, { session, projection: { restaurant: 0 } })
          .sort({ name: 1 })
          .toArray();
        const activity = await history
          .find({ restaurant }, { session, projection: { restaurant: 0, fingerprint: 0 } })
          .sort({ version: -1 })
          .limit(30)
          .toArray();
        const pending = await invoices
          .find(
            { restaurant, inventoryReceipt: { $exists: false } },
            { session, projection: { source: 0, restaurant: 0 } },
          )
          .sort({ created: 1 })
          .limit(50)
          .toArray();
        return { items, activity, pending, version: activity[0]?.version ?? 0 };
      }),
    postInventory: (restaurant, data) =>
      transaction(async (session) => {
        const version = await increment(db, session, 'inventory:' + restaurant);
        const _id = hash(restaurant, data.billId || data.request);
        const fingerprint = hash(data.mode, data.source, data.lines);
        const prior = await history.findOne({ _id, restaurant }, { session });
        if (prior) {
          if (!data.billId && prior.fingerprint !== fingerprint)
            throw httpError(409, 'This request already recorded a different stock change.');
          return { duplicate: true };
        }
        if (data.mode === 'count') {
          const last = await history.findOne(
            { restaurant },
            { session, sort: { version: -1 }, projection: { version: 1 } },
          );
          if (data.version !== (last?.version ?? 0))
            throw httpError(
              409,
              'Stock changed while you were counting. Reopen the count and check the new balance.',
            );
        }
        let vendor, billNumber, billSignature;
        if (data.billId) {
          const bill = await invoices.findOne(
            { restaurant, _id: data.billId },
            { session, projection: { source: 0 } },
          );
          if (!bill) throw httpError(404, 'Bill not found in this shop.');
          if (bill.revision !== data.billRevision)
            throw httpError(
              409,
              'The delivery check changed. Reopen this bill to review the received quantities.',
            );
          vendor = bill.vendor;
          billNumber = bill.number;
          // A scan and a PDF of the same numbered bill may have different file hashes.
          // Compare the original bill lines as well, since vendors can reuse numbers.
          if (vendor && billNumber) {
            const clean = (s) =>
              s?.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') ?? null;
            const signatureLines = bill.lines
              .map((l) => JSON.stringify([clean(l.name), l.quantity, clean(l.unit), l.ratePaise]))
              .sort();
            billSignature = hash(clean(vendor), clean(billNumber), signatureLines);
            const copy = await history.findOne(
              { restaurant, billSignature },
              { session, projection: { _id: 1 } },
            );
            if (copy) {
              await invoices.updateOne(
                { restaurant, _id: data.billId },
                { $set: { inventoryReceipt: copy._id } },
                { session },
              );
              return { duplicate: true };
            }
          }
          await invoices.updateOne(
            { restaurant, _id: data.billId },
            { $set: { inventoryReceipt: _id } },
            { session },
          );
        }
        const changes = [],
          counted = new Set(),
          created = new Date().toISOString();
        for (const row of data.lines) {
          const { unit, factor, itemId } = stockIdentity(restaurant, row.name, row.unit);
          const quantity = round(row.quantity * factor);
          if (
            (!quantity && data.mode !== 'count' && !data.billId) ||
            (!quantity && row.quantity > 0)
          )
            throw httpError(422, 'Enter a measurable quantity for ' + row.name + '.');
          if (data.mode === 'count' && counted.has(itemId))
            throw httpError(422, 'Enter one final count for ' + row.name + '.');
          counted.add(itemId);
          const old = await stock.findOne({ restaurant, _id: itemId }, { session });
          const before = old?.quantity ?? 0;
          const after = round(
            data.mode === 'count'
              ? quantity
              : before + (data.mode === 'use' ? -quantity : quantity),
          );
          if (after < 0)
            throw httpError(
              422,
              'Only ' + before + ' ' + unit + ' of ' + row.name + ' is on hand.',
            );
          if (!Number.isSafeInteger(Math.round(after * 1e6)))
            throw httpError(422, 'Quantity exceeds the supported stock balance.');
          const name = old?.name ?? row.name;
          await stock.updateOne(
            { restaurant, _id: itemId },
            {
              $set: {
                name,
                ...(row.category && { category: row.category, englishLabel: true }),
                unit,
                quantity: after,
                updated: created,
                threshold:
                  row.threshold === undefined
                    ? (old?.threshold ?? null)
                    : round(row.threshold * factor),
              },
              ...(old?.simulatedOpening && data.mode === 'count' && { $unset: { simulatedOpening: '' } }),
            },
            { upsert: true, session },
          );
          changes.push({
            itemId,
            name,
            unit,
            before,
            after,
            delta: round(after - before),
            ...(data.mode === 'count' && { opening: !old }),
          });
        }
        await history.insertOne(
          {
            _id,
            restaurant,
            created,
            version,
            mode: data.mode,
            source: data.source,
            fingerprint,
            ...(data.billId
              ? {
                  billId: data.billId,
                  vendor,
                  billNumber,
                  ...(billSignature ? { billSignature } : {}),
                }
              : {}),
            changes,
          },
          { session },
        );
        return { duplicate: false };
      }),
  };
}
