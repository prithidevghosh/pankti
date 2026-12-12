import { stockVoiceMode } from '../services/stock-language.mjs';
import { z } from 'zod';
import { movement } from '../inventory-store.mjs';
import { voiceInput } from '../services/voice-input.mjs';
import { httpError } from '../errors.mjs';

export function registerInventory(
  app,
  { store, requireRestaurant, upload, speech, understand, drawIngredient },
) {
  app.post('/api/inventory/print/:id', async (req, res) =>
    res.json(
      await store.stockPrint(
        requireRestaurant(req).id,
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(req.params.id),
        drawIngredient,
      ),
    ),
  );
  app.get('/api/inventory/orders/pending',async(req,res)=>{
    const rows=await store.pendingOrders(requireRestaurant(req).id,z.coerce.number().int().positive().optional().parse(req.query.before));
    res.json({orders:rows.slice(0,30),next:rows.length>30?rows[29].orderNumber:null});
  });
  app.get('/api/inventory/orders/:number',async(req,res)=>res.json(await store.reviewOrder(requireRestaurant(req).id,z.coerce.number().int().positive().parse(req.params.number))));
  app.post('/api/inventory/orders/:number',async(req,res)=>res.json(await store.reviewOrder(requireRestaurant(req).id,z.coerce.number().int().positive().parse(req.params.number),z.string().length(64).parse(req.body.revision))));
  app.get('/api/inventory/usage', async (req, res) => {
    const date = z.iso.date().parse(req.query.date);
    const days = z.enum(['1','7']).default('1').parse(req.query.days);
    res.json(await store.dailyUsage(requireRestaurant(req).id, date, Number(days)));
  });
  app.get('/api/inventory', async (req, res) => {
    const shop = requireRestaurant(req).id;
    await store.ensureEnglishInventory(shop, understand);
    res.json(await store.inventory(shop));
  });
  app.post('/api/inventory/bill/:id/lines', async (req, res) => {
    const shop = requireRestaurant(req).id;
    const bill = await store.invoice(shop, req.params.id);
    if (!bill) throw httpError(404, 'Bill not found.');
    const lines = bill.lines.map((line, index) => {
      const received = bill.check?.rows[index]?.received;
      return {
        name: line.name,
        unit: received ? received.unit : line.unit,
        quantity: received ? received.quantity : line.quantity,
      };
    });
    res.json({
      revision: bill.revision,
      lines: await store.englishStockLines(shop, lines, understand),
    });
  });
  app.post('/api/inventory/entries', async (req, res) => {
    const shop = requireRestaurant(req).id;
    const entry = movement.parse(req.body);
    await store.ensureEnglishInventory(shop, understand);
    entry.lines = await store.englishStockLines(shop, entry.lines, understand);
    res.json(await store.postInventory(shop, entry));
  });
  app.post('/api/inventory/voice', upload.single('audio'), async (req, res) => {
    const restaurant = requireRestaurant(req).id;
    const mode = z.enum(['receive', 'use', 'count']).parse(req.body.mode);
    if (!req.file?.size || !/^(audio\/|video\/mp4$)/.test(req.file.mimetype))
      throw httpError(422, 'Record your ingredients first.');
    const items = (await store.inventoryNames(restaurant)).slice(0, 200);
    const { transcript, inputLanguage, englishGloss } = await voiceInput(speech, req.file, items, 'verbatim',
      store.voiceLog('inventory', {restaurant, owner:req.uid}));
    const draft = await understand('inventory', transcript, {
      items,
      mode,
      inputLanguage,
      englishGloss,
    });
    const detectedMode = stockVoiceMode(draft);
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
    res.json({
      transcript,
      mode: detectedMode,
      lines: await store.englishStockLines(restaurant, lines, understand),
    });
  });
}
