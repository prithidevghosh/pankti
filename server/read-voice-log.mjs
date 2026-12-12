import { parseArgs } from 'node:util';
import { MongoClient } from 'mongodb';
import { databaseName, localUri } from './db/mongo.mjs';

const { values } = parseArgs({ options: {
  shops: { type: 'boolean' }, shop: { type: 'string' }, 'unclaimed-signup': { type: 'boolean' },
  task: { type: 'string' }, limit: { type: 'string', default: '30' }, help: { type: 'boolean' },
} });
const usage = [
  'npm run voice:log -- --shops',
  'npm run voice:log -- --shop SHOP_ID [--task inventory] [--limit 30]',
  'npm run voice:log -- --unclaimed-signup',
].join('\n');
const modes = [values.shops, values.shop, values['unclaimed-signup']].filter(Boolean);
const limit = Number(values.limit);
if (values.help || modes.length !== 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
  console.log(usage);
  process.exitCode = values.help ? 0 : 1;
} else {
  const client = new MongoClient(process.env.MONGODB_URI || localUri);
  try {
    await client.connect();
    const db = client.db(databaseName());
    const shops = db.collection('restaurants');
    if (values.shops) {
      for await (const row of shops.find({}, { projection: { name: 1 } }).sort({ name: 1 }))
        console.log(row._id, JSON.stringify(row.name));
    } else {
      const shop = values.shop && await shops.findOne({ _id: values.shop }, { projection: { owner: 1 } });
      if (values.shop && !shop) throw Error('Shop was not found in this database.');
      const filter = shop
        ? { $or: [{ restaurant: shop._id }, { restaurant: null, owner: shop.owner }] }
        : { restaurant: null, owner: null, task: 'signup' };
      filter.expiresAt = { $gt: new Date() };
      if (values.task && shop) filter.task = values.task;
      const rows = await db.collection('voice_log').find(filter, {
        projection: { owner: 0, restaurant: 0, expiresAt: 0 },
      }).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
      const attempts = rows.filter(r => r.task.startsWith('overview') && r.attempt).map(r => r.attempt);
      const turns = attempts.length && shop ? await db.collection('overview_questions').find(
        { restaurant: shop._id, _id: { $in: attempts } }, { projection: { playback: 1 } },
      ).toArray() : [];
      const byId = new Map(turns.map(turn => [turn._id, turn]));
      const activity = shop && !values.task && await db.collection('overview_voice_activity').findOne({ _id: shop._id });
      for (const event of activity?.events || []) {
        if (['micReady','speechDetected','captureExpired','micUnavailable'].includes(event.stage))
          rows.push({ createdAt: event.at, task: 'overviewMic', status: event.stage, attempt: event.attempt });
      }
      rows.sort((a, b) => b.createdAt - a.createdAt);
      for (const row of rows.slice(0, limit)) {
        const turn = byId.get(row.attempt);
        console.log(JSON.stringify({ ...row, ...(turn && { turnSaved: true, turnPlayback: turn.playback }) }));
      }
      if (!rows.length) console.log('No matching voice activity in this log.');
    }
  } finally {
    await client.close();
  }
}
