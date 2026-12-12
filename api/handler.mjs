import express from 'express';
import { createApp } from '../server/app.mjs';
import { wakeWhatsApp } from '../server/whatsapp-queue.mjs';
import { wakeRecipes } from '../server/recipe-queue.mjs';
import { databaseName } from '../server/db/mongo.mjs';
import { twilioVerify } from '../server/phone-auth.mjs';

const app = express();
app.disable('x-powered-by');
const localPhoneOnly = process.env.APP_AUTH_MODE === 'phone-only';
let api;

app.use(async (req, res, next) => {
  if (req.path !== '/api' && !req.path.startsWith('/api/')) return next();
  res.set('Cache-Control', 'no-store');

  if (!process.env.MONGODB_URI) {
    return res.status(503).json({ error: 'The database is not configured.' });
  }

  api ??= createApp({
    database: databaseName(localPhoneOnly),
    otp: twilioVerify(),
    phoneEmailClientId: localPhoneOnly ? undefined : process.env.PHONE_EMAIL_CLIENT_ID?.trim(),
    localPhoneOnly,
    wakeRecipes,
    dispatchWhatsApp:wakeWhatsApp,
    allowHostedPhoneOnly: localPhoneOnly,
  }).then(({ app: application }) => {
    // Vercel supplies the client IP at its ingress for the OTP rate limit.
    application.set('trust proxy', 1);
    return application;
  }).catch((error) => {
    api = undefined;
    console.error('Pankti API initialization failed', error.name);
    throw error;
  });

  let application;
  try {
    application = await api;
  } catch {
    return res.status(503).json({ error: 'The database is temporarily unavailable.' });
  }
  application(req, res, next);
});

export default app;
