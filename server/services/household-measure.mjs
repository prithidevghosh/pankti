import { volumeMl } from './metric-recipe.mjs';

// USDA FoodData Central, SR Legacy, April 2018, food_portion.csv.
// Each tuple retains the food ID, household volume in ml and measured grams.
const portions = [
  ['ground turmeric|turmeric powder|haldi powder', 172231, 5.0, 3.0],
  ['whole cumin|cumin seeds|jeera seeds', 170923, 5.0, 2.1],
  ['coriander seeds|whole coriander seeds', 170922, 5.0, 1.8],
  ['caraway seeds', 170918, 5.0, 2.1],
  ['fenugreek seeds|methi seeds', 171324, 5.0, 3.7],
  ['fennel seeds', 171323, 5.0, 2.0],
  ['ground black pepper|black pepper powder', 170931, 5.0, 2.3],
  ['black peppercorns|whole black pepper', 170931, 5.0, 2.9],
  ['poppy seeds', 171330, 5.0, 2.8],
  ['ground nutmeg|nutmeg powder', 171326, 5.0, 2.2],
  ['ground cloves|clove powder', 171321, 5.0, 2.1],
  ['paprika|paprika powder', 171329, 5.0, 2.3],
  ['garlic powder', 171325, 5.0, 3.1],
  ['ground cinnamon|cinnamon powder', 171320, 5.0, 2.6],
  ['ground ginger|dried ginger powder|dry ginger powder', 170926, 5.0, 1.8],
  ['cardamom powder|ground cardamom', 170919, 5.0, 2.0],
  ['saffron strands|saffron', 170934, 5.0, 0.7],
  ['table salt|salt', 173468, 5.0, 6.0],
  ['granulated sugar|white sugar|sugar', 169655, 5.0, 4.2],
  ['gram flour|besan|chickpea flour', 174288, 240.0, 92.0],
  ['baking soda', 175040, 5.0, 4.6],
  ['diced potato|diced potatoes', 170026, 120.0, 75.0],
  ['chopped onion|chopped onions', 170000, 240.0, 160.0],
  ['sliced onion|sliced onions', 170000, 240.0, 115.0],
  ['chopped carrot|chopped carrots', 170393, 240.0, 128.0],
  ['grated carrot|grated carrots', 170393, 240.0, 110.0],
  [
    'fresh coriander|fresh cilantro|cilantro leaves|fresh coriander leaves|coriander leaves',
    169997,
    60.0,
    4.0,
  ],
];
const weights = new Map(
  portions.flatMap(([names, id, ml, grams]) =>
    names.split('|').map((name) => [name, { id, ml, grams }]),
  ),
);

export function householdMeasure(line, stockUnit) {
  const ml = volumeMl(line);
  if (ml == null || line.kitchen) return null;
  const name = line.name.trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
  const ingredient = name.split(/ (?:for|to) /)[0];
  const liquid =
    /^(?:(?:fresh|potable|hot|cold|warm|plain|neutral|cooking|vegetable|sunflower|olive|canola|groundnut|mustard|sesame|coconut|whole|skimmed|heavy|light|low fat|lemon|lime|kewra|rose|soy|ginger|garlic|tomato|red chili|green chili) )*(?:oil|water|milk|cream|juice|vinegar|paste)$/.test(
      ingredient,
    );
  if ((liquid || ingredient === 'melted butter') && stockUnit !== 'kg')
    return {
      quantity: ml,
      unit: 'ml',
      form: ingredient.endsWith('paste') ? 'paste' : 'liquid',
      kind: 'published',
      source: null,
      basis: 'Published batch volume.',
    };
  const prep = /\b(grated|sliced|diced|chopped)\b/i
    .exec(line.sourceMeasure || '')?.[1]
    .toLowerCase();
  const weight = weights.get(name) || (prep && weights.get(prep + ' ' + name));
  if (!weight) return null;
  return {
    quantity: Number(((ml * weight.grams) / weight.ml).toPrecision(6)),
    unit: 'g',
    form: 'solid',
    kind: 'reference',
    source: {
      title: 'USDA FoodData Central',
      url: 'https://fdc.nal.usda.gov/food-details/' + weight.id + '/portions',
    },
    basis: weight.grams + ' g per ' + weight.ml + ' ml in the published household measure.',
  };
}

// Only transfer a cited weight between the same ingredient and preparation.
function preparationKey(line) {
  const name = line.name.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
  const primary = (line.sourceMeasure || '').split(/\bor\b/i)[0].toLowerCase();
  const forms =
    (name + ' ' + primary).match(
      /\b(?:chopped|finely|coarsely|diced|sliced|grated|minced|ground|whole|crushed|powdered|packed|sifted|heaped|dried|fresh|roasted|cooked|boiled|raw|soaked|peeled|melted|drained|frozen)\b/g,
    ) || [];
  return JSON.stringify([name, [...new Set(forms)].sort()]);
}

export function priorHouseholdWeights(recipes) {
  const byPreparation = new Map();
  for (const recipe of recipes) {
    for (const line of recipe.ingredients || []) {
      const e = line.estimate,
        volume = volumeMl(line);
      if (
        !volume ||
        line.kitchen ||
        e?.unit !== 'g' ||
        e.form !== 'solid' ||
        e.kind !== 'reference' ||
        !e.source?.url ||
        e.reused ||
        !(e.quantity > 0)
      )
        continue;
      const key = preparationKey(line);
      const matches = byPreparation.get(key) || [];
      matches.push({ density: e.quantity / volume, source: e.source });
      byPreparation.set(key, matches);
    }
  }
  return (target) => {
    if (!(target.volumeMl > 0)) return null;
    const matches = byPreparation.get(preparationKey(target));
    if (!matches?.length) return null;
    matches.sort((a, b) => a.density - b.density);
    if (matches.at(-1).density > 2 * matches[0].density) return null;
    const { density, source } = matches[Math.floor(matches.length / 2)];
    return {
      index: target.index,
      quantity: Number((density * target.volumeMl).toPrecision(6)),
      unit: 'g',
      form: 'solid',
      kind: 'reference',
      reused: true,
      source,
      basis: 'Scaled from a referenced weight for the same ingredient and preparation.',
      stockItem: target.stockUnit === 'g' ? target.stockItem : null,
    };
  };
}
