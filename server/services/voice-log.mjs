import { randomUUID } from 'node:crypto';

// One entry per recognition or synthesis request. Several pause checks may share a turn.
export function voiceLogger(db) {
  const entries = db.collection('voice_log');
  return (task, { restaurant = null, owner = null, channel = 'app', speaker = 'user', attempt, member } = {}) => {
    const id = randomUUID();
    const createdAt = new Date();
    const scope = { task, restaurant, owner, channel, speaker, createdAt,
      expiresAt: new Date(+createdAt + (task === 'signup' ? 1 : 30) * 86400000),
      ...(attempt && { attempt }), ...(member && { member }) };
    return {
      id,
      async write(status, fields = {}) {
        try {
          await entries.updateOne({ _id: id }, {
            $setOnInsert: scope, $set: { ...fields, status, updatedAt: new Date() },
          }, { upsert: true });
        } catch (error) {
          // A logging outage must not interrupt the recording or expose its contents to stdout.
          console.warn('Voice log write failed', id, task, error.name);
        }
      },
    };
  };
}
