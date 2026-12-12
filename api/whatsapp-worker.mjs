import { handleCallback } from '@vercel/queue';
import { openStore } from '../server/store.mjs';
import { processStaffMessage } from '../server/services/staff-voice.mjs';
import { metaChannel } from '../server/services/whatsapp-meta.mjs';
import { interpret, transcribe } from '../server/providers.mjs';
import { wakeWhatsApp } from '../server/whatsapp-queue.mjs';
let connection;
export const POST = handleCallback(
  async ({ id }, metadata) => {
    if (typeof id !== 'string' || !id) throw Error('Missing WhatsApp message ID');
    if (process.env.APP_AUTH_MODE === 'phone-only') return;
    const channel = metaChannel();
    if (!channel.ready) throw Error('WhatsApp setup incomplete');
    connection ??= openStore().catch((e) => {
      connection = undefined;
      throw e;
    });
    const store = await connection;
    await processStaffMessage({ store, speech: transcribe, understand: interpret, channel }, id);
    const pending = await store.whatsappPending(id);
    if (pending) await wakeWhatsApp(id, pending.availableAt, metadata.messageId);
  },
  { visibilityTimeoutSeconds: 180 },
);
