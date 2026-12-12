import { metricRecipe, metricVersion, recipeRevision, stockBase } from './services/metric-recipe.mjs';
import { httpError } from './errors.mjs';
import { randomUUID } from 'node:crypto';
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
  return {
    async checkRecipes(restaurant, now = new Date()) {
      await menu.updateMany(
        {
          restaurant,
          recipe: { $exists: false },
          $or: [{ recipeWork: { $exists: false } }, { 'recipeWork.status': 'ready' }],
        },
        { $set: { recipeWork: queuedRecipe(now) } },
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
        { $set: { ['recipe.ingredients.' + index]: line } },
      );
      if (!changed.matchedCount) throw httpError(409, 'This recipe changed. Reopen the slip.');
    },
    async retryRecipe(restaurant, id) {
      return menu.updateOne(
        { restaurant, _id: id, 'recipeWork.status': { $in: ['failed', 'needs-review'] } },
        { $set: { recipeWork: queuedRecipe(new Date()) } },
      );
    },
    async runRecipe({ restaurant, lookup = researchRecipe, now = () => new Date() } = {}) {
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
          { sort: { 'recipeWork.dueAt': 1, _id: 1 }, returnDocument: 'after' },
        );
        if (!job) return false;
        const owner = { _id: job._id, restaurant: job.restaurant, 'recipeWork.token': token };
        if (job.recipeWork.attempts > 3) {
          await menu.updateOne(owner, { $set: { recipeWork: { status: 'failed' } } });
          return true;
        }
        let mapping;
        try {
          mapping = await lookup({ name: job.name, variant: job.variant, category: job.category });
        } catch (error) {
          const attempts = job.recipeWork.attempts;
          console.warn('Menu recipe lookup failed:', error.name);
          const retry =
            attempts < 3
              ? {
                  status: 'retrying',
                  attempts,
                  dueAt: new Date(+now() + 60000 * 2 ** (attempts - 1)),
                }
              : { status: 'failed' };
          await menu.updateOne(owner, { $set: { recipeWork: retry } });
          return true;
        }
        await menu.updateOne(owner, {
          $set: mapping
            ? { recipe: metricRecipe(mapping), recipeWork: { status: 'ready' } }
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
