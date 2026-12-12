import { createHash } from 'node:crypto';

const measures = new Map();
for (const [unit, factor, aliases] of [
  ['g', 1, 'g gm gms gram grams'],
  ['kg', 1, 'kg kgs kilogram kilograms'],
  ['ml', 1, 'ml milliliter milliliters millilitre millilitres'],
  ['L', 1, 'l lt ltr ltrs liter liters litre litres'],
  ['ml', 240, 'cup cups'],
  ['ml', 15, 'tbsp tbsps tablespoon tablespoons'],
  ['ml', 5, 'tsp tsps teaspoon teaspoons'],
  ['g', 28.349523125, 'oz ounce ounces'],
  ['g', 453.59237, 'lb lbs pound pounds'],
]) {
  for (const alias of aliases.split(' ')) measures.set(alias, { unit, factor });
}
export const metricUnits = ['g', 'kg', 'ml', 'L'];
const stockUnits = new Map([
  ['g', ['kg', 0.001]],
  ['kg', ['kg', 1]],
  ['ml', ['L', 0.001]],
  ['L', ['L', 1]],
]);
export const stockBase = (unit) => stockUnits.get(unit);

// The publisher may already give a weight for the entire volume, e.g.
// “2 cups (250 grams) flour”. A container's individual weight is ambiguous.
const equivalent =
  /^[\d\s./¼½¾⅐-⅞]+(?:cups?|tablespoons?|teaspoons?|tbsps?|tsps?)\.?\s*\(\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*\)/i;
function metricLine(line) {
  const raw =
    line.sourceMeasure || line.note || [line.quantity, line.unit].filter(Boolean).join(' ');
  const dual = raw.match(equivalent);
  const printedUnit = dual && measures.get(dual[2].toLowerCase());
  const printed = printedUnit?.factor === 1 && !line.maxQuantity && !/\b(?:each|per)\b/i.test(raw);
  const measure = printed
    ? printedUnit
    : measures.get(String(line.unit).toLowerCase().replace(/\.$/, ''));
  const quantity = printed ? Number(dual[1]) : line.quantity;
  if (
    !measure ||
    !(Number.isFinite(quantity) && quantity > 0) ||
    /(?:\+|\bplus\b)\s*[\d¼½¾⅐-⅞]/i.test(raw)
  ) {
    return {
      ...line,
      sourceMeasure: raw,
      quantity: null,
      unit: null,
      maxQuantity: null,
      note: 'Needs a kitchen measure',
    };
  }
  return {
    ...line,
    quantity: quantity * measure.factor,
    unit: measure.unit,
    note: null,
    ...(line.maxQuantity != null && { maxQuantity: line.maxQuantity * measure.factor }),
    ...((printed || measure.factor !== 1) && { sourceMeasure: raw }),
    ...(measure.unit === 'ml' && measure.factor !== 1 && { convertedVolume: true }),
  };
}
export function metricRecipe(recipe) {
  if (!recipe || recipe.metricVersion === 1) return recipe;
  return { ...recipe, metricVersion: 1, ingredients: recipe.ingredients.map(metricLine) };
}
export function recipeRevision(recipe) {
  return createHash('sha256').update(JSON.stringify(recipe)).digest('hex');
}
