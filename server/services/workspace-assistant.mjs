import {forecastMeasureView,speakPrepSavings} from './dated-forecast.mjs';
import {spokenStockMeasure} from './overview-stock-answer.mjs';
import { z } from 'zod';
import actionWords from '../locales/shop-actions.json' with { type: 'json' };
import { toolsForShop } from './workspace-tools.mjs';
import { httpError } from '../errors.mjs';
import { indiaPhone } from '../phone-auth.mjs';
import { movement } from '../inventory-store.mjs';

const sensitive = new Set(['setRecipient', 'addStaff', 'removeStaff']);
const prohibited = new Set(['__proto__', 'constructor', 'prototype']);
const object = z.record(z.string(), z.unknown());
const argsSchema = z
  .object({
    params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
    query: object.default({}),
    body: object.default({}),
    section: z.string().max(200).optional(),
    match: z.string().max(160).optional(),
    offset: z.number().int().min(0).max(1e6).default(0),
  })
  .strict();

function parseArgs(json, route, op) {
  if (json.length > 30000) throw httpError(422, 'Requested change is too large.');
  const value = JSON.parse(json || '{}', (k, v) => {
    if (prohibited.has(k)) throw httpError(422, 'Invalid argument.');
    return v;
  });
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length &&
    !Object.keys(value).some((k) => Object.hasOwn(argsSchema.shape, k))
  ) {
    const param = route.match(/:([a-zA-Z]+)/)?.[1];
    const { [param]: id, ...rest } = value;
    const target = route.startsWith('GET ') || op === 'history' ? 'query' : 'body';
    return argsSchema.parse({
      ...(param && id !== undefined && { params: { [param]: id } }),
      [target]: rest,
    });
  }
  return argsSchema.parse(value);
}
function readPage(data, { section, match, offset }) {
  let item = data;
  for (const key of section?.split('.') || []) {
    if (!item || prohibited.has(key) || !Object.hasOwn(item, key))
      return { error: 'No such section', keys: Object.keys(data) };
    item = item[key];
  }
  function project(value, depth = 0) {
    if (Array.isArray(value)) {
      const rows =
        depth === 0 && match
          ? value.filter((r) => JSON.stringify(r).toLowerCase().includes(match.toLowerCase()))
          : value;
      const start = depth === 0 ? offset : 0;
      const size = depth === 0 ? 40 : depth === 1 ? 12 : 5;
      return {
        total: rows.length,
        offset: start,
        next: start + size < rows.length ? start + size : null,
        rows: rows.slice(start, start + size).map((r) => project(r, depth + 1)),
      };
    }
    if (!value || typeof value !== 'object')
      return typeof value === 'string' ? value.slice(0, 1200) : value;
    if (value instanceof Date) return value.toISOString();
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([k]) =>
            !['qr', 'image', 'fingerprint', 'targetKey', 'owner', 'request', 'inputHash'].includes(
              k,
            ),
        )
        .map(([k, v]) => [k, project(v, depth + 1)]),
    );
  }
  const result = project(item);
  if (JSON.stringify(result).length > 24000)
    return {
      keys: Object.keys(item),
      detail: 'Choose a nested section, or filter the array with match.',
    };
  return result;
}

const bankData = (shop) => ({
  payee: shop.payee ?? null,
  upi: shop.qr ? new URL(shop.qr).searchParams.get('pa') : null,
  bankAccountNumber: null,
  ifsc: null,
  bankBalance: null,
  linkedBankFeed: false,
});

const historySchema = z
  .object({
    dataset: z.enum(['bills', 'stock', 'invoices']),
    search: z.string().max(150).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    offset: z.number().int().min(0).max(1000000).default(0),
  })
  .strict();
export function workspaceHistory(db) {
  return async (shop, input) => {
    const { dataset, from, to, search, offset } = historySchema.parse(input);
    const [collection, fields, searchFields] = {
      bills: [
        'bills',
        'number created lines total subtotal gstAmount received method paid movements serviceChannel',
        'lines.name orderNote',
      ],
      stock: [
        'inventory_entries',
        'version created mode source changes notes vendor orderNumber',
        'changes.name vendor',
      ],
      invoices: [
        'vendor_invoices',
        'vendor number created revision lines total check',
        'vendor number lines.name',
      ],
    }[dataset];
    const filter = { restaurant: shop };
    if (from && to && from > to) throw httpError(422, 'Date range is reversed.');
    if (from || to) {
      const start = from && new Date(from + 'T00:00:00+05:30'),
        end = to && new Date(Date.parse(to + 'T00:00:00+05:30') + 86400000);
      // Inventory and invoice records have used both BSON dates and ISO timestamps.
      const bounds = (f) => ({ ...(start && { $gte: f(start) }), ...(end && { $lt: f(end) }) });
      filter.$and = [
        { $or: [{ created: bounds((d) => d) }, { created: bounds((d) => d.toISOString()) }] },
      ];
    }
    if (search) {
      const literal = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = searchFields
        .split(' ')
        .map((k) => ({ [k]: { $regex: literal, $options: 'i' } }));
      if (dataset === 'bills' && /^\d+$/.test(search)) filter.$or.push({ number: Number(search) });
    }
    const rows = await db
      .collection(collection)
      .find(filter, { projection: Object.fromEntries(fields.split(' ').map((k) => [k, 1])) })
      .sort({ created: -1, _id: -1 })
      .skip(offset)
      .limit(21)
      .toArray();
    return { rows: rows.slice(0, 20), next: rows.length > 20 ? offset + 20 : null };
  };
}

function checkedProposal(op, args, shop) {
  if (op === 'setRecipient') {
    const { address, payee } = z
      .object({
        address: z
          .string()
          .trim()
          .regex(/^[\w.\-]{2,128}@[\w.\-]{2,64}$/),
        payee: z.string().trim().min(1).max(96),
      })
      .strict()
      .parse(args.body);
    return {
      op,
      address,
      payee,
      oldQr: shop.qr ?? null,
      label: 'Payment recipient · ' + payee + ' · ' + address,
    };
  }
  const phone = z
    .string()
    .regex(indiaPhone)
    .parse(op === 'addStaff' ? args.body.phone : args.params.phone);
  const name = op === 'addStaff' ? z.string().trim().min(1).max(96).parse(args.body.name) : null;
  return {
    op,
    name,
    phone,
    label:
      (op === 'addStaff' ? 'Grant WhatsApp access · ' + name : 'Remove WhatsApp access') +
      ' · ' +
      phone,
  };
}

function withReadback(text, proposal) {
  const fields =
    proposal.op === 'setRecipient'
      ? [proposal.address, proposal.payee]
      : [proposal.phone, proposal.name].filter(Boolean);
  return fields.every((field) => text.includes(field)) ? text : text + ' ' + proposal.label + '.';
}

export async function confirmWorkspace(store, understand, question, ctx) {
  const { proposal, language } = ctx.previousAnswer;
  const result = await understand('workspaceConsent', question, {
    language,
    proposal: proposal.label,
  });
  if (result.decision === 'other') return null;
  const reply = (text) => ({ language, text, facts: [] });
  return ctx.commit(async () => {
    await store.consumeVoiceProposal(ctx.shop.id, ctx.uid, ctx.previousId);
    if (result.decision !== 'yes') return reply(result.text);
    const shop = await store.restaurantFor(ctx.uid);
    if (proposal.op === 'setRecipient') {
      const uri = new URL('upi://pay');
      uri.searchParams.set('pa', proposal.address);
      uri.searchParams.set('pn', proposal.payee);
      if (!(await store.changeVoiceRecipient(shop.id, proposal.oldQr, uri.href, proposal.payee)))
        throw httpError(409, 'The payment recipient changed. Please review the new details.');
    } else {
      if (ctx.staffBlocked)
        throw httpError(403, 'Verified owner sign-in is required for WhatsApp team changes.');
      if (proposal.op === 'addStaff') await store.addStaff(shop.id, proposal.phone, proposal.name);
      else if (!(await store.removeStaff(shop.id, proposal.phone)).deletedCount)
        throw httpError(404, 'Staff member not found.');
    }
    return { ...reply(withReadback(result.text, proposal)), changed: true };
  });
}

// Only the assistant's read tool uses display currency. Store and API writes use paise.
function spokenVendorLedger(data,language){
  const currency = new Intl.NumberFormat(language,{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
  const money = paise => currency.format(paise/100);
  return {
    ...data,
    balances:data.balances.map(row=>({...row,due:money(row.due)})),
    events:data.events.map(row=>({...row,amount:money(row.amount),paid:money(row.paid)})),
  };
}

function prepRanking(state) {
  const policy = state.saved?.policy ?? 'balanced';
  const rows = state.nextService.dishes.map((d) => ({
    name: d.name,
    planned: state.saved?.portions?.[d.name] ?? d.plans[policy],
    expected: d.pointEstimate,
  }));
  const ends = (key) => {
    const sorted = rows.filter((r) => Number.isFinite(r[key])).sort((a, b) => b[key] - a[key]);
    const group = (value) => ({
      value,
      dishes: sorted.filter((r) => r[key] === value).map((r) => r.name),
    });
    return { highest: group(sorted[0]?.[key]), lowest: group(sorted.at(-1)?.[key]) };
  };
  return { policy, planned: ends('planned'), forecast: ends('expected') };
}

async function prepPatch(invoke, req) {
  const state = await invoke('GET /api/prep/next', req);
  const { body } = req,
    { saved, nextService } = state;
  const policy = body.policy ?? saved?.policy ?? 'balanced';
  const baseline = Object.fromEntries(
    nextService.dishes.map((d) => [d.name, d.plans[policy]]),
  );
  const portions = {
    ...baseline,
    ...(!body.policy || body.policy === saved?.policy ? saved?.portions : {}),
    ...body.portions,
  };
  const service = body.service ?? saved?.service ?? { event: '', excluded: [] };
  for (const name of service.excluded || []) portions[name] = 0;
  return {
    ...req,
    body: { ...body, policy, portions, costs: { ...saved?.costs, ...body.costs }, service },
  };
}

export async function workspaceAnswer(store, understand, question, selected, today, language, ctx) {
  const observations = [];
  const reply = (text) => ({ language, text, facts: [], workspace: true });
  const { shop, uid, invoke } = ctx;
  const available = Object.fromEntries(
    Object.entries(toolsForShop)
      .filter(([op]) => op !== 'prepExample' || ctx.allowPrepExample)
      .filter(
        ([op, [route]]) =>
          ctx.canWrite ||
          route.startsWith('GET ') ||
          ['paymentSetup', 'history', 'invoiceLines'].includes(op),
      )
      .filter(
        ([key]) =>
          !ctx.staffBlocked || !['staff', 'addStaff', 'removeStaff', 'dismissReview'].includes(key),
      )
      .map(([k, [, d]]) => [k, d]),
  );
  for (let round = 0; round < 9; round++) {
    const step = await understand('workspaceStep', question, {
      today,
      tomorrow: new Date(Date.parse(today)+86400000).toISOString().slice(0,10),
      dayAfterTomorrow: new Date(Date.parse(today)+2*86400000).toISOString().slice(0,10),
      selected,
      forecastDate:ctx.forecastDate,
      language,
      tools: available,
      observations,
      previous: ctx.previousAnswer && {
        question: ctx.previousQuestion,
        answer: ctx.previousAnswer.text,
        forecastDate: ctx.previousAnswer.forecastDate,
      },
    });
    if (step.op === 'clarify') return reply(step.text);
    const last = observations.at(-1);
    const canAnswer = last?.ok || (last?.readOnlyRejection && observations.some(o=>o.ok));
    if (step.op === 'answer' && canAnswer) {
      const sheet = observations.findLast(o => ['prep','prepExample','forecast'].includes(o.op) && o.ok);
      const response = reply(
        sheet?.demo && !step.text.includes(sheet.date)
          ? 'Demo · ' + sheet.date + '. ' + step.text
          : step.text,
      );
      if (sheet && !sheet.demo && sheet.date) response.forecastDate = sheet.date;
      return response;
    }
    if (!Object.hasOwn(available, step.op)) {
      observations.push({ readOnlyRejection:!ctx.canWrite, error: ctx.canWrite ? 'Choose an operation from the available tools.' :
        'This is a read-only question. For a hypothetical stock calculation, read inventory once and answer the arithmetic without changing stock.' });
      continue;
    }
    const op = step.op,
      [route] = toolsForShop[op];
    let args;
    try {
      args = parseArgs(step.args, route, op);
      ctx.onActivity?.(op);
      if (sensitive.has(op)) {
        const proposal = checkedProposal(op, args, shop);
        return { ...reply(withReadback(step.text, proposal)), proposal };
      }
      let req = { uid, restaurant: shop, params: args.params, query: args.query, body: args.body };
      if (op === 'forecast' && ctx.forecastDate) req.query = {...req.query,date:ctx.forecastDate};
      if (op === 'prep' && !ctx.canWrite) req.query = {...req.query, upcoming:'1'};
      if (
        op === 'paymentSetup' ||
        op === 'history' ||
        op === 'invoiceLines' ||
        route.startsWith('GET ')
      ) {
        const data =
          op === 'paymentSetup'
            ? bankData(shop)
            : op === 'history'
              ? await store.workspaceHistory(shop.id, args.query)
              : await invoke(route, req);
        if (op==='forecast' && !ctx.canWrite && args.query.measure==='savings' && !observations.length) {
          const text=speakPrepSavings(data,language);
          if (text) return {...reply(text),forecastDate:data.date};
        }
        const prepSheet = op === 'prep' || op === 'prepExample';
        const view = op === 'forecast' ? forecastMeasureView(data,args.query.measure) :
          op === 'inventory' ? {...data,items:data.items.map(row=>({...row,spokenQuantity:spokenStockMeasure(row,language)}))} :
          op === 'vendors' ? spokenVendorLedger(data,language) :
          prepSheet && !args.section
            ? {
                version: data.version,
                demo: data.demo,
                date: data.nextService.date,
                locked: data.locked,
                generatedAt: data.generatedAt,
                dishes: data.nextService.dishes.map(
                  ({ name, plans, low, high, expectedPortions, median, baseline }) => ({
                    name,
                    expectedPortions,
                    median,
                    baseline,
                    low,
                    high,
                    plans,
                    saved: data.saved?.portions?.[name],
                  }),
                ),
              }
            : data;
        let result = readPage(view, args);
        if (op === 'menuAvailability' && args.match && result.total === 0) {
          result = { ...readPage(view, { ...args, match: undefined }), hint: 'No literal match. These are the actual menu names. Compare by meaning in the speaker’s language.' };
        }
        observations.push({
          op,
          ok: true,
          args: step.args,
          result,
          ...(op === 'forecast' && { demo: data.demo, date: data.date }),
          ...(prepSheet && {
            demo: data.demo,
            version: data.version,
            date: data.nextService.date,
            prepRanking: prepRanking(data),
          }),
        });
        continue;
      }

      if (op === 'receiveInvoiceStock') {
        const id = z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(args.params.id ?? args.body.id);
        const receipt = await invoke(toolsForShop.invoiceLines[0], { ...req, params: { id } });
        const entry = movement.parse({
          request: ctx.turnId,
          mode: 'receive',
          source: 'bill',
          version: 0,
          billId: id,
          billRevision: receipt.revision,
          lines: receipt.lines,
        });
        return await ctx.commit(async () => {
          const result = await store.postInventory(shop.id, entry);
          return result.duplicate
            ? reply('This invoice has already been received into stock.')
            : { ...reply(step.text), changed: true };
        });
      }
      if (op === 'setMenuAvailability') {
        const item = z.string().uuid().parse(args.body.item);
        const available = z.boolean().parse(args.body.available);
        const pages = observations.filter(o => o.op === 'menuAvailability' && o.ok);
        const seen = pages.some(({ result }) =>
          [result.rows, result.available?.rows, result.soldOut?.rows].some(rows =>
            Array.isArray(rows) && rows.some(row => row.id === item)));
        if (!seen) {
          observations.push({ op, error: 'Read menuAvailability and choose an exact dish and portion from the returned rows.' });
          continue;
        }
        return await ctx.commit(async () => {
          await invoke(route, { ...req, body: [{ item, available }] });
          return { ...reply(step.text), changed: true, menuChanged: true, menuRefs: [item] };
        });
      }
      if (op === 'changeStock') {
        const entry = movement.parse({
          ...args.body,
          source: 'voice',
          request: ctx.turnId,
          billId: undefined,
          billRevision: undefined,
        });
        await store.ensureEnglishInventory(shop.id, understand);
        entry.lines = await store.englishStockLines(shop.id, entry.lines, understand);
        return await ctx.commit(async () => {
          await store.postInventory(shop.id, entry);
          return { ...reply(step.text), changed: true };
        });
      }
      if (op === 'savePrep') {
        const sheet = observations.findLast((o) => o.op === 'prep' && o.ok);
        if (!sheet?.version) {
          observations.push({ op, error: 'Read the current prep sheet first.' });
          continue;
        }
        // Bind the edit to the sheet actually read. The dashboard handler rejects a superseded version.
        req.query = {date:sheet.date};
        req.body = { ...req.body, version: sheet.version, date: sheet.date };
      }
      if (op === 'refreshPrep') {
        const data = await invoke(route, req);
        return { ...reply(step.text + ' · ' + data.nextService.date), changed: true };
      }
      return await ctx.commit(async () => {
        if (op === 'profileSettings') {
          const profile = await store.accountDetails(uid);
          const current = await store.restaurantFor(uid);
          req = {
            ...req,
            body: {
              name: profile.name,
              businessName: current.name,
              city: current.city,
              ...req.body,
            },
          };
        }
        if (op === 'savePrep') {
          const saved = await invoke(route, await prepPatch(invoke, req));
          const details = Object.keys(req.body.portions ?? {}).map(
            (name) => name + ' × ' + saved.saved.portions[name],
          );
          const receipt = [
            actionWords[language].saved,
            saved.demo ? 'Demo' : null,
            saved.nextService.date,
            ...details,
          ]
            .filter(Boolean)
            .join(' · ');
          return { ...reply(receipt), changed: true };
        }
        await invoke(route, req);
        return { ...reply(step.text), changed: true };
      });
    } catch (err) {
      if (!(
        err instanceof z.ZodError ||
        err instanceof SyntaxError ||
        (err.status >= 400 && err.status < 500)
      ))
        throw err;
      if ((op === 'prep' || op === 'forecast') && [409, 422].includes(err.status)) {
        observations.push({op,ok:true,result:{available:false,message:err.message}});
        continue;
      }
      observations.push({
        op,
        error:
          err instanceof z.ZodError
            ? err.issues
                .map((i) => i.path.join('.') + ' ' + i.message)
                .join(', ')
                .slice(0, 450)
            : err.message,
      });
    }
  }
  throw httpError(422, 'I couldn’t finish checking those records. Ask for one part at a time.');
}
