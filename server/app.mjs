import {menuStatus} from '../shared/menu-availability.mjs';
import {dashboardBridge} from './services/workspace-tools.mjs';
import { startWeatherCapture } from '../forecast/outlet-context.mjs';
import {batchSave,voiceChanges} from './services/house-batch.mjs';
import {metricUnits,recipeRevision} from './services/metric-recipe.mjs';
import { availabilityChanges, shopLocation, serviceHours, basketSchema } from './schemas.mjs';
import { startRecipeWorker } from './recipe-jobs.mjs';
import { registerPrep } from './routes/prep.mjs';
import { registerOverview } from './routes/overview.mjs';
import { registerBillsRoutes } from './routes/bills.mjs';
import { registerStaff,registerMetaWebhook } from './routes/whatsapp.mjs';
import { metaChannel } from './services/whatsapp-meta.mjs';
import { startStaffWorker } from './services/staff-voice.mjs';
import {drawStockPrint} from './services/stock-print.mjs';
import { registerRestock } from './routes/restock.mjs';
import { startRestockClock } from './services/nightly-restock.mjs';
import { registerInventory } from './routes/inventory.mjs';
import { registerVendorInvoices } from './routes/vendor-invoices.mjs';
import { registerVendorsRoutes } from './routes/vendors.mjs';
import { interpretRecording } from './services/voice.mjs';
import express from 'express';
import multer from 'multer';
import { z, ZodError } from 'zod';
import { openStore } from './store.mjs';
import { voiceInput } from './services/voice-input.mjs';
import { normalizeSignupTranscript, resolveSignupPhone } from './services/signup-phone.mjs';
import { registerPhoneAuth, requestToken } from './phone-auth.mjs';
import { streamOverviewAloud, readOverviewAloud, scanVendorInvoice, scanMenu, transcribe, interpret, decodeQr, renderQr } from './providers.mjs';
import { httpError } from './errors.mjs';
import { restaurantSchema, shortText, entrySchema } from './schemas.mjs';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 4, fieldSize: 24576 },
});
const workspace = async (restaurant) =>
  restaurant
    ? {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        location: restaurant.location ?? null,
        serviceHours: restaurant.serviceHours ?? null,
        gstBps: restaurant.gstBps ?? 0,
        qr: await renderQr(restaurant.qr),
        payee: restaurant.payee,
      }
    : null;

export async function createApp({
  verify,
  database,
  otp,
  phoneEmailClientId,
  receiptLookup,
  requireLegacyImport = false,
  localPhoneOnly = false,
  allowHostedPhoneOnly = false,
  networkDemo = false,
  speech = transcribe,
  readAloud = readOverviewAloud,
  streamAloud = readAloud===readOverviewAloud ? streamOverviewAloud : undefined,
  readServiceWeather,
  forecastOptions,
  understand = interpret,
  planOverviewEarly = understand===interpret ? interpret : null,
  scan = scanMenu,
  drawIngredient=process.env.OPENAI_API_KEY ? drawStockPrint : null,
  recipeWorker = false,
  weatherWorker = false,
  whatsapp=metaChannel(),
  staffWorker=false,
  restockWorker=false,
  dispatchWhatsApp,
  wakeRecipes,
  readInvoice = scanVendorInvoice,
}) {
  const store = await openStore(database,{wakeRecipes});
  const stopWeather = weatherWorker ? startWeatherCapture(store) : null;
  const stopWorker = recipeWorker ? startRecipeWorker(store) : null;
  const app = express();
  const {api:dashboard,invoke}=dashboardBridge(app);
  app.disable('x-powered-by');
  const publicDemo = localPhoneOnly && !phoneEmailClientId && (allowHostedPhoneOnly || networkDemo);
  if (publicDemo && whatsapp.ready) whatsapp = {...whatsapp, ready:false, blocked:true};
  const restock = store.restockService(whatsapp);
  const stopRestock = restockWorker && restock.connected ? startRestockClock(restock) : null;
  registerMetaWebhook(app,{store,channel:whatsapp,dispatch:dispatchWhatsApp,restock});
  const stopStaff=staffWorker && whatsapp.ready ? startStaffWorker({store,channel:whatsapp,speech,understand}) : null;
  app.use('/api', express.json({ limit: '256kb' }), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.post('/api/jobs/forecast-check', async (req, res) => {
    if (!process.env.CRON_SECRET || req.get('authorization') !== 'Bearer ' + process.env.CRON_SECRET)
      throw httpError(401, 'Job authentication required.');
    const { productionCheck } = await import('../forecast/production-check.mjs');
    res.json(await productionCheck());
  });
  app.get('/api/jobs/nightly-restock', async(req,res) => {
    if (!process.env.CRON_SECRET || req.get('authorization') !== 'Bearer ' + process.env.CRON_SECRET)
      throw httpError(401,'Job authentication required.');
    res.json(await restock.run());
  });
  app.get('/api/jobs/outlet-weather', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.get('authorization') !== 'Bearer ' + secret) throw httpError(401, 'Job authentication required.');
    if (!process.env.OPENWEATHER_API_KEY) throw httpError(503, 'Weather provider is not configured.');
    res.json(await store.captureOutletForecasts());
  });
  if (localPhoneOnly) {
    app.use('/api', (req, _res, next) => {
      const localHost = ['127.0.0.1', 'localhost', '[::1]', '10.0.2.2'].includes(req.hostname);
      if ((!localHost && !allowHostedPhoneOnly && !networkDemo) || req.get('sec-fetch-site') === 'cross-site')
        throw httpError(403, 'This workspace is available only on this device.');
      next();
    });
  }
  if (localPhoneOnly || phoneEmailClientId) {
    app.post('/api/signup/voice', upload.single('audio'), async (req, res) => {
      if (!req.file?.size) throw httpError(400, 'Record your signup details first.');
      if (!/^(audio\/|video\/mp4$)/.test(req.file.mimetype))
        throw httpError(400, 'This recording format is unavailable.');
      const log = store.voiceLog('signup');
      const { transcript, inputLanguage, englishGloss } = await voiceInput(speech, req.file, [], 'transcribe', log);
      const noteId = await store.recordTranscript(null, null, 'signup', transcript, log.id);
      const normalized = normalizeSignupTranscript(transcript);
      const draft = await understand('signup', normalized, { inputLanguage, englishGloss: normalized === transcript ? englishGloss : undefined });
      const name = shortText.safeParse(draft.name);
      const businessName = shortText.safeParse(draft.businessName);
      res.json({
        noteId,
        name: name.success ? name.data : null,
        businessName: businessName.success ? businessName.data : null,
        phone: resolveSignupPhone(draft, normalized),
      });
    });
  }
  const allowUnverifiedLogin = localPhoneOnly && !phoneEmailClientId;
  registerPhoneAuth(app, store, { otp, phoneEmailClientId, receiptLookup, requireLegacyImport: requireLegacyImport && !localPhoneOnly, localPhoneOnly: allowUnverifiedLogin, httpDemoCookie: networkDemo && allowUnverifiedLogin });
  app.use('/api', async (req, _res, next) => {
    const token = requestToken(req);
    if (!token) throw httpError(401, 'Sign in to continue.');
    req.uid = verify ? await verify(token) : await store.phoneSessionOwner(token, !allowUnverifiedLogin);
    if (!req.uid) throw httpError(401, 'Your session expired. Sign in again.');
    req.restaurant = await store.restaurantFor(req.uid);
    next();
  });
  const requireRestaurant = (req) => {
    if (!req.restaurant) throw httpError(409, 'Save your business name in Profile first.');
    return req.restaurant;
  };
  dashboard.get('/api/workspace', async (req, res) => {
    const id = req.restaurant?.id;
    res.json({
      profile: await store.accountDetails(req.uid),
      restaurant: await workspace(req.restaurant),
      menu: id ? await store.menuFor(id) : [],
      pendingBill: id ? await store.pendingBill(id) : null,
    });
  });
  dashboard.put('/api/profile', async (req, res) => {
    const values = z.object({ name: shortText, businessName: shortText, city: z.string().trim().max(96), location: shopLocation.optional(), serviceHours: serviceHours.nullish(), gstBps: z.number().int().min(0).max(10000).optional() }).strict().parse(req.body);
    const profile = await store.updateProfile(req.uid, values);
    res.json({ profile, restaurant: await workspace(await store.restaurantFor(req.uid)) });
  });
  app.post('/api/workspace', async (req, res) => {
    const { name, city } = restaurantSchema.parse(req.body);
    res.json({ restaurant: await workspace(await store.createRestaurant(req.uid, name, city)) });
  });
  app.post('/api/menu/recipes/check', async (req,res) => {
    const shop = requireRestaurant(req).id;
    const next = await store.checkRecipes(shop);
    if (next && wakeRecipes) await wakeRecipes(shop,next);
    res.status(202).json({scheduled:Boolean(next)});
  });
  app.post('/api/menu/:id/recipe/measures/check', async (req,res) => {
    const shop=requireRestaurant(req).id;
    const next=await store.checkRecipes(shop,new Date(),req.params.id);
    if(next && wakeRecipes)await wakeRecipes(shop,next);
    res.status(202).json({scheduled:Boolean(next)});
  });
  dashboard.get('/api/menu/:id/recipe', async (req,res) => {
    const row = await store.recipeFor(requireRestaurant(req).id,req.params.id);
    if (!row) throw httpError(404,'Menu item not found.');
    res.json({status:row.recipeWork?.status ?? 'queued',...await store.draftView(req.restaurant.id,row.recipe),workKind:row.recipeWork?.kind,recipe:row.recipe ?? null, revision:row.recipe?recipeRevision(row.recipe):null});
  });
  dashboard.put('/api/menu/:id/recipe/batch',async(req,res)=>{
    res.json(await store.confirmBatch(requireRestaurant(req).id,req.params.id,batchSave.parse(req.body)));
  });
  app.post('/api/menu/:id/recipe/voice',upload.single('audio'),async(req,res)=>{
    const row=await store.recipeFor(requireRestaurant(req).id,req.params.id);
    if(!row)throw httpError(404,'Menu item not found.');
    if(!req.file?.size || !/^(audio\/|video\/mp4$)/.test(req.file.mimetype))throw httpError(422,'Record a kitchen note first.');
    let labels, followup;
    try {
      labels=JSON.parse(req.body.names || '[]');
      followup=req.body.clarification && JSON.parse(req.body.clarification);
    } catch { throw httpError(422,'Reopen the kitchen batch and try the recording again.'); }
    const names=z.array(z.string().max(220)).max(200).parse(labels);
    const clarification=z.object({note:z.string().max(1500),question:z.string().max(500)}).optional().parse(followup);
    const batchPortions=z.coerce.number().positive().max(10000).optional().parse(req.body.portions || undefined);
    const heard=await voiceInput(speech,req.file,[row.name,...names].slice(0,80),'verbatim',
      store.voiceLog('kitchenBatch',{restaurant:req.restaurant.id,owner:req.uid}));
    const patch=voiceChanges.parse(await understand('kitchenBatch',heard.transcript,{...heard,dish:row.name,ingredients:names,clarification,batchPortions}));
    if(patch.changes.some(c=>c.index!=null && c.index>=names.length))throw httpError(422,'The ingredient reference was unclear. Try naming it again.');
    res.json({transcript:heard.transcript,...patch});
  });
  app.put('/api/menu/:id/recipe/ingredients/:index',async(req,res)=>{
    const shop=requireRestaurant(req).id;
    const input=z.object({revision:z.string().length(64),quantity:z.number().positive().max(1e8),unit:z.enum(metricUnits),stockItem:z.string().length(64).nullish()}).parse(req.body);
    await store.setKitchenMeasure(shop,req.params.id,z.coerce.number().int().min(0).parse(req.params.index),input);
    res.json({saved:true});
  });
  app.post('/api/menu/:id/recipe/retry', async (req,res) => {
    const shop = requireRestaurant(req).id;
    const result = await store.retryRecipe(shop,req.params.id);
    if (!result.matchedCount) throw httpError(409,'This dish is already queued or has a recipe.');
    if (wakeRecipes) await wakeRecipes(shop,await store.nextRecipeDue(shop));
    res.status(202).json({status:'queued'});
  });
  app.post('/api/menu', async (req, res) => {
    const restaurant = requireRestaurant(req);
    const entries = z.array(entrySchema).min(1).max(500).parse(req.body);
    res.json({ menu: await store.saveMenu(restaurant.id, entries) });
  });
  app.post('/api/menu/import', async (req, res) => {
    const restaurant = requireRestaurant(req);
    const entries = z.array(entrySchema).min(1).max(500).parse(req.body);
    res.json(await store.importMenu(restaurant.id, entries));
  });
  app.post('/api/menu/scan', upload.single('photo'), async (req, res) => {
    requireRestaurant(req);
    if (!req.file?.size) throw httpError(400, 'Choose a menu photo.');
    res.json({ entries: await scan(req.file.buffer) });
  });
  dashboard.get('/api/menu/availability', async (req,res) => {
    res.json(menuStatus(await store.menuFor(requireRestaurant(req).id)));
  });
  dashboard.put('/api/menu/availability', async (req, res) => {
    const restaurant = requireRestaurant(req);
    res.json({ menu: await store.setAvailability(restaurant.id, availabilityChanges.parse(req.body)) });
  });
  app.put('/api/menu/:id', async (req, res) => {
    const restaurant = requireRestaurant(req);
    if (!(await store.editMenu(restaurant.id, req.params.id, entrySchema.parse(req.body))))
      throw httpError(404, 'Menu item not found.');
    res.json({ menu: await store.menuFor(restaurant.id) });
  });
  dashboard.get('/api/phrases', async (req, res) =>
    res.json({ phrases: await store.phrasesFor(requireRestaurant(req).id) }),
  );
  const phraseBody = z.object({ name: shortText, lines: basketSchema.refine((lines) => lines.length > 0) });
  async function savePhrase(req, res) {
    const { name, lines } = phraseBody.parse(req.body);
    res.json({ phrases: await store.savePhrase(requireRestaurant(req).id, req.params.id, name, lines) });
  }
  app.post('/api/phrases', savePhrase);
  app.put('/api/phrases/:id', savePhrase);
  app.delete('/api/phrases/:id', async (req, res) =>
    res.json({ phrases: await store.forgetPhrase(requireRestaurant(req).id, req.params.id) }),
  );
  registerPrep(dashboard, { store, requireRestaurant, readServiceWeather, forecastOptions });
  registerOverview(app,{ invoke, staffBlocked:whatsapp.blocked, store, requireRestaurant, upload, speech, understand, planOverviewEarly, readAloud, streamAloud });
  if(whatsapp.blocked)
    app.use('/api/staff',(_req,_res,next)=>next(httpError(403,'Enable verified owner sign-in to manage a live WhatsApp team.')));
  registerStaff(dashboard,{store,requireRestaurant,channel:whatsapp});
  registerRestock(app,restock,requireRestaurant,publicDemo);
  registerInventory(dashboard, { store, requireRestaurant, upload, speech, understand,drawIngredient });
  registerVendorInvoices(dashboard, { store, requireRestaurant, upload, readInvoice, speech, understand });
  registerVendorsRoutes(dashboard, { store, requireRestaurant });
  app.post('/api/voice/:task', upload.single('audio'), async (req, res) => {
    const task = z
      .enum(['onboarding', 'menu', 'order', 'phrase', 'vendor', 'vendorEdit'])
      .parse(req.params.task);
    if (!req.file?.size) throw httpError(400, 'Record a voice note first.');
    if (!/^(audio\/|video\/mp4$)/.test(req.file.mimetype))
      throw httpError(400, 'This recording format is unavailable.');
    let supplied;
    try {
      supplied = JSON.parse(req.body.context || '{}');
    } catch {
      throw httpError(400, 'Invalid voice context.');
    }
    const restaurant = task === 'onboarding' ? null : requireRestaurant(req);
    res.json(
      await interpretRecording(
        { store, speech, understand, owner: req.uid },
        task,
        req.file,
        z.record(z.string(), z.unknown()).parse(supplied),
        restaurant,
      ),
    );
  });
  app.post('/api/qr/preview', upload.single('photo'), async (req, res) => {
    requireRestaurant(req);
    if (!req.file?.size) throw httpError(400, 'Choose a photo of the QR card.');
    const { uri, payee, address } = await decodeQr(req.file.buffer);
    res.json({ uri, payee, address, image: await renderQr(uri) });
  });
  app.put('/api/qr', async (req, res) => {
    const restaurant = requireRestaurant(req);
    const photoUri = z.string().max(2048).parse(req.body?.uri);
    const png = await renderQr(photoUri);
    const { uri, payee } = await decodeQr(Buffer.from(png.split(',')[1], 'base64'));
    await store.saveQr(restaurant.id, uri, payee);
    res.json({ restaurant: await workspace(await store.restaurantFor(req.uid)) });
  });
  registerBillsRoutes(dashboard, { store, requireRestaurant });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'This route is unavailable.' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof ZodError)
      return res.status(400).json({ error: 'Some details are incomplete or invalid.' });
    if (error instanceof multer.MulterError)
      return res.status(400).json({ error: 'Upload one file under 8 MB.' });
    if (error.name === 'TimeoutError')
      return res.status(504).json({ error: 'That took too long. Please try again.' });
    const status =
      Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status === 500) console.error(error.name, error.message);
    res.status(status).json({ error: status === 500 ? 'Something went wrong. Try again.' : error.message });
  });
  return { app, close: async () => { await Promise.all([stopRestock?.(),stopWorker?.(),stopStaff?.(),stopWeather?.()]); await store.close(); } };
}
