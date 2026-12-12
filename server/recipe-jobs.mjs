import { priorHouseholdWeights } from './services/household-measure.mjs';
import { batchDraft } from './services/house-batch.mjs';
import {
  metricRecipe,
  metricVersion,
  recipeRevision,
  stockBase,
} from './services/metric-recipe.mjs';
import { httpError } from './errors.mjs';
import { randomUUID } from 'node:crypto';
import {
  measureTargets,
  measureKey,
  researchMeasures,
  fillRecipeMeasures,
} from './services/measure-backfill.mjs';
import { researchRecipe } from './services/recipe-research.mjs';

export const menuDelay = 120000;
export const queuedRecipe = (dueAt = new Date(Date.now() + menuDelay)) => ({
  status: 'queued',
  dueAt,
  attempts: 0,
});
export const sameRecipe = (a, b) =>
  a && ['name', 'variant', 'category'].every((k) => a[k] === b[k]);

export function recipeJobs(db) {
  const menu = db.collection('menu');
  const leases = db.collection('menu_recipe_leases');
  const pantryFor = (restaurant) =>
    db
      .collection('inventory_items')
      .find({ restaurant }, { projection: { name: 1, unit: 1 } })
      .toArray();
  function measureJob(recipe, pantry, now) {
    const targets = measureTargets(recipe, pantry);
    if (!targets.length && !recipe.ingredients.some((i) => i.estimate)) return null;
    const key = measureKey(recipe, targets);
    const prior = recipe.measureReview;
    if (
      prior?.key === key &&
      (!prior.retryAt || (prior.conversionVersion === 3 && +prior.retryAt > +now))
    )
      return null;
    return { ...queuedRecipe(now), kind: 'measures', key };
  }
  return {
    async checkRecipes(restaurant, now = new Date(), dishId) {
      const scope = dishId ? { restaurant, _id: dishId } : { restaurant };
      await menu.updateMany(
        {
          ...scope,
          recipe: { $exists: false },
          $or: [{ recipeWork: { $exists: false } }, { 'recipeWork.status': 'ready' }],
        },
        { $set: { recipeWork: queuedRecipe(now) } },
      );
      const ready = {
        ...scope,
        recipe: { $exists: true },
        'recipe.house': { $exists: false },
        $or: [
          { 'recipeWork.status': 'ready' },
          { recipeWork: { $exists: false } },
          {
            'recipeWork.status': 'failed',
            'recipeWork.kind': 'measures',
            'recipeWork.retryAt': { $lte: now },
          },
        ],
      };
      const pantry = await pantryFor(restaurant);
      const updates = [];
      for await (const row of menu.find(ready, { projection: { recipe: 1 } })) {
        const work = measureJob(row.recipe, pantry, now);
        if (work)
          updates.push({
            updateOne: {
              filter: { ...ready, _id: row._id, recipe: row.recipe },
              update: { $set: { recipeWork: work } },
            },
          });
      }
      if (updates.length) await menu.bulkWrite(updates, { ordered: false });
      if (dishId)
        await menu.updateOne(
          { ...scope, 'recipeWork.kind': 'measures', 'recipeWork.status': 'queued' },
          { $set: { 'recipeWork.focused': true } },
        );
      // The active worker checks the durable backlog as soon as it finishes.
      if (
        await leases.findOne({ _id: restaurant, until: { $gt: now } }, { projection: { _id: 1 } })
      )
        return null;
      return this.nextRecipeDue(restaurant);
    },
    async nextRecipeDue(restaurant) {
      const row = await menu.findOne(
        { restaurant, 'recipeWork.dueAt': { $exists: true } },
        { sort: { 'recipeWork.dueAt': 1, _id: 1 }, projection: { 'recipeWork.dueAt': 1 } },
      );
      if (!row) return null;
      const lease = await leases.findOne({ _id: restaurant }, { projection: { until: 1 } });
      return {
        id: row._id,
        dueAt: new Date(Math.max(+row.recipeWork.dueAt, +(lease?.until ?? 0))),
      };
    },
    async draftView(restaurant, recipe) {
      const pantry = await pantryFor(restaurant);
      return { targets: measureTargets(recipe, pantry), draft: batchDraft(recipe, pantry) };
    },
    async recipeFor(restaurant, id) {
      const row = await menu.findOne(
        { _id: id, restaurant },
        {
          projection: {
            _id: 0,
            name: 1,
            variant: 1,
            category: 1,
            recipe: 1,
            'recipeWork.status': 1,
            'recipeWork.kind': 1,
          },
        },
      );
      if (row?.recipe && row.recipe.metricVersion !== metricVersion) {
        const normalized = metricRecipe(row.recipe);
        const changed = await menu.updateOne(
          { _id: id, restaurant, recipe: row.recipe },
          { $set: { recipe: normalized } },
        );
        if (!changed.matchedCount) return this.recipeFor(restaurant, id);
        row.recipe = normalized;
      }
      return row;
    },
    async setKitchenMeasure(restaurant, id, index, input) {
      const row = await this.recipeFor(restaurant, id),
        recipe = row?.recipe;
      if (recipe?.house || !recipe?.ingredients[index] || recipeRevision(recipe) !== input.revision)
        throw httpError(409, 'This recipe changed. Reopen the slip.');
      if (input.stockItem) {
        const item = await db
          .collection('inventory_items')
          .findOne({ _id: input.stockItem, restaurant });
        if (!item || item.unit !== stockBase(input.unit)[0])
          throw httpError(422, 'Choose a stock item measured in the same weight or volume.');
      }
      const line = {
        ...recipe.ingredients[index],
        quantity: input.quantity,
        unit: input.unit,
        maxQuantity: null,
        note: null,
        kitchen: true,
        convertedVolume: false,
        stockItem: input.stockItem ?? null,
      };
      const changed = await menu.updateOne(
        { _id: id, restaurant, recipe },
        { $set: { ['recipe.ingredients.' + index]: line, recipeWork: { status: 'ready' } } },
      );
      if (!changed.matchedCount) throw httpError(409, 'This recipe changed. Reopen the slip.');
    },
    async retryRecipe(restaurant, id) {
      const filter = {
        restaurant,
        _id: id,
        'recipeWork.status': { $in: ['failed', 'needs-review'] },
      };
      const work = queuedRecipe(new Date());
      return menu.updateOne(filter, [
        {
          $set: {
            recipeWork: {
              $cond: [
                { $eq: ['$recipeWork.kind', 'measures'] },
                { ...work, kind: 'measures' },
                work,
              ],
            },
          },
        },
      ]);
    },
    async runRecipe({
      restaurant,
      lookup = researchRecipe,
      enrich = researchMeasures,
      now = () => new Date(),
    } = {}) {
      const token = randomUUID();
      if (!restaurant) {
        const candidate = await menu.findOne(
          { 'recipeWork.dueAt': { $lte: now() } },
          { sort: { 'recipeWork.dueAt': 1, _id: 1 }, projection: { restaurant: 1 } },
        );
        if (!candidate) return false;
        restaurant = candidate.restaurant;
      }
      // Acquisition uses Mongo's unique _id index. An unexpired lease cannot
      // match the filter, and a competing upsert cannot insert the same shop.
      const leaseMs = 240000;
      const until = new Date(+now() + leaseMs);
      try {
        await leases.updateOne(
          { _id: restaurant, until: { $lte: now() } },
          { $set: { token, until } },
          { upsert: true },
        );
      } catch (error) {
        if (error.code === 11000) return false;
        throw error;
      }
      const renewal = setInterval(() => {
        leases
          .updateOne({ _id: restaurant, token }, { $set: { until: new Date(+now() + leaseMs) } })
          .catch((error) => console.warn('Menu recipe lease renewal:', error.name));
      }, 60000).unref();
      try {
        const job = await menu.findOneAndUpdate(
          { restaurant, 'recipeWork.dueAt': { $lte: now() } },
          {
            $set: {
              'recipeWork.status': 'researching',
              'recipeWork.token': token,
              'recipeWork.dueAt': until,
            },
            $inc: { 'recipeWork.attempts': 1 },
          },
          {
            sort: { 'recipeWork.focused': -1, 'recipeWork.dueAt': 1, _id: 1 },
            returnDocument: 'after',
          },
        );
        if (!job) return false;
        const owner = { _id: job._id, restaurant: job.restaurant, 'recipeWork.token': token };
        if (job.recipeWork.attempts > 3) {
          await menu.updateOne(owner, {
            $set: {
              recipeWork: {
                status: 'failed',
                ...(job.recipeWork.kind && {
                  kind: job.recipeWork.kind,
                  retryAt: new Date(+now() + 86400000),
                }),
              },
            },
          });
          return true;
        }
        let mapping;
        try {
          if (job.recipeWork.kind === 'measures') {
            const recipe = metricRecipe(job.recipe);
            if (!recipe || recipe.house) {
              await menu.updateOne(owner, { $set: { recipeWork: { status: 'ready' } } });
              return true;
            }
            const filled = await fillRecipeMeasures(
              recipe,
              job.name,
              await pantryFor(restaurant),
              async (request) => {
                if (!request.targets.some((t) => t.volumeMl > 0)) return enrich(request);
                const history = await menu
                  .find(
                    {
                      restaurant,
                      _id: { $ne: job._id },
                      'recipe.ingredients.estimate.kind': 'reference',
                    },
                    { projection: { 'recipe.ingredients': 1 } },
                  )
                  .toArray();
                const convert = priorHouseholdWeights(history.map((d) => d.recipe));
                const known = request.targets.map(convert).filter(Boolean);
                const rest = request.targets.filter((t) => !known.some((r) => r.index === t.index));
                return rest.length
                  ? known.concat(await enrich({ ...request, targets: rest }))
                  : known;
              },
              now,
            );
            let nextWork = { status: 'ready' };
            const retryAt = filled.measureReview.retryAt;
            if (filled.measureReview.remaining.length) {
              nextWork = {
                ...queuedRecipe(now()),
                kind: 'measures',
                focused: Boolean(job.recipeWork.focused),
                followup: Boolean(job.recipeWork.followup),
              };
            } else if (!job.recipeWork.followup && retryAt && +retryAt - +now() <= 15 * 60000) {
              // One unattended retry for a known volume. Later refreshes still respect the cooldown.
              nextWork = {
                ...queuedRecipe(retryAt),
                kind: 'measures',
                status: 'retrying',
                followup: true,
              };
            }
            const saved = await menu.updateOne(
              { ...owner, recipe: job.recipe },
              { $set: { recipe: filled, recipeWork: nextWork } },
            );
            if (!saved.matchedCount)
              await menu.updateOne(owner, {
                $set: { recipeWork: { ...queuedRecipe(now()), kind: 'measures' } },
              });
            return true;
          }
          mapping = await lookup({ name: job.name, variant: job.variant, category: job.category });
        } catch (error) {
          const attempts = job.recipeWork.attempts;
          console.warn('Menu recipe lookup failed:', error.name);
          const retry =
            attempts < 3
              ? {
                  ...(job.recipeWork.kind && {
                    kind: job.recipeWork.kind,
                    key: job.recipeWork.key,
                  }),
                  status: 'retrying',
                  attempts,
                  dueAt: new Date(+now() + 60000 * 2 ** (attempts - 1)),
                }
              : {
                  status: 'failed',
                  ...(job.recipeWork.kind && {
                    kind: job.recipeWork.kind,
                    retryAt: new Date(+now() + 86400000),
                  }),
                };
          await menu.updateOne(owner, { $set: { recipeWork: retry } });
          return true;
        }
        const normalized = metricRecipe(mapping);
        const followup = normalized && measureJob(normalized, await pantryFor(restaurant), now());
        await menu.updateOne(owner, {
          $set: mapping
            ? { recipe: normalized, recipeWork: followup || { status: 'ready' } }
            : { recipeWork: { status: 'needs-review' } },
        });
        return true;
      } finally {
        clearInterval(renewal);
        await leases.deleteOne({ _id: restaurant, token });
      }
    },
  };
}

// Mongo holds both the due date and the lease, so a restart or a second process is safe.
export function startRecipeWorker(store) {
  let stopped = false,
    timer,
    active;
  async function tick() {
    let delay = 4000;
    try {
      if (await store.runRecipe()) delay = 0;
    } catch (error) {
      console.warn('Menu recipe worker:', error.name);
    }
    if (!stopped) timer = setTimeout(start, delay).unref();
  }
  function start() {
    active = tick();
  }
  start();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
