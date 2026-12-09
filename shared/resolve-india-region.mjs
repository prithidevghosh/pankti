// India administrative polygons use Google encoded polyline precision 5.
// The first ring is the exterior. Later rings cut out enclaves and other holes.
function ringContains(encoded, latitude, longitude) {
  let offset = 0;
  function delta() {
    let bits = 0;
    let shift = 0;
    let digit;
    do {
      digit = encoded.charCodeAt(offset++) - 63;
      bits |= (digit & 31) << shift;
      shift += 5;
    } while (digit >= 32);
    return bits & 1 ? ~(bits >> 1) : bits >> 1;
  }
  let y = delta();
  let x = delta();
  let inside = false;
  while (offset < encoded.length) {
    const nextY = y + delta();
    const nextX = x + delta();
    if ((y > latitude) !== (nextY > latitude)) {
      const crossing = x + (latitude - y) * (nextX - x) / (nextY - y);
      if (longitude < crossing) inside = !inside;
    }
    y = nextY;
    x = nextX;
  }
  return inside;
}

export async function resolveIndiaRegion(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < 6 || latitude > 38 || longitude < 68 || longitude > 98) return null;
  const { default: boundaries } = await import('./india-admin1.json', { with: { type: 'json' } });
  for (const { region, bounds, rings } of boundaries.polygons) {
    const [west, south, east, north] = bounds;
    if (longitude < west || longitude > east || latitude < south || latitude > north) continue;
    const contains = ring => ringContains(ring, latitude * 100000, longitude * 100000);
    if (contains(rings[0]) && !rings.slice(1).some(contains)) return region;
  }
  return null;
}
