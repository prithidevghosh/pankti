export function incompleteReviewText(report) {
  if (report.lines.some(line => !(line.qty > 0)))
    return 'This is an older stock review. Choose Check stock now in Inventory for a fresh order with estimated quantities.';
  if (report.unestimated?.length)
    return 'No purchase quantities could be estimated from recorded sales, recipes, usage or deliveries. The PDF lists the out-of-stock ingredients for review.';
  return 'This review lists sold-out dishes only. There are no ingredients to order.';
}
