import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

// Resolve at socket connection time. Every redirect gets the same public-address check.
function publicLookup(host, options, callback) {
  lookup(host, { all: true })
    .then((rows) => {
      if (!rows.length || rows.some((row) => ipaddr.process(row.address).range() !== 'unicast'))
        throw Error('Non-public recipe host');
      const addresses = rows.filter((row) => !options.family || row.family === options.family);
      if (!addresses.length) throw Error('No usable recipe address');
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    })
    .catch(callback);
}
async function loadPage(url, signal, redirects = 0) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    isIP(host) ||
    !host.includes('.')
  )
    throw Error('Unsupported recipe URL');
  const res = await new Promise((resolve, reject) =>
    https
      .get(
        url,
        {
          signal,
          agent: false,
          lookup: publicLookup,
          headers: { 'User-Agent': 'Pankti recipe reader/1.0', Accept: 'text/html' },
        },
        resolve,
      )
      .on('error', reject),
  );
  if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 3) {
    res.destroy();
    return loadPage(new URL(res.headers.location, url), signal, redirects + 1);
  }
  if (res.statusCode !== 200 || !res.headers['content-type']?.includes('text/html')) {
    res.destroy();
    throw Error('Recipe page unavailable');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of res) {
    length += chunk.length;
    if (length > 3 * 1024 * 1024) {
      res.destroy();
      throw Error('Recipe page too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function readRecipeCards(html) {
  const cards = [];
  function collect(node) {
    if (Array.isArray(node)) {
      node.forEach(collect);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (node['@graph']) collect(node['@graph']);
    const type = [node['@type']].flat();
    if (!type.some((t) => typeof t === 'string' && /(?:^|\/)Recipe$/i.test(t))) return;
    const lines = node.recipeIngredient,
      yieldValue = node.recipeYield;
    if (
      !Array.isArray(lines) ||
      !lines.length ||
      lines.length > 80 ||
      !lines.every((l) => typeof l === 'string' && l.trim() && l.length <= 1000)
    )
      return;
    const yields = [yieldValue]
      .flat()
      .filter((x) => typeof x === 'string' || typeof x === 'number')
      .map(String)
      .join(' / ')
      .slice(0, 250);
    if (yields) cards.push({ name: String(node.name || '').slice(0, 220), yield: yields, lines });
  }
  for (const match of html.matchAll(
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    try {
      collect(JSON.parse(match[1]));
    } catch {
      /* Other page widgets can have invalid JSON-LD. */
    }
  }
  return cards;
}

export async function fetchRecipeCards(url) {
  const html = await loadPage(new URL(url), AbortSignal.timeout(8000));
  return readRecipeCards(html);
}
