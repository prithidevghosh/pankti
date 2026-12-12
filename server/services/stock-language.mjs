import { createHash } from 'node:crypto';
import { z } from 'zod';
import { httpError } from '../errors.mjs';

export const stockGroups = [
  'produce',
  'grain',
  'oil',
  'liquid',
  'spice',
  'dairy',
  'protein',
  'packaged',
];
const latin = z
  .string()
  .trim()
  .min(1)
  .regex(/^(?=.*\p{Script=Latin})[\p{Script=Latin}\p{M}\d\p{P}\p{Zs}+&°%]+$/u);
const translated = z.object({
  index: z.number().int(),
  name: latin.max(160).nullable(),
  unit: latin.max(60).nullable(),
  category: z.enum(stockGroups),
});
const key = (shop, name, unit) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        shop,
        name.normalize('NFKC').trim().toLowerCase(),
        unit?.normalize('NFKC').trim().toLowerCase() ?? null,
      ]),
    )
    .digest('hex');
export async function englishStockLines(db, shop, lines, understand) {
  const cache = db.collection('inventory_labels');
  const ids = lines.map((row) => key(shop, row.name, row.unit));
  const known = new Map(
    (await cache.find({ _id: { $in: ids } }).toArray()).map((doc) => [doc._id, doc]),
  );
  const missing = new Map();
  lines.forEach((row, i) => {
    if (!known.has(ids[i])) missing.set(ids[i], { name: row.name, unit: row.unit });
  });
  if (missing.size) {
    const labels = [...missing.values()].map((entry, index) => ({ ...entry, index }));
    const vocabulary = await db
      .collection('inventory_items')
      .find({ restaurant: shop, englishLabel: true }, { projection: { _id: 0, name: 1 } })
      .limit(250)
      .toArray();
    const result = await understand('inventoryLabels', '', {
      labels,
      vocabulary: vocabulary.map((item) => item.name),
    });
    const parsed = z.array(translated).safeParse(result.labels);
    if (
      !parsed.success ||
      parsed.data.length !== labels.length ||
      parsed.data.some((r, i) => r.index !== i || !r.name || (labels[i].unit != null && !r.unit))
    )
      throw httpError(
        422,
        'Ingredient or unit is unclear. Check its name and measurement before saving.',
      );
    const pairs = [...missing.keys()];
    for (const [i, row] of parsed.data.entries()) {
      const name = row.name.trim(),
        unit = labels[i].unit == null ? null : row.unit.trim();
      const value = { name, unit, category: row.category };
      for (const id of new Set([pairs[i], key(shop, name, unit)])) {
        try {
          await cache.updateOne({ _id: id }, { $setOnInsert: value }, { upsert: true });
        } catch (e) {
          if (e.code !== 11000) throw e;
        }
      }
    }
    for (const doc of await cache.find({ _id: { $in: pairs } }).toArray()) known.set(doc._id, doc);
  }
  return lines.map((r, i) => {
    const { name, unit, category } = known.get(ids[i]);
    return { ...r, name, unit, category };
  });
}
export function stockVoiceMode(draft) {
  if (!['receive', 'use', 'count'].includes(draft.mode))
    throw httpError(
      422,
      'Say what arrived, what was used, or how much is left. Record different kinds of changes separately.',
    );
  return draft.mode;
}
