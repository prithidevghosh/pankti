import { send } from '@vercel/queue';
import { createHash } from 'node:crypto';
export function wakeWhatsApp(id, next = new Date(), continuation = 'inbound') {
  const key = createHash('sha256')
    .update(id + '|' + continuation)
    .digest('hex');
  return send(
    'staff-whatsapp',
    { id },
    { idempotencyKey: key, delaySeconds: Math.max(0, Math.ceil((+next - Date.now()) / 1000)) },
  );
}
