// Keep the publisher's units. Scaling a serving is arithmetic and does not require a model.
const fractions = {
  '¼': 0.25,
  '½': 0.5,
  '¾': 0.75,
  '⅐': 1 / 7,
  '⅑': 1 / 9,
  '⅒': 0.1,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅕': 0.2,
  '⅖': 0.4,
  '⅗': 0.6,
  '⅘': 0.8,
  '⅙': 1 / 6,
  '⅚': 5 / 6,
  '⅛': 0.125,
  '⅜': 0.375,
  '⅝': 0.625,
  '⅞': 0.875,
};
const numberPart = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*\\.?\\d+)';
const head = new RegExp(
  '^(' + numberPart + ')(?:\\s*(?:[-–—]|to|or)\\s*(' + numberPart + '))?\\s*(.*)$',
  'i',
);
const unitPattern =
  /^(milligrams?|mg|kilograms?|kgs?|grams?|gms?|g|millilit(?:er|re)s?|ml|lit(?:er|re)s?|ltr?s?|tablespoons?|tbsps?|teaspoons?|tsps?|cups?|pinch(?:es)?|cloves?|pieces?|pcs?|ounces?|oz|pounds?|lbs?|sticks?|slices?|handfuls?|sprigs?|bunch(?:es)?|inch(?:es)?|cm|packs?|cans?|tins?|leaves|leaf)\b\.?/i;
function number(s) {
  return s.split(/\s+/).reduce((n, part) => {
    const [a, b = '1'] = part.split('/');
    return n + Number(a) / Number(b);
  }, 0);
}
function numericText(text) {
  return text
    .replace(/&frac(12|14|34);/gi, (_, s) => ({ 12: '½', 14: '¼', 34: '¾' })[s])
    .replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/gu, (c, at, s) => {
      const v = fractions[c];
      const match = s.slice(0, at).match(/\d$/);
      return match ? ' ' + String(v) : String(v);
    })
    .replace(/(\d+)\s+(0\.\d+)/g, (_, a, b) => String(Number(a) + Number(b)))
    .trim();
}
export function ingredientName(label) {
  const line = numericText(label);
  const measured = head.exec(line);
  const name = (
    measured
      ? measured[3]
          .trim()
          .replace(unitPattern, '')
          .replace(/^\s*of\s+/i, '')
          .trim()
      : line
  )
    .replace(/,.*$/, '')
    .replace(/\s+(?:to taste|for garnish|to finish)$/i, '')
    .trim();
  return name || label.trim();
}
export function publisherMeasure(raw, name = '') {
  const fallback = { quantity: null, unit: null, note: raw };
  const match = head.exec(numericText(raw));
  if (!match) return fallback;
  const quantity = number(match[1]),
    maximum = match[2] ? number(match[2]) : undefined;
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    (maximum !== undefined && (!Number.isFinite(maximum) || maximum < quantity))
  )
    return fallback;
  const rest = match[3].trim(),
    unit = rest.match(unitPattern)?.[1];
  // A number followed by the ingredient itself is a count (e.g. "2 tomatoes").
  // Preserve unfamiliar units and compound pack sizes verbatim.
  if (!unit) {
    const firstWord = rest
      .toLowerCase()
      .replace(/^(?:(?:large|medium|small|whole)\s+)+/, '')
      .match(/^[\p{L}]+/u)?.[0];
    const names = name.toLowerCase().match(/[\p{L}]+/gu) || [];
    if (
      !firstWord ||
      !names.some(
        (word) => firstWord === word || firstWord === word + 's' || firstWord === word + 'es',
      )
    )
      return fallback;
  }
  return {
    quantity,
    unit: unit ?? 'pcs',
    ...(maximum === undefined ? {} : { maxQuantity: maximum }),
    note: null,
  };
}
export function printedServings(yieldText) {
  const values = yieldText
    .split(' / ')
    .map((v) => /^\s*(\d+(?:\.\d+)?)\s*(?:servings?|portions?|people|persons?)?\s*$/i.exec(v)?.[1]);
  return values.every(Boolean) && new Set(values.map(Number)).size === 1 && Number(values[0]) > 0
    ? Number(values[0])
    : null;
}
