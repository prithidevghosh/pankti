import { send } from '@vercel/queue';

export async function wakeRecipes(restaurant, next, continuation) {
  if (!next) return;
  await send(
    'menu-recipes',
    { restaurant },
    {
      delaySeconds: Math.max(0, Math.ceil((+next.dueAt - Date.now()) / 1000)),
      idempotencyKey: [restaurant, next.id, +next.dueAt, continuation || 'initial'].join('-'),
    },
  );
}
