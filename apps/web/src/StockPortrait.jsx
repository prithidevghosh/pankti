import React, { useEffect, useState } from 'react';
import { Leaf, Wheat, Droplets, Milk, Bean, Package, Fish, Sprout } from 'lucide-react';
import { request } from './api.js';
const icons = {
  produce: Leaf,
  grain: Wheat,
  oil: Droplets,
  liquid: Droplets,
  spice: Sprout,
  dairy: Milk,
  protein: Fish,
  packaged: Package,
};
const loaded = new Map();
export function StockPortrait({ item }) {
  const [url, setUrl] = useState(() => loaded.get(item._id));
  useEffect(() => {
    if (loaded.has(item._id)) {
      setUrl(loaded.get(item._id));
      return;
    }
    let stopped = false,
      timer;
    const abort = new AbortController();
    async function get() {
      try {
        const result = await request('/inventory/print/' + encodeURIComponent(item._id), {
          body: {},
          signal: abort.signal,
        });
        if (stopped) return;
        if (result.image) {
          loaded.set(item._id, result.image);
          setUrl(result.image);
        } else if (result.retryAt)
          timer = setTimeout(
            get,
            Math.max(15000, Math.min(new Date(result.retryAt) - Date.now(), 3600000)),
          );
      } catch {
        if (!stopped) timer = setTimeout(get, 60000);
      }
    }
    void get();
    return () => {
      stopped = true;
      abort.abort();
      clearTimeout(timer);
    };
  }, [item._id]);
  const Icon = icons[item.category] ?? Bean;
  return (
    <span className="stock-portrait" aria-hidden="true">
      {url ? <img src={url} alt="" width="128" height="128" /> : <Icon strokeWidth={1.35} />}
    </span>
  );
}
