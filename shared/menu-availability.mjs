// India uses UTC+05:30 year-round. Expiry is the shop's midnight, on every device.
export function indiaDay(now = Date.now()) {
  return new Date(now + 19800000).toISOString().slice(0, 10);
}

export function menuStatus(items, date = indiaDay()) {
  const available = [], soldOut = [];
  for (const { id, name, variant, soldOutDay } of items) {
    const list = soldOutDay === date ? soldOut : available;
    list.push({ id, name, variant });
  }
  return { date, total: items.length, availableCount: available.length, soldOutCount: soldOut.length, available, soldOut };
}
