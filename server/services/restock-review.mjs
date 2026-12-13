export function incompleteReviewText(report) {
  const missing = report.lines.filter(line => !(line.qty > 0));
  if (!missing.length) return 'This review lists sold-out dishes only. There are no ingredients to order.';
  const examples = missing.slice(0, 3).map(line => line.name).join(', ');
  return missing.length + (missing.length === 1 ? ' ingredient needs' : ' ingredients need') +
    ' a refill quantity (' + examples + (missing.length > 3 ? ', …' : '') +
    '). Set the quantities in Inventory → Nightly restock → Refill targets, then choose Check stock now for a fresh review.';
}
