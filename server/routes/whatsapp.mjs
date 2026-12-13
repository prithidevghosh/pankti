import express from 'express';
import { z } from 'zod';
import { acknowledgeVoice, equalToken, genuineWebhook, messageRef, whatsappLog } from '../services/whatsapp-meta.mjs';
import { indiaPhone } from '../phone-auth.mjs';
import { httpError } from '../errors.mjs';

const callback = '/api/whatsapp/webhook';
export function registerMetaWebhook(app, { store, channel, dispatch, restock }) {
  app.use(callback, (req, res, next) => {
    const start = Date.now();
    res.once('finish', () => whatsappLog('Webhook response', { method: req.method, http: res.statusCode, ms: Date.now() - start }));
    next();
  });
  app.get(callback, (req, res) => {
    if (
      !channel.ready ||
      req.query['hub.mode'] !== 'subscribe' ||
      !equalToken(req.query['hub.verify_token'], channel.verifyToken) ||
      typeof req.query['hub.challenge'] !== 'string'
    )
      return res.sendStatus(403);
    res.type('text/plain').send(req.query['hub.challenge']);
  });
  app.post(
    callback,
    express.raw({ type: 'application/json', limit: '2mb', inflate: false }),
    async (req, res) => {
      if (!channel.ready) return res.sendStatus(503);
      if (
        !Buffer.isBuffer(req.body) ||
        !genuineWebhook(req.body, req.get('x-hub-signature-256'), channel.secret)
      )
        return res.sendStatus(403);
      whatsappLog('Webhook signature verified', { bytes: req.body.length });
      let payload;
      try {
        payload = JSON.parse(req.body);
      } catch {
        return res.sendStatus(400);
      }
      const ids = new Set();
      if (payload.object === 'whatsapp_business_account')
        for (const entry of payload.entry ?? [])
          for (const change of entry.changes ?? []) {
            const value = change.value;
            if (change.field !== 'messages' || value?.metadata?.phone_number_id !== channel.phoneId)
              continue;
            if (/^\d{1,32}$/.test(entry.id || '')) await restock?.rememberBusinessAccount?.(entry.id);
            for (const status of value.statuses ?? []) {
              whatsappLog('Meta delivery update', { ref: messageRef(status.id), status: status.status, code: status.errors?.[0]?.code });
              await restock?.delivery(status);
            }
            for (const m of value.messages ?? []) {
              const phone = '+' + m.from,
                timestamp = Number(m.timestamp),
                age = Date.now() / 1000 - timestamp;
              if (
                !indiaPhone.test(phone) ||
                typeof m.id !== 'string' ||
                !m.id.length ||
                m.id.length > 512 ||
                !Number.isSafeInteger(timestamp) ||
                age < -120 ||
                age >= 86400
              )
                continue;
              await restock?.recordInbound?.(phone, timestamp);
              whatsappLog('Inbound message', { type: m.type, ref: messageRef(m.id) });
              const button = m.type === 'button' ? m.button?.payload :
                m.type === 'interactive' ? m.interactive?.button_reply?.id : null;
              const decision = /^restock:([a-f0-9-]{36}):(approve|decline)$/.exec(button || '');
              if (decision) {
                const title = m.button?.text ?? m.interactive?.button_reply?.title;
                const reply = await restock?.decide(decision[1], phone, decision[2], new Date(), typeof title === 'string' ? title : undefined);
                if (reply) await channel.reply(phone,m.id,reply);
                continue;
              }
              let content;
              if (m.type === 'text' && typeof m.text?.body === 'string' && m.text.body.trim()) {
                content = { kind: 'text', text: m.text.body.slice(0, 4096) };
              } else if (m.type === 'interactive' && m.interactive?.type === 'button_reply') {
                const parts = /^pay:([0-9a-f-]{36}):(cash|upi)$/.exec(m.interactive.button_reply?.id);
                if (!parts) continue;
                content = { kind: 'payment', targetBill: parts[1], method: parts[2] };
              } else if (m.type === 'audio' && typeof m.audio?.id === 'string' && /^\d{1,64}$/.test(m.audio.id)) {
                content = { kind: 'audio', media: m.audio.id };
              } else {
                continue;
              }
              const id = await store.enqueueWhatsApp({
                id: m.id,
                phone,
                timestamp,
                ...content,
                ...(typeof m.context?.id === 'string' &&
                  m.context.id.length <= 512 && { replyTo: m.context.id }),
              });
              whatsappLog('Staff message intake', { ref: messageRef(m.id), accepted: Boolean(id) });
              if (id) {
                if (content.kind === 'audio') await acknowledgeVoice(store, channel, id);
                ids.add(id);
              } else if (content.kind === 'text') {
                await restock?.acknowledgeOwner?.(phone, m.id, timestamp);
              }
            }
          }
      for (const id of ids) await dispatch?.(id);
      res.sendStatus(200);
    },
  );
}
export function registerStaff(app, { store, requireRestaurant, channel }) {
  const path = '/api/staff';
  app.get(path, async (req, res) =>
    res.json({
      ...(await store.staffOverview(requireRestaurant(req).id)),
      connected: channel.ready,
      number: channel.number,
    }),
  );
  app.post(path, async (req, res) => {
    const shop = requireRestaurant(req).id;
    const { name, phone } = z
      .object({ name: z.string().trim().min(1).max(96), phone: z.string().regex(indiaPhone) })
      .parse(req.body);
    await store.addStaff(shop, phone, name);
    res.status(201).json({ saved: true });
  });
  app.post(path + '/reviews/:id/dismiss', async (req, res) => {
    const result = await store.dismissSaleReview(requireRestaurant(req).id, req.params.id);
    if (!result.modifiedCount) throw httpError(404, 'This review is already closed.');
    res.json({ dismissed: true });
  });
  app.delete(path + '/:phone', async (req, res) => {
    const result = await store.removeStaff(
      requireRestaurant(req).id,
      z.string().regex(indiaPhone).parse(req.params.phone),
    );
    if (!result.deletedCount) throw httpError(404, 'Staff member not found.');
    res.json({ removed: true });
  });
}
