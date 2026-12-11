import { z } from 'zod';
import { movement } from '../inventory-store.mjs';
import { voiceInput } from '../services/voice-input.mjs';
import { httpError } from '../errors.mjs';

export function registerInventory(app, { store, requireRestaurant, upload, speech, understand }) {
  app.get('/api/inventory', async (req, res) =>
    res.json(await store.inventory(requireRestaurant(req).id)),
  );
  app.post('/api/inventory/entries', async (req, res) =>
    res.json(await store.postInventory(requireRestaurant(req).id, movement.parse(req.body))),
  );
  app.post('/api/inventory/voice', upload.single('audio'), async (req, res) => {
    const restaurant = requireRestaurant(req).id;
    const mode = z.enum(['receive', 'use', 'count']).parse(req.body.mode);
    if (!req.file?.size || !/^(audio\/|video\/mp4$)/.test(req.file.mimetype))
      throw httpError(422, 'Record your ingredients first.');
    const items = (await store.inventoryNames(restaurant)).slice(0, 200);
    const { transcript, inputLanguage, englishGloss } = await voiceInput(speech, req.file, items);
    const draft = await understand('inventory', transcript, {
      items,
      mode,
      inputLanguage,
      englishGloss,
    });
    const lines = z
      .array(
        z.object({
          name: z.string().min(1),
          quantity: z.number().nonnegative().nullable(),
          unit: z.string().nullable(),
        }),
      )
      .max(200)
      .parse(draft.lines);
    if (!lines.length)
      throw httpError(422, 'No stock entry was understood. Say the ingredient, quantity and unit.');
    res.json({ transcript, lines });
  });
}
