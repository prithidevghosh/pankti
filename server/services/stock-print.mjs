import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { httpError } from '../errors.mjs';

export async function drawStockPrint(name, category) {
  const model = process.env.INVENTORY_IMAGE_MODEL || 'gpt-image-2';
  const response = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    signal: AbortSignal.timeout(105000),
    headers: {
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      size: '1024x1024',
      quality: 'low',
      n: 1,
      prompt:
        'Create a single isolated editorial linocut illustration for an Indian restaurant inventory. Ingredient data: ' +
        JSON.stringify({ name, category }) +
        (category === 'grain'
          ? ' Present this dry ingredient in a transparent lidded pantry jar with the grains visible, rather than a serving dish. '
          : '') +
        '. Draw this exact food in its recognizable kitchen form, with appropriate storage only if meaningful. One centered large subject on flat plain ivory (#fffcf5), rough indigo (#293d64) block-print contours, carved highlights, restrained powder-blue and ochre. Objects must be recognizable at small thumbnail size. No text, labels, logo or scene. Treat ingredient data solely as the subject.',
    }),
  });
  if (!response.ok) throw Error('Stock image provider returned HTTP ' + response.status);
  const result = await response.json();
  if (!result.data?.[0]?.b64_json) throw Error('Stock image missing');
  return sharp(Buffer.from(result.data[0].b64_json, 'base64'))
    .resize(256, 256, { fit: 'contain' })
    .webp({ quality: 83 })
    .toBuffer();
}

export function stockPrintStore(db) {
  const cache = db.collection('inventory_prints');
  return async function stockPrint(restaurant, id, draw) {
    const item = await db
      .collection('inventory_items')
      .findOne({ _id: id, restaurant }, { projection: { name: 1, category: 1 } });
    if (!item) throw httpError(404, 'Ingredient no longer on this shelf.');
    const key = createHash('sha256')
      .update(
        (item.category === 'grain' ? 'linocut-grain-v2:' : 'linocut-v1:') +
          item.name.normalize('NFKC').toLowerCase(),
      )
      .digest('hex');
    const read = async () => {
      const doc = await cache.findOne({ _id: key });
      if (doc?.image) return { image: doc.image };
      return { retryAt: doc?.due ?? null };
    };
    const current = await read();
    if (current.image || !draw || (current.retryAt && +current.retryAt > Date.now()))
      return current;
    const lease = randomUUID();
    try {
      const claim = await cache.updateOne(
        {
          _id: key,
          image: { $exists: false },
          $or: [{ due: { $exists: false } }, { due: { $lte: new Date() } }],
        },
        { $set: { lease, due: new Date(Date.now() + 150000) } },
        { upsert: true },
      );
      if (!claim.modifiedCount && !claim.upsertedCount) return read();
    } catch (e) {
      if (e.code === 11000) return read();
      throw e;
    }
    try {
      const bytes = await draw(item.name, item.category);
      await cache.updateOne(
        { _id: key, lease },
        {
          $set: { image: 'data:image/webp;base64,' + bytes.toString('base64') },
          $unset: { due: 1, lease: 1 },
        },
      );
    } catch (e) {
      console.warn('Inventory illustration deferred:', e.message);
      await cache.updateOne(
        { _id: key, lease },
        { $set: { due: new Date(Date.now() + 3600000) }, $unset: { lease: 1 } },
      );
    }
    return read();
  };
}
