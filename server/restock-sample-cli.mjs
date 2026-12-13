// Run locally against the same database and WhatsApp sender as the private Pankti server.
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { connect } from './db/mongo.mjs';
import { metaChannel } from './services/whatsapp-meta.mjs';

const [shopId, role, action = 'check'] = process.argv.slice(2);
if (!shopId || !['owner', 'vendor'].includes(role) || !['check', 'send', 'status'].includes(action)) {
  console.error('Usage: node --env-file=.env server/restock-sample-cli.mjs SHOP_ID owner|vendor [check|send|status]');
  process.exit(1);
}
const { db, client } = await connect();
try {
  const shop = await db.collection('restaurants').findOne({ _id: shopId });
  if (!shop) throw Error('Restaurant not found.');
  const sends = db.collection('restock_sample_sends');
  if (action === 'status') {
    const last = await sends.findOne({ restaurant: shopId, role }, { sort: { createdAt: -1 } });
    console.log(last ? (last.delivery || last.state) + (last.providerCode ? ' (Meta ' + last.providerCode + ')' : '') : 'No sample sent.');
  } else {
    const account = role === 'owner' && await db.collection('phone_accounts').findOne({ uid: shop.owner, disabled: false });
    const phone = role === 'owner' ? account?._id : shop.restock?.vendor?.phone;
    if (!phone || (role === 'vendor' && !shop.restock?.vendorConsent))
      throw Error(role === 'owner' ? 'No registered owner phone.' : 'Save a consenting supplier in Profile first.');
    const pdf = await readFile(new URL('../apps/web/public/whatsapp/' + role + '-sample.pdf', import.meta.url));
    if (pdf.subarray(0, 5).toString() !== '%PDF-') throw Error('Invalid sample PDF.');
    console.log(shop.name, role, 'ending', phone.slice(-4), '· sample PDF ready');
    if (action === 'send') {
      const channel = metaChannel();
      if (!channel.ready) throw Error('WhatsApp sender configuration is missing.');
      await sends.createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 86400 });
      const _id = randomUUID();
      await sends.insertOne({ _id, restaurant: shopId, role, phone, rank: 0, createdAt: new Date(), state: 'submitting' });
      try {
        const message = await channel.sampleDocument(role, phone, pdf, _id);
        await sends.updateOne({ _id }, { $set: { message, state: 'accepted' } });
        console.log('Accepted by Meta. Check status for delivery.');
      } catch (error) {
        await sends.updateOne({ _id }, { $set: { state: error.providerStatus ? 'provider error' : 'unconfirmed' } });
        throw error;
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
