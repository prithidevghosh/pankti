import { englishStockLines } from './stock-language.mjs';
import { httpError } from '../errors.mjs';
const round = (n) => Math.round(n * 1e6) / 1e6;

// Translate outside the transaction. Recheck the snapshot before rekeying stock and diary references.
export async function normalizeLegacyInventory(db, transaction, restaurant, understand, identity) {
  const stock = db.collection('inventory_items'),
    history = db.collection('inventory_entries');
  const old = await stock.find({ restaurant, englishLabel: { $ne: true } }).toArray();
  if (!old.length) return;
  const labels = await englishStockLines(db, restaurant, old, understand);
  const byId = new Map(
    labels.map((row) => [row._id, { ...row, ...identity(restaurant, row.name, row.unit) }]),
  );
  const targets = [...new Set([...byId.values()].map((row) => row.itemId))];
  await transaction(async (session) => {
    const rows = await stock
      .find({ restaurant, _id: { $in: [...byId.keys(), ...targets] } }, { session })
      .toArray();
    if (rows.every((r) => r.englishLabel)) return;
    if (
      old.some(
        (r) =>
          !rows.some(
            (n) =>
              n._id === r._id &&
              n.updated === r.updated &&
              n.quantity === r.quantity &&
              !n.englishLabel,
          ),
      )
    )
      throw httpError(409, 'Stock changed while updating ingredient names. Refresh and try again.');
    const groups = new Map();
    for (const row of rows) {
      const label = byId.get(row._id) ?? { ...row, itemId: row._id, factor: 1 };
      const group = groups.get(label.itemId) ?? {
        _id: label.itemId,
        restaurant,
        name: label.name,
        unit: label.unit,
        category: label.category,
        englishLabel: true,
        quantity: 0,
        threshold: null,
        updated: row.updated,
      };
      group.quantity = round(group.quantity + row.quantity * label.factor);
      if (row.threshold != null)
        group.threshold = Math.max(group.threshold ?? 0, round(row.threshold * label.factor));
      if (row.updated > group.updated) group.updated = row.updated;
      groups.set(label.itemId, group);
    }
    // Work backwards from current balances, retaining the original diary lines for audit.
    const balances = new Map([...groups].map(([id, g]) => [id, g.quantity]));
    const cursor = history
      .find({ restaurant, 'changes.itemId': { $in: rows.map((r) => r._id) } }, { session })
      .sort({ version: -1 });
    for await (const entry of cursor) {
      const changes = entry.changes.slice();
      for (let i = changes.length - 1; i >= 0; i--) {
        const c = changes[i],
          label = byId.get(c.itemId),
          id = label?.itemId ?? c.itemId,
          group = groups.get(id);
        if (!group) continue;
        const after = balances.get(id),
          delta = round(c.delta * (label?.factor ?? 1)),
          before = round(after - delta);
        changes[i] = { ...c, itemId: id, name: group.name, unit: group.unit, before, after, delta };
        balances.set(id, before);
      }
      await history.updateOne(
        { _id: entry._id, restaurant },
        { $set: { changes, originalChanges: entry.originalChanges ?? entry.changes } },
        { session },
      );
    }
    for (const [_id, group] of groups)
      await stock.replaceOne({ _id, restaurant }, group, { session, upsert: true });
    const obsolete = old.map((r) => r._id).filter((id) => !groups.has(id));
    if (obsolete.length)
      await stock.deleteMany({ restaurant, _id: { $in: obsolete } }, { session });
  });
}
