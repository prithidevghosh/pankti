import { createHash, timingSafeEqual, createHmac } from 'node:crypto';
import { httpError } from '../errors.mjs';

const maxBytes = 8 * 1024 * 1024;
const formats = new Map(
  Object.entries({
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/amr': 'amr',
    'audio/wav': 'wav',
  }),
);
export const equalToken = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  !!b &&
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
export function genuineWebhook(bytes, signature, secret) {
  return (
    !!secret &&
    equalToken(signature, 'sha256=' + createHmac('sha256', secret).update(bytes).digest('hex'))
  );
}
export function metaChannel(env = process.env, fetcher = fetch) {
  const {
    WHATSAPP_ACCESS_TOKEN: token,
    WHATSAPP_PHONE_NUMBER_ID: phoneId,
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: verifyToken,
  } = env;
  const version = env.WHATSAPP_API_VERSION || 'v27.0';
  const ready = Boolean(
    token && secret && verifyToken && /^\d+$/.test(phoneId || '') && /^v\d+\.0$/.test(version),
  );
  const base = 'https://graph.facebook.com/' + version;
  async function graph(url, options = {}) {
    const response = await fetcher(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, ...options.headers },
    });
    if (!response.ok) throw Error('WhatsApp provider HTTP ' + response.status);
    return response;
  }
  return {
    ready,
    phoneId,
    secret,
    verifyToken,
    number: env.WHATSAPP_DISPLAY_NUMBER || '',
    async audio(id) {
      if (!/^\d+$/.test(id)) throw httpError(422, 'Please send a fresh WhatsApp voice note.');
      const meta = await (await graph(base + '/' + id + '?phone_number_id=' + phoneId)).json();
      const mime = String(meta.mime_type).split(';')[0];
      if (!formats.has(mime) || !(Number(meta.file_size) > 0 && Number(meta.file_size) <= maxBytes))
        throw httpError(422, 'Please send a shorter audio recording under 8 MB.');
      const url = new URL(meta.url);
      if (url.origin !== 'https://lookaside.fbsbx.com' || url.username || url.password)
        throw Error('Unexpected WhatsApp media host');
      const response = await graph(url);
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw httpError(422, 'The recording exceeds 8 MB.');
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      if (
        size !== Number(meta.file_size) ||
        (meta.sha256 &&
          createHash('sha256').update(buffer).digest('hex') !== meta.sha256 &&
          createHash('sha256').update(buffer).digest('base64') !== meta.sha256)
      )
        throw Error('Incomplete WhatsApp media');
      return { buffer, size, mimetype: mime, originalname: 'whatsapp.' + formats.get(mime) };
    },
    async reply(phone, id, body) {
      const response = await graph(base + '/' + phoneId + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone.slice(1),
          context: { message_id: id },
          type: 'text',
          text: {
            body:
              body.length > 4096 ? body.slice(0, 4040) + '… See the full entry in Pankti.' : body,
          },
        }),
      });
      return (await response.json()).messages?.[0]?.id;
    },
  };
}
