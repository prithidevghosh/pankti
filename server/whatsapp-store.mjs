import { randomUUID } from 'node:crypto';
import { httpError } from './errors.mjs';

export function whatsappStore(db, transaction, inSession, options = () => ({})) {
  const members = db.collection('whatsapp_staff'),
    inbox = db.collection('whatsapp_inbox');
  return {
    async staffOverview(restaurant) {
      const staff = await members
        .find({ restaurant }, { projection: { _id: 0, phone: 1, name: 1 } })
        .sort({ name: 1 })
        .toArray();
      const activity = await inbox
        .find(
          { restaurant, posted: true },
          { projection: { _id: 0, name: 1, summary: 1, completedAt: 1 } },
        )
        .sort({ completedAt: -1 })
        .limit(20)
        .toArray();
      const reviews = await inbox
        .find(
          { restaurant, 'review.status': 'open' },
          { projection: { _id: 1, name: 1, summary: 1, completedAt: 1 } },
        )
        .sort({ completedAt: -1 })
        .toArray();
      return { staff, activity, reviews };
    },
    async addStaff(restaurant, phone, name) {
      try {
        await members.updateOne(
          { _id: phone, restaurant },
          {
            $set: { name },
            $setOnInsert: { restaurant, phone, memberId: randomUUID(), addedAt: new Date() },
          },
          { upsert: true, ...options() },
        );
      } catch (e) {
        if (e.code === 11000) throw httpError(409, 'This number already belongs to a staff list.');
        throw e;
      }
    },
    removeStaff: (restaurant, phone) => members.deleteOne({ _id: phone, restaurant },options()),
    async enqueueWhatsApp({ id, phone, kind, timestamp, ...extra }) {
      const member = await members.findOne({ _id: phone });
      if (!member || Math.floor(+member.addedAt / 1000) > timestamp) return null;
      await inbox
        .updateOne(
          { _id: id },
          {
            $setOnInsert: {
              restaurant: member.restaurant,
              memberId: member.memberId,
              name: member.name,
              phone,
              kind,
              ...extra,
              timestamp,
              request: randomUUID(),
              stage: 'queued',
              attempts: 0,
              availableAt: new Date(),
              expiresAt: new Date(timestamp * 1000 + 30 * 86400000),
            },
          },
          { upsert: true },
        )
        .catch((e) => {
          if (e.code !== 11000) throw e;
        });
      return id;
    },
    async claimWhatsApp(id) {
      return inbox.findOneAndUpdate(
        {
          ...(id && { _id: id }),
          stage: { $in: ['queued', 'reply'] },
          availableAt: { $lte: new Date() },
        },
        {
          $set: { token: randomUUID(), availableAt: new Date(Date.now() + 180000) },
          $inc: { attempts: 1 },
        },
        { sort: { availableAt: 1 }, returnDocument: 'after' },
      );
    },
    async paymentReceipts(row) {
      const filter = { restaurant: row.restaurant, memberId: row.memberId, receiptBill: { $exists: true } };
      if (row.targetBill) filter.receiptBill = row.targetBill;
      if (!row.targetBill && row.replyTo) filter.$or = [{ replyId: row.replyTo }, { _id: row.replyTo }];
      if (!row.targetBill && !row.replyTo) {
        filter.timestamp = { $gte: row.timestamp - 86400, $lte: row.timestamp };
        filter.replyId = { $exists: true };
        const latest = await inbox.findOne(filter, { ...options(), sort: { completedAt: -1 } });
        // A bare 'cash' after a newer paid receipt must never settle an older unpaid bill.
        if (!latest?.awaitingPayment) return latest ? [latest] : [];
        filter.awaitingPayment = true;
      }
      return inbox.find(filter, options()).limit(2).toArray();
    },
    async closePaymentPrompt(row, billId) {
      await inbox.updateOne({ receiptBill: billId, memberId: row.memberId, restaurant: row.restaurant },
        { $set: { awaitingPayment: false } }, options());
    },
    claimAcknowledgement: id => inbox.findOneAndUpdate(
      { _id: id, media: { $exists: true }, stage: 'queued', acknowledged: { $ne: true } },
      { $set: { acknowledged: true } }, { returnDocument: 'after' }),
    retryAcknowledgement: id => inbox.updateOne({ _id: id, stage: 'queued' }, { $unset: { acknowledged: 1 } }),
    staffSaleReview: (row) =>
      inbox.findOne({
        restaurant: row.restaurant,
        memberId: row.memberId,
        review: { $exists: true },
        $or: [{ _id: row.replyTo }, { replyId: row.replyTo }],
      }),
    dismissSaleReview: (restaurant, id) =>
      inbox.updateOne(
        { _id: id, restaurant, 'review.status': 'open' },
        { $set: { 'review.status': 'dismissed', expiresAt: new Date(Date.now() + 30 * 86400000) } }, options(),
      ),
    whatsappMember: (row) =>
      members.findOne({ _id: row.phone, memberId: row.memberId, restaurant: row.restaurant }),
    whatsappPending: (id) =>
      inbox.findOne(
        { _id: id, stage: { $in: ['queued', 'reply'] } },
        { projection: { availableAt: 1 } },
      ),
    async finishWhatsApp(row, apply) {
      return transaction(async (session) => {
        const guard = { _id: row._id, stage: 'queued', token: row.token };
        if (
          !(await inbox.updateOne(guard, { $set: { processing: true } }, { session })).matchedCount
        )
          return;
        const member = await members.findOneAndUpdate(
          { _id: row.phone, restaurant: row.restaurant, memberId: row.memberId },
          { $set: { lastMessage: row._id } },
          { session },
        );
        if (!member) {
          await inbox.updateOne(guard, { $set: { stage: 'done' } }, { session });
          return;
        }
        const { summary, posted = false, review, resolves, receiptBill, awaitingPayment } = await inSession(session, apply);
        if (resolves) {
          const updated = await inbox.updateOne(
            {
              _id: resolves,
              restaurant: row.restaurant,
              memberId: row.memberId,
              'review.status': 'open',
            },
            {
              $set: {
                'review.status': 'resolved',
                resolvedBy: row._id,
                expiresAt: new Date(Date.now() + 30 * 86400000),
              },
            },
            { session },
          );
          if (!updated.modifiedCount)
            throw httpError(409, 'This sale review has already been closed.');
        }
        await inbox.updateOne(
          guard,
          {
            $set: {
              stage: 'reply',
              summary,
              posted,
              ...(review && { review }),
              ...(receiptBill && { receiptBill, awaitingPayment }),
              attempts: 0,
              availableAt: new Date(),
              completedAt: new Date(),
            },
            ...(review && { $unset: { expiresAt: 1 } }),
          },
          { session },
        );
      });
    },
    async releaseWhatsApp(row, done = false, replyId) {
      const expired = Date.now() - row.timestamp * 1000 >= 86400000;
      const terminal = done || row.attempts >= 4 || expired;
      await inbox.updateOne(
        { _id: row._id, stage: row.stage, token: row.token },
        {
          $set: terminal
            ? { stage: done ? 'done' : 'failed', ...(replyId && { replyId }) }
            : { availableAt: new Date(Date.now() + 10000 * 2 ** (row.attempts - 1)) },
        },
      );
    },
  };
}
