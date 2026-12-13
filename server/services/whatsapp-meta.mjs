import { incompleteReviewText } from './restock-review.mjs';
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
// Use the same short reference for the send response and its delivery webhooks.
export const messageRef = id => typeof id === 'string'
  ? createHash('sha256').update(id).digest('hex').slice(0, 12) : undefined;
export function whatsappLog(event, fields) {
  if (process.env.PANKTI_WHATSAPP_LOG === '1')
    console.info(new Date().toISOString(), '[WhatsApp]', event, JSON.stringify(fields));
}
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
      signal: options.signal ?? AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, ...options.headers },
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => null))?.error;
      const code = detail?.code;
      whatsappLog('Meta request rejected', { http: response.status, code, subcode: detail?.error_subcode });
      const reason = String(detail?.error_data?.details || detail?.message || '').replaceAll(token || '\0', '[redacted]').slice(0, 400);
      throw Object.assign(Error('WhatsApp provider HTTP ' + response.status + (Number.isInteger(code) ? ' (Meta ' + code + ')' : '') + (reason ? ' · ' + reason : '')), { providerStatus: response.status, providerCode: code, providerSubcode: detail?.error_subcode });
    }
    return response;
  }
  async function send(phone, id, message) {
    const response = await graph(base + '/' + phoneId + '/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone.slice(1), ...(id && { context: { message_id: id } }), ...message }),
    });
    const sent = (await response.json()).messages?.[0]?.id;
    if (!sent) throw Error('WhatsApp did not accept the reply');
    whatsappLog('Meta accepted outbound message', { type: message.type, ref: messageRef(sent), replyTo: messageRef(id) });
    return sent;
  }
  async function pdfMedia(filename, pdf) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('file', new Blob([pdf], { type: 'application/pdf' }), filename);
    const upload = await graph(base + '/' + phoneId + '/media', { method: 'POST', body: form });
    const media = (await upload.json()).id;
    if (!media) throw Error('WhatsApp did not accept the document');
    return { id: media, filename };
  }
  const templates = { owner: env.WHATSAPP_RESTOCK_OWNER_TEMPLATE, vendor: env.WHATSAPP_RESTOCK_VENDOR_TEMPLATE };
  let senderCheck, checkAgainAt = 0;
  function restockNotice() {
    if (!ready) return 'The WhatsApp sender is not configured. You can still save your supplier.';
    const missing = [!templates.owner && 'owner stock review', !templates.vendor && 'supplier purchase order'].filter(Boolean);
    if (missing.length) return 'The server is missing the template name for the ' + missing.join(' and the ') + '. You can still save your supplier.';
    if (Date.now() >= checkAgainAt) {
      checkAgainAt = Date.now() + 5 * 60_000;
      senderCheck = graph(base + '/' + phoneId + '?fields=id', { signal: AbortSignal.timeout(2000) })
        .then(() => null, error => {
          if (error.providerCode === 190) return error.providerSubcode === 463
            ? 'The WhatsApp access token has expired. You can save your supplier now. Sending requires a renewed token.'
            : 'Meta rejected the WhatsApp access token. You can save your supplier while the sender is reconnected.';
          return 'Pankti could not verify the WhatsApp sender just now. You can still save your supplier.';
        });
    }
    return senderCheck;
  }
  return {
    restockNotice,
    ready,
    phoneId,
    secret,
    verifyToken,
    number: env.WHATSAPP_DISPLAY_NUMBER || '',
    stockReady: ready && Boolean(templates.owner && templates.vendor),
    async sampleDocument(role, phone, pdf, reference) {
      const owner = role === 'owner';
      const filename = owner ? 'SAMPLE-Stock-Review.pdf' : 'SAMPLE-Purchase-Order.pdf';
      const document = await pdfMedia(filename, pdf);
      const caption = owner ? 'Sample stock review for your records. No approval is needed.'
        : 'Sample purchase order for testing only. Please do not supply or dispatch goods.';
      return send(phone, null, { type: 'document', document: { ...document, caption },
        biz_opaque_callback_data: 'restock-sample:' + reference });
    },
    async stockDocument(role, phone, report, pdf, recordMessage) {
      const document = await pdfMedia('Pankti-' + (role === 'owner' ? 'Stock-' : 'PO-') + report.day + '.pdf', pdf)
        .catch(error => { error.beforeDispatch = true; throw error; });
      const callback = 'restock:' + report.token + ':' + role + ':' + report.attempt;
      if (report.replyWindowOpen) {
        const message = role === 'owner' ? {
          type: 'interactive', interactive: { type: 'button', header: { type: 'document', document },
            body: { text: report.orderable === false
              ? incompleteReviewText(report) + ' You can decline this review now.'
              : 'Review the proposed quantities in the PDF. Approve to send the purchase order to your supplier.' + (report.unestimated?.length ? ' Ingredients listed as excluded will stay off the order.' : '') },
            action: { buttons: ['approve', 'decline'].map((decision, i) => ({ type: 'reply',
              reply: { id: 'restock:' + report.token + ':' + decision, title: i === 0 ? 'Approve order' : 'Decline' } })) } }
        } : { type: 'document', document: { ...document, caption: 'Your approved purchase order is attached.' } };
        await recordMessage?.({ text: message.interactive?.body.text ?? message.document.caption });
        return send(phone, null, { ...message, biz_opaque_callback_data: callback });
      }
      if (!templates[role]) throw Object.assign(Error('This recipient has no recorded open WhatsApp chat. Configure the approved template or ask them to message the business number.'), { templateSetup: true, beforeDispatch: true });
      const business = env.WHATSAPP_BUSINESS_ACCOUNT_ID || report.businessAccountId;
      let language = env.WHATSAPP_RESTOCK_TEMPLATE_LANGUAGE;
      let templateText;
      if (business && /^\d{1,32}$/.test(business)) {
        const query = new URLSearchParams({ name: templates[role], fields: 'name,status,language,components', limit: '100' });
        const result = await graph(base + '/' + business + '/message_templates?' + query)
          .then(r => r.json()).catch(error => {
            // Messaging-only tokens may send registered templates without listing the catalog.
            if (error.providerCode === 10 || error.providerCode === 200) return null;
            error.beforeDispatch = true;
            throw error;
          });
        if (result) {
          const entries = (result.data || []).filter(t => t.name === templates[role]);
          const approved = entries.filter(t => t.status === 'APPROVED');
          const match = approved.find(t => t.language === (language || 'en_US')) || (!language && approved.length === 1 && approved[0]);
          if (!match) {
            const available = entries.map(t => t.language + ' (' + t.status + ')').join(', ') || 'no matching entries';
            throw Object.assign(Error('WhatsApp template “' + templates[role] + '”: ' + available +
              '. Check the name and language in WhatsApp Manager.'), { beforeDispatch: true, templateSetup: true });
          }
          language = match.language;
          templateText = match.components?.find(c => c.type === 'BODY')?.text;
        }
      }
      const components = [{ type: 'header', parameters: [{ type: 'document', document }] }];
      if (role === 'owner') {
        for (const [index, decision] of ['approve', 'decline'].entries())
          components.push({ type: 'button', sub_type: 'quick_reply', index: String(index),
            parameters: [{ type: 'payload', payload: 'restock:' + report.token + ':' + decision }] });
      }
      await recordMessage?.({ template: templates[role], language: language || 'en_US', ...(templateText && {text:templateText}) });
      return send(phone, null, { type: 'template', biz_opaque_callback_data: 'restock:' + report.token + ':' + role + ':' + report.attempt,
        template: { name: templates[role], language: { code: language || 'en_US' }, components } });
    },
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
      return send(phone, id, { type: 'text', text: { body: body.length > 4096 ? body.slice(0, 4040) + '… See the full entry in Pankti.' : body } });
    },
    async receipt(phone, id, bill, pdf, caption) {
      const filename = 'Pankti-Bill-' + String(bill.number).padStart(4, '0') + '.pdf';
      const document = await pdfMedia(filename, pdf);
      if (bill.paid) return send(phone, id, { type: 'document', document: { ...document, caption } });
      return send(phone, id, { type: 'interactive', interactive: {
        type: 'button', header: { type: 'document', document },
        body: { text: caption + '\nHow did the customer pay? Choose once payment is received.' },
        action: { buttons: ['cash', 'upi'].map(method => ({ type: 'reply',
          reply: { id: 'pay:' + bill.id + ':' + method, title: method === 'cash' ? 'Cash' : 'UPI' } })) },
      } });
    },
  };
}

export async function acknowledgeVoice(store, channel, id) {
  const row = await store.claimAcknowledgement(id);
  if (!row || !(await store.whatsappMember(row))) return;
  try {
    await channel.reply(row.phone, row._id, 'Got your voice note. I’m listening now.');
  } catch {
    await store.retryAcknowledgement(id);
  }
}
