import { publisherMeasure } from './recipe-measures.mjs';
import { createHash } from 'node:crypto';

const measures = new Map();
for (const [unit, factor, aliases] of [
  ['g', 0.001, 'mg milligram milligrams'],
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

export const midpoint = (line) =>
  line.maxQuantity > line.quantity ? (line.quantity + line.maxQuantity) / 2 : line.quantity;
export const volumeMl = (line) =>
  line.quantity != null && stockBase(line.unit)?.[0] === 'L'
    ? midpoint(line) * (line.unit === 'L' ? 1000 : 1)
    : null;
// An explicit powder label also protects against a contradictory model classification.
export const powderedForm = (name) =>
  /\bpowders?$/i.test(name.trim()) || /^powdered\s/i.test(name.trim());

const pantryName = (name) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
export function matchingPantryItem(name, pantry, unit) {
  const label = pantryName(name);
  const eligible = pantry.filter((i) => (unit ? i.unit === unit : ['kg', 'L'].includes(i.unit)));
  const exact = eligible.filter((i) => pantryName(i.name) === label);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const matches = eligible.filter(
    (i) => pantryName(i.name) + 's' === label || label + 's' === pantryName(i.name),
  );
  return matches.length === 1 ? matches[0] : null;
}

// The publisher may already give a weight for the entire volume, e.g.
// “2 cups (250 grams) flour”. A container's individual weight is ambiguous.
const equivalent =
  /^[\d\s./¼½¾⅐-⅞]+(?:cups?|tablespoons?|teaspoons?|tbsps?|tsps?)\.?\s*\(\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*\)/i;
export const metricVersion = 2;
const heading =
  /^(?:for (?:the )?(?:paratha |parota |pizza )?(?:dough|filling|stuffing|gravy|batter|topping|garnish)|to serve|for serving)\s*:?$/i;
function metricLine(line) {
  if (line.kitchen) return line;

  const raw =
    line.sourceMeasure || line.note || [line.quantity, line.unit].filter(Boolean).join(' ');
  // Substitutions in parentheses must not invalidate the primary quantity.
  const primary = raw.split(/\s*\(\s*(?:\(+\s*)?or\b|\s+or an equal weight of\b/i)[0].trim();
  let measureText = primary
    .replace(/^(\d+)\s*[-–]\s*(\d+\/\d+)\b/, '$1 $2')
    .replace(/^(\d+) or (\d+) (?=[a-z])/i, '$1 to $2 ');
  const trailing = /^(cups?|tsp|tbsp) of (.+?):\s*([\d. /¼½¾⅐-⅞]+)$/i.exec(measureText);
  if (trailing) measureText = trailing[3] + ' ' + trailing[1] + ' ' + trailing[2];
  const recovered = publisherMeasure(measureText, line.name);
  const dual = measureText.match(equivalent);
  // A weight explicitly printed for the whole ingredient can replace a count.
  const wholeWeight =
    !/\b(?:each|per|or|plus|cans?|tins?|packs?|bags?|bottles?)\b|[+×]/i.test(primary) &&
    (primary.match(/,\s*(?:about\s+)?(\d+(?:\.\d+)?)\s*(g|grams?|kg|kilograms?)\b/i) ||
      primary.match(
        /^[\d\s./¼½¾⅐-⅞]+(?:[a-z -]+)?\s*\(\s*(\d+(?:\.\d+)?)\s*(g|grams?|kg|kilograms?)\s*\)/i,
      ));
  const weight = dual || wholeWeight;

  const printedUnit = weight && measures.get(weight[2].toLowerCase());
  const printed =
    printedUnit?.factor === 1 && !recovered.maxQuantity && !/\b(?:each|per)\b/i.test(primary);
  const measure = printed
    ? printedUnit
    : measures.get(
        String(recovered.unit || line.unit)
          .toLowerCase()
          .replace(/\.$/, ''),
      );
  const quantity = printed ? Number(weight[1]) : (recovered.quantity ?? line.quantity);
  if (
    !measure ||
    !(Number.isFinite(quantity) && quantity > 0) ||
    (!printed && /(?:\+|\bplus\b)\s*[\d¼½¾⅐-⅞]/i.test(primary))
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
    ...((recovered.maxQuantity ?? line.maxQuantity) != null && {
      maxQuantity: (recovered.maxQuantity ?? line.maxQuantity) * measure.factor,
    }),
    ...((printed || measure.factor !== 1) && { sourceMeasure: raw }),
    ...(measure.unit === 'ml' && measure.factor !== 1 && { convertedVolume: true }),
  };
}
export function metricRecipe(recipe) {
  if (!recipe) return recipe;
  if (recipe.metricVersion === metricVersion) {
    // Revisit only unresolved legacy source text; preserve already-scaled quantities.
    const ingredients = recipe.ingredients.map((i) =>
      i.quantity == null && i.sourceMeasure ? metricLine(i) : i,
    );
    return ingredients.some((i, k) => i.quantity != null && recipe.ingredients[k].quantity == null)
      ? { ...recipe, ingredients }
      : recipe;
  }
  return {
    ...recipe,
    metricVersion,
    ingredients: recipe.ingredients
      .filter((i) => i.kitchen || !heading.test((i.sourceMeasure || i.note || i.name).trim()))
      .map(metricLine),
  };
}
export function recipeRevision(recipe) {
  return createHash('sha256').update(JSON.stringify(recipe)).digest('hex');
}
