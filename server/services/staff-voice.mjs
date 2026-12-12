import { z } from 'zod';
import { voiceInput } from './voice-input.mjs';
import { basketSchema, vendorEntries } from '../schemas.mjs';
import {stockVoiceMode} from './stock-language.mjs';
import { movement } from '../inventory-store.mjs';
import { httpError } from '../errors.mjs';
import { indiaDay } from '../../shared/menu-availability.mjs';
import { billTotals } from '../../shared/bill-totals.mjs';

const money = (paise) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(paise / 100);
const unclear = (text) => () => ({
  summary: text + ' Please send the complete entry in a new voice note.',
});
const intentSchema = z.object({
  action: z.enum(['order', 'vendor', 'inventory', 'sale', 'unclear']),
  mode: z.enum(['receive', 'use', 'count']).nullable(),
  amount: z.number().int().positive().max(1e9).nullable(),
  method: z.enum(['cash', 'upi']).nullable(),
  itemized: z.boolean(),
});
export async function planStaffVoice({ store, understand, speech, channel }, row) {
  const shop = row.restaurant;
  const previous = row.replyTo ? await store.staffSaleReview(row) : null;
  if (previous && previous.review.status !== 'open')
    return () => ({ summary: 'This sale review has already been closed.' });
  if (row.replyTo && !previous)
    return unclear('To complete a sale, reply to the original sale awaiting dish details.');
  const file = await channel.audio(row.media);
  const menu = (await store.menuFor(shop)).map(({ id, name, variant, soldOutDay, price }) => ({
    id,
    name,
    variant,
    price,
    soldOut: soldOutDay === indiaDay(),
  }));
  const heard = await voiceInput(
    speech,
    file,
    menu.map((i) => i.name), 'verbatim',
    store.voiceLog('staffVoice', {restaurant:shop, channel:'whatsapp', member:row.memberId, attempt:row.request}),
  );
  const { transcript, ...language } = heard;
  const parse = (kind, context = {}) => understand(kind, transcript, { ...language, ...context });
  const intent = intentSchema.parse(
    await parse('staffIntent', previous ? { saleReview: previous.review } : {}),
  );
  if (previous && intent.action !== 'sale')
    return unclear(
      'Please reply to the original sale with just the dishes and quantities for that sale.',
    );
  if (previous) {
    intent.method ??= previous.review.method;
    intent.amount ??= previous.review.amount;
    if (previous.review.amount !== null && intent.amount !== previous.review.amount)
      return unclear('The amount differs from the original sale. Please check your entry.');
  }
  if (intent.action === 'vendor') {
    const ledger = await store.vendors(shop);
    const draft = await parse('vendor', {
      vendors: ledger.balances,
      recentEntries: ledger.events.slice(-50),
    });
    const entries = vendorEntries.parse(draft.entries);
    if (
      draft.question ||
      draft.editId != null ||
      draft.recipientSource !== 'named' ||
      !entries.length ||
      entries.some((e) => e.kind !== 'payment' || !e.vendor.trim() || e.amount <= 0)
    )
      return unclear('Say the vendor name and the amount you paid.');
    return async () => {
      await store.postVendor(shop, row.request, entries);
      return {
        posted: true,
        summary:
          entries
            .map((e) => 'Recorded payment of ' + money(e.amount) + ' to ' + e.vendor)
            .join('; ') + '.',
      };
    };
  }
  if (intent.action === 'inventory') {
    await store.ensureEnglishInventory(shop,understand);
    const stock = await store.inventory(shop);
    const draft = await parse('inventory', {
      mode: intent.mode,
      items: stock.items.map((i) => i.name),
    });
    const mode=stockVoiceMode(draft);
    const parsed = movement.safeParse({
      source: 'voice',
      mode,
      request: row.request,
      version: stock.version,
      lines: draft.lines,
    });
    if (!parsed.success)
      return unclear('Say received, used or counted, then the ingredient, amount and unit.');
    parsed.data.lines=await store.englishStockLines(shop,parsed.data.lines,understand);
    return async () => {
      await store.postInventory(shop, parsed.data);
      return {
        posted: true,
        summary:
          { receive: 'Received', use: 'Used', count: 'Counted' }[mode] +
          ' ' +
          parsed.data.lines.map((i) => i.quantity + ' ' + i.unit + ' ' + i.name).join(', ') +
          '.',
      };
    };
  }
  if (intent.action === 'sale' && !intent.itemized) {
    if (previous) return unclear('The original sale still needs dish names and quantities.');
    const detail = [
      intent.amount === null ? null : money(intent.amount),
      intent.method?.toUpperCase(),
    ]
      .filter(Boolean)
      .join(' ');
    return () => ({
      summary:
        'Sale' +
        (detail ? ' of ' + detail : '') +
        ' is awaiting dish details. Reply to your original voice note with the dish names, quantities and payment method.',
      review: { status: 'open', amount: intent.amount, method: intent.method },
    });
  }
  if (intent.action === 'sale' && !intent.method)
    return unclear(
      'Say which dishes were sold, their quantities and whether payment was by cash or UPI.',
    );
  if (intent.action === 'order' || intent.action === 'sale') {
    const draft = await parse('order', {
      menu,
      basket: [],
      phrases: await store.phrasesFor(shop),
      orderNote: null,
      staffAction: intent.action,
    });
    const lines = basketSchema.parse(draft.lines);
    if (draft.question || draft.payment || !lines.length)
      return unclear(draft.question || 'Say the menu item, portion and quantity for a new order.');
    const prices = Object.fromEntries(menu.map((i) => [i.id, i.price]));
    if (lines.some((l) => !menu.some((i) => i.id === l.item && !i.soldOut)))
      return unclear('One of the dishes is unavailable.');
    const settings = await store.staffShop(shop);
    const total = billTotals(
      lines.map((l) => ({ ...l, price: prices[l.item] })),
      settings.gstBps ?? 0,
    ).total;
    if (intent.action === 'sale' && intent.amount !== null && intent.amount !== total)
      return unclear('The spoken amount differs from the menu bill total of ' + money(total) + '.');
    const orderNote = z.string().trim().max(600).nullish().parse(draft.orderNote);
    return async () => {
      const bill = await store.createBill(
        shop,
        row.request,
        lines,
        prices,
        settings.gstBps ?? 0,
        orderNote,
        'dine-in',
      );
      if (!bill) throw httpError(422, 'A dish is no longer on the menu.');
      if (intent.action === 'sale') await store.recordPayment(shop, bill.id, intent.method);
      return {
        posted: true,
        resolves: previous?._id,
        summary:
          'Bill #' +
          bill.number +
          ' · ' +
          bill.lines
            .map((l) => l.quantity + ' × ' + l.name + (l.variant ? ' ' + l.variant : ''))
            .join(', ') +
          ' · ' +
          money(bill.total) +
          (intent.action === 'sale' ? ' paid by ' + intent.method.toUpperCase() : ' unpaid') +
          '.',
      };
    };
  }
  return unclear(
    'I could not identify one new order, vendor payment, stock change or completed sale.',
  );
}

export async function processStaffMessage(deps, id) {
  const { store, channel } = deps;
  const row = await store.claimWhatsApp(id);
  if (!row) return false;
  try {
    if (Date.now() / 1000 - row.timestamp >= 86400 || !(await store.whatsappMember(row))) {
      await store.releaseWhatsApp(row, true);
      return true;
    }
    if (row.stage === 'reply') {
      const replyId = await channel.reply(row.phone, row._id, row.summary);
      await store.releaseWhatsApp(row, true, replyId);
      return true;
    }
    try {
      const apply = await planStaffVoice(deps, row);
      await store.finishWhatsApp(row, apply);
    } catch (error) {
      if (error instanceof z.ZodError || [400, 404, 409, 422].includes(error.status)) {
        await store.finishWhatsApp(
          row,
          unclear(error instanceof z.ZodError ? 'Some details were unclear.' : error.message),
        );
      } else if (row.attempts >= 4) {
        await store.finishWhatsApp(row, () => ({
          summary: 'Pankti could not process this recording. Please send the entry again.',
        }));
      } else throw error;
    }
  } catch (error) {
    await store.releaseWhatsApp(row);
    console.warn('WhatsApp work deferred:', error.name);
  }
  return true;
}

export function startStaffWorker(deps) {
  let stopped = false,
    timer,
    active;
  async function tick() {
    let worked = false;
    try {
      worked = await processStaffMessage(deps);
    } catch (e) {
      console.warn('WhatsApp worker:', e.name);
    }
    if (!stopped) timer = setTimeout(start, worked ? 0 : 1500).unref();
  }
  function start() {
    active = tick();
  }
  start();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
