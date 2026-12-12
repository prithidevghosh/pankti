import { createHash } from 'node:crypto';
import { metricRecipe, stockBase } from './services/metric-recipe.mjs';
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

function stockIdentity(shop, name, unit) {
  const normalized = units.get(unit.toLowerCase()) ?? { unit: unit.toLowerCase(), factor: 1 };
  return { ...normalized, itemId: hash(shop, name.toLowerCase(), normalized.unit) };
}

// The caller owns the bill transaction. A retry either sees the issued bill or
// replays both writes after an aborted attempt.
export async function recordOrderUsage(db, session, bill, menu) {
  const { restaurant, created } = bill;
  const stock = db.collection('inventory_items');
  const issues = [],
    changes = [],
    required = new Map();
  for (const line of bill.lines) {
    const recipe = metricRecipe(menu.get(line.item)?.recipe);
    if (!(recipe?.portions > 0)) {
      issues.push(line.name + ' · no recipe yield recorded');
      continue;
    }
    for (const ingredient of recipe.ingredients) {
      const base = stockBase(ingredient.unit);
      const label = line.name + ' · ' + ingredient.name;
      if (!base || !(ingredient.quantity > 0) || ingredient.maxQuantity > ingredient.quantity) {
        issues.push(label + ' · set a batch measure on the recipe slip');
        continue;
      }
      const [unit, factor] = base;
      const name = ingredient.name.normalize('NFKC').trim().replace(/\s+/g, ' ');
      const id = ingredient.stockItem || stockIdentity(restaurant, name, unit).itemId;
      const target = required.get(id) || { name, unit, quantity: 0 };
      target.quantity += (ingredient.quantity * factor * line.quantity) / recipe.portions;
      required.set(id, target);
    }
  }
  const version = await increment(db, session, 'inventory:' + restaurant);
  for (const [itemId, target] of required) {
    const row = await stock.findOne({ restaurant, _id: itemId, unit: target.unit }, { session });
    const needed = round(target.quantity);
    if (!row) {
      issues.push(
        target.name +
          ' · link a stock item on the recipe slip (' +
          needed +
          ' ' +
          target.unit +
          ' needed)',
      );
      continue;
    }
    const before = row.quantity,
      after = round(Math.max(0, before - needed));
    if (before < needed)
      issues.push(row.name + ' · short by ' + round(needed - before) + ' ' + row.unit);
    if (before === after) continue;
    await stock.updateOne(
      { restaurant, _id: itemId },
      { $set: { quantity: after, updated: created } },
      { session },
    );
    changes.push({
      itemId,
      name: row.name,
      unit: row.unit,
      before,
      after,
      delta: round(after - before),
    });
  }
  await db.collection('inventory_entries').insertOne(
    {
      _id: 'order:' + bill._id,
      restaurant,
      created,
      version,
      source: 'order',
      mode: 'use',
      orderNumber: bill.number,
      changes,
      issues,
    },
    { session },
  );
}

export function inventoryStore(db, transaction) {
  const stock = db.collection('inventory_items'),
    history = db.collection('inventory_entries');
  const invoices = db.collection('vendor_invoices');
  return {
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
            },
            { upsert: true, session },
          );
          changes.push({ itemId, name, unit, before, after, delta: round(after - before) });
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
