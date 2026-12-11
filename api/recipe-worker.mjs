import { handleCallback } from '@vercel/queue';
import { connect } from '../server/db/mongo.mjs';
import { recipeJobs } from '../server/recipe-jobs.mjs';
import { wakeRecipes } from '../server/recipe-queue.mjs';

let connection;
export const POST = handleCallback(
  async ({ restaurant }, metadata) => {
    if (typeof restaurant !== 'string' || !restaurant) throw Error('Missing recipe shop');
    connection ??= connect().catch((error) => {
      connection = undefined;
      throw error;
    });
    const { db } = await connection;
    const jobs = recipeJobs(db);
    await jobs.runRecipe({ restaurant });
    await wakeRecipes(restaurant, await jobs.nextRecipeDue(restaurant), metadata.messageId);
  },
  { visibilityTimeoutSeconds: 180 },
);
