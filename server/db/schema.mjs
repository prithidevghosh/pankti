// Install collection validators and indexes before serving requests.
const string = { bsonType: 'string' };
const optionalText = { bsonType: ['string', 'null'] };
const integer = { bsonType: ['int', 'long', 'double'], multipleOf: 1 };
const amount = { ...integer, minimum: 0 };
const object = (properties) => ({ bsonType: 'object', required: Object.keys(properties), properties });
const line = object({
  item: string,
  name: string,
  variant: string,
  price: { ...integer, minimum: 1 },
  quantity: { bsonType: ['int', 'double', 'long'], multipleOf: 0.25, minimum: 0.25, maximum: 99 },
});
const collections = {
  restaurants: object({
    _id: string,
    owner: string,
    name: string,
    city: string,
    qr: optionalText,
    payee: optionalText,
  }),
  menu: object({
    _id: string,
    restaurant: string,
    name: string,
    category: string,
    variant: string,
    label_key: string,
    price: { ...integer, minimum: 1 },
  }),
  bills: object({
    _id: string,
    restaurant: string,
    number: integer,
    request: string,
    created: string,
    total: amount,
    paid: optionalText,
    method: { enum: [null, 'cash', 'upi'] },
    lines: { bsonType: 'array', minItems: 1, items: line },
  }),
  vendor_events: object({
    restaurant: string,
    id: integer,
    request: string,
    sequence: integer,
    vendor: string,
    vendor_key: string,
    kind: { enum: ['order', 'purchase', 'payment', 'balance'] },
    amount,
    created: string,
    note: string,
  }),
  vendor_edits: object({
    restaurant: string,
    id: integer,
    event: integer,
    details: object({ vendor: string, note: string, amount, paid: amount }),
    created: string,
  }),
  phone_accounts: object({ _id: string, uid: string, disabled: { bsonType: 'bool' } }),
  local_signup_profiles: object({ _id: string, name: string }),
  phone_auth_config: object({ _id: string }),
  phone_challenges: object({
    _id: string,
    phone: string,
    ip: string,
    created: integer,
    attempts: amount,
    checking: { bsonType: 'bool' },
    sid: optionalText,
    expiresAt: { bsonType: 'date' },
  }),
  phone_sessions: object({ _id: string, uid: string, expiresAt: { bsonType: 'date' } }),
  counters: object({ _id: string, value: integer }),
};
const gstBps = { ...amount, maximum: 10000 };
collections.restaurants.properties.gstBps = gstBps;
line.properties.note = { ...string, maxLength: 400 };
Object.assign(collections.bills.properties, {
  gstBps, subtotal: amount, gstAmount: amount,
  received: amount,
  paymentRevision: amount,
  movements: {
    bsonType: 'array',
    items: object({ at: string, amount: integer, method: { enum: ['cash', 'upi'] } }),
  },
});
collections.phrases = object({
  _id: string,
  restaurant: string,
  key: string,
  name: string,
  lines: {
    bsonType: 'array',
    minItems: 1,
    items: object({ item: string, quantity: line.properties.quantity }),
  },
});
const unique = { unique: true };
const indexes = {
  phrases: [[{ restaurant: 1, key: 1 }, unique]],
  restaurants: [[{ owner: 1 }, unique]],
  menu: [[{ restaurant: 1, label_key: 1 }, unique]],
  bills: [
    [{ restaurant: 1, number: 1 }, unique],
    [{ restaurant: 1, request: 1 }, unique],
    [{ restaurant: 1, paid: 1 }],
    [{ restaurant: 1, 'movements.at': 1 }],
    [{ restaurant: 1, created: 1 }],
  ],
  vendor_events: [
    [{ restaurant: 1, id: 1 }, unique],
    [{ restaurant: 1, request: 1, sequence: 1 }, unique],
  ],
  vendor_edits: [[{ restaurant: 1, id: 1 }, unique]],
  phone_accounts: [[{ uid: 1 }, unique]],
  phone_challenges: [
    [{ phone: 1, created: 1 }],
    [{ ip: 1, created: 1 }],
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ],
  phone_sessions: [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
};

async function installCoreCollections(db) {
  for (const [name, schema] of Object.entries(collections)) {
    try {
      await db.createCollection(name, { validator: { $jsonSchema: schema } });
    } catch (error) {
      if (error.code !== 48) throw error;
      try {
        await db.command({ collMod: name, validator: { $jsonSchema: schema } });
      } catch (error) {
        // The v1 bills validator already permits the optional v2 fields.
        // Keep it when Atlas denies changes to the collection validator.
        if (
          name !== 'bills' ||
          error.code !== 8000 ||
          error.codeName !== 'AtlasError' ||
          !error.message.includes('not allowed to do action [collMod]')
        ) throw error;
      }
    }
    for (const [keys, options] of indexes[name] || []) await db.collection(name).createIndex(keys, options);
  }
}

export async function ensureSchema(db) {
  const history = db.collection('schema_versions');
  const latest = await history.find().sort({ _id: -1 }).limit(1).next();
  if (latest?._id > 13) throw Error('This database requires a newer Pankti server.');
  if (latest?._id === 13) return;
  await db.collection('whatsapp_reply_windows').createIndex({expiresAt:1},{expireAfterSeconds:0});
  if (latest?._id !== 12) await installThroughTwelve(db, history, latest);
  await history.updateOne({_id:13},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}
async function installThroughTwelve(db, history, latest) {
  if (latest?._id !== 11) await installThroughEleven(db,history,latest);
  await db.collection('restock_reports').createIndex({token:1},{unique:true});
  await db.collection('restock_reports').createIndex({restaurant:1,day:-1});
  await db.collection('restaurants').createIndex({'restock.enabled':1},{partialFilterExpression:{'restock.enabled':true}});
  await history.updateOne({_id:12},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}
async function installThroughEleven(db,history,latest) {
  if (latest?._id !== 10) await installThroughTen(db,history,latest);
  const log = db.collection('voice_log');
  await log.createIndex({restaurant:1,createdAt:-1});
  await log.createIndex({owner:1,createdAt:-1});
  await log.createIndex({expiresAt:1},{expireAfterSeconds:0});
  await history.updateOne({_id:11},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}
async function installThroughTen(db,history,latest) {
  if (latest?._id !== 9) await installThroughNine(db,history,latest);
  const movements=db.collection('inventory_entries');
  await movements.createIndex({restaurant:1,source:1,orderNumber:-1});
  await movements.createIndex({restaurant:1,'changes.itemId':1,version:-1},{partialFilterExpression:{mode:'count'}});
  await history.updateOne({_id:10},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}
async function installThroughNine(db,history,latest) {
  await db.collection('whatsapp_staff').createIndex({restaurant:1,name:1});
  await db.collection('whatsapp_inbox').createIndex({availableAt:1,stage:1});
  await db.collection('whatsapp_inbox').createIndex({restaurant:1,posted:1,completedAt:-1});
  await db.collection('whatsapp_inbox').createIndex({expiresAt:1},{expireAfterSeconds:0});
  if(latest?._id !== 8) await installThroughEight(db, history, latest);
  await history.updateOne({_id:9},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}

async function installThroughEight(db,history,latest) {
  if (latest?._id !== 7) await installThroughSeven(db, history, latest);
  await db.collection('menu').createIndex({'recipeWork.dueAt':1}, {sparse:true});
  await history.updateOne({_id:8},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}

async function installThroughSeven(db, history, latest) {
  await db.collection('inventory_items').createIndex({ restaurant: 1, name: 1 });
  await db.collection('inventory_entries').createIndex({ restaurant: 1, version: -1 }, {unique: true});
  if (latest?._id === 6) {
    await history.updateOne({_id:7},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
    return;
  }
  if (!latest || latest._id < 4) {
    if (latest && latest._id >= 2) {
      for (const name of ['restaurants', 'bills']) {
        try {
          await db.command({ collMod: name, validator: { $jsonSchema: collections[name] } });
        } catch (error) {
          // Older validators allow these optional fields on Atlas tiers without collMod.
          if (error.code !== 8000 || !error.message.includes('not allowed to do action [collMod]')) throw error;
        }
      }
    }
    if (!latest || latest._id < 2) await installCoreCollections(db);
    await history.updateOne({ _id: 1 }, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true });
    await history.updateOne({ _id: 2 }, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true });
    const transcript = object({
      _id: string, owner: optionalText, restaurant: optionalText,
      task: { enum: ['signup', 'onboarding', 'menu', 'order', 'phrase', 'vendor', 'vendorEdit'] },
      transcript: string, createdAt: { bsonType: 'date' },
    });
    try {
      await db.createCollection('voice_transcripts', { validator: { $jsonSchema: transcript } });
    } catch (error) {
      if (error.code !== 48) throw error;
    }
    const archive = db.collection('voice_transcripts');
    await archive.createIndex({ owner: 1, createdAt: -1 });
    await archive.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await history.updateOne({ _id: 3 }, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true });
    await history.updateOne({ _id: 4 }, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true });
  }
  try {
    await db.createCollection('vendor_invoices', {validator: {$jsonSchema: object({
      _id:string, restaurant:string, created:string, revision:amount, source:{bsonType:'binData'},
      mime:string, vendor:optionalText, number:optionalText, lines:{bsonType:'array',minItems:1},
    })}});
  } catch (error) { if (error.code !== 48) throw error; }
  await db.collection('vendor_invoices').createIndex({restaurant:1,created:-1});
  await history.updateOne({_id:5},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
  try {
    await db.createCollection('overview_questions',{validator:{$jsonSchema:object({
      owner:string,restaurant:string,transcript:string,answer:{bsonType:'object'},createdAt:{bsonType:'date'},
    })}});
  } catch(error) { if(error.code!==48) throw error; }
  await db.collection('overview_questions').createIndex({restaurant:1,createdAt:-1});
  await history.updateOne({_id:6},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
  await history.updateOne({_id:7},{$setOnInsert:{appliedAt:new Date()}},{upsert:true});
}
