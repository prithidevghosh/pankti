import { householdMeasure } from './household-measure.mjs';
import { z } from 'zod';
import {
  metricUnits,
  stockBase,
  recipeRevision,
  metricRecipe,
  matchingPantryItem,
  midpoint,
  volumeMl,
  powderedForm,
} from './metric-recipe.mjs';
import { httpError } from '../errors.mjs';

const quantity = z.number().min(0.000001).max(1e8);
const row = z
  .object({
    name: z.string().normalize('NFKC').trim().min(1).max(220),
    mode: z.enum(['track', 'pending', 'omit']),
    quantity: quantity.nullable(),
    unit: z.enum(metricUnits).nullable(),
    stockItem: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .refine(
    (i) => i.mode !== 'track' || (i.quantity && i.unit),
    'A tracked ingredient needs a metric batch quantity.',
  );
export const houseBatch = z.object({
  portions: quantity.max(10000),
  lines: z.array(row).min(1).max(200),
});
export const batchSave = z.object({
  revision: z.string().length(64).nullable(),
  batch: houseBatch,
});
export const voiceChanges = z.object({
  portions: quantity.max(10000).nullable(),
  question: z.string().nullable(),
  changes: z
    .array(
      z.object({
        index: z.number().int().nonnegative().nullable(),
        name: z.string().trim().min(1).max(220).nullable(),
        mode: z.enum(['track', 'pending', 'omit']).nullable(),
        quantity: quantity.nullable(),
        unit: z.enum(metricUnits).nullable(),
      }),
    )
    .max(200),
});

export function batchDraft(recipe, pantry = []) {
  if (recipe?.house) return recipe.house;
  return {
    portions: recipe?.portions || 1,
    lines: (metricRecipe(recipe)?.ingredients || []).map((i) => {
      const prior = i.estimate;
      const stock = matchingPantryItem(i.name, pantry);
      const estimate = i.kitchen
        ? null
        : prior?.form || prior?.unit === 'g'
          ? prior
          : (householdMeasure(i, stock?.unit) ?? prior);
      const uncheckedVolume =
        !i.kitchen &&
        !estimate?.form &&
        (volumeMl(i) != null || stockBase(estimate?.unit)?.[0] === 'L');
      const needsWeight =
        !i.kitchen && powderedForm(i.name) && stockBase(estimate?.unit ?? i.unit)?.[0] !== 'kg';
      const pending = needsWeight || (uncheckedVolume && stockBase(estimate?.unit)?.[0] !== 'kg');
      const quantity = pending ? null : (estimate?.quantity ?? midpoint(i) ?? null);
      const unit = pending ? null : (estimate?.unit ?? i.unit ?? null);
      const matched = unit && matchingPantryItem(i.name, pantry, stockBase(unit)?.[0]);
      return {
        name: i.name,
        mode: quantity == null ? 'pending' : 'track',
        quantity,
        unit,
        stockItem: i.stockItem ?? matched?._id ?? estimate?.stockItem ?? null,
      };
    }),
  };
}

export function houseBatchStore(db, transaction) {
  return {
    confirmBatch: (restaurant, id, input) =>
      transaction(async (session) => {
        const menu = db.collection('menu'),
          filter = { _id: id, restaurant };
        const dish = await menu.findOne(filter, { session });
        if (!dish) throw httpError(404, 'Menu item not found.');
        const recipe = metricRecipe(dish.recipe);
        const batch = input.batch;
        if (recipe?.house && recipeRevision(recipe.house) === recipeRevision(batch))
          return { saved: true };
        if ((recipe ? recipeRevision(recipe) : null) !== input.revision)
          throw httpError(409, 'The recipe changed. Reopen the slip to review it.');
        const stock = db.collection('inventory_items');
        const linked = batch.lines.filter((i) => i.mode === 'track' && i.stockItem);
        const pantry = await stock
          .find(
            { restaurant, _id: { $in: linked.map((i) => i.stockItem) } },
            { session, projection: { unit: 1 } },
          )
          .toArray();
        const units = new Map(pantry.map((i) => [i._id, i.unit]));
        for (const line of linked)
          if (units.get(line.stockItem) !== stockBase(line.unit)[0])
            throw httpError(422, 'Check the stock item and unit for ' + line.name + '.');
        const houseVersion = recipeRevision([restaurant, id, batch]);
        await db
          .collection('kitchen_batches')
          .updateOne(
            { _id: houseVersion, restaurant },
            { $setOnInsert: { dish: id, batch, created: new Date() } },
            { session, upsert: true },
          );
        const next = {
          ...(recipe ||
            metricRecipe({ portions: batch.portions, portion: 'Kitchen batch', ingredients: [] })),
          house: batch,
          houseVersion,
        };
        await menu.updateOne(
          filter,
          { $set: { recipe: next, recipeWork: { status: 'ready' } } },
          { session },
        );
        return { saved: true };
      }),
  };
}
