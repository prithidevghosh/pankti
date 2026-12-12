import { useEffect } from 'react';

export function usePageWheel(rail, pageCount, locked = false) {
  // Native swipes and horizontal trackpad gestures go straight to the rail.
  // A vertical mouse wheel can turn a leaf too. At either end it scrolls the site.
  useEffect(() => {
    const node = rail.current;
    if (!node || locked || pageCount < 2) return;
    let distance = 0,
      last = 0,
      turned = false;
    function wheel(e) {
      if (e.target.closest('dialog, input, select, textarea')) return;
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) / 2) return;
      const now = performance.now();
      if (now - last > 180) {
        distance = 0;
        turned = false;
      }
      last = now;
      const direction = Math.sign(e.deltaY);
      const index = Math.round(node.scrollLeft / node.clientWidth);
      const target = node.children[index + direction];
      if (!turned && !target) return;
      e.preventDefault();
      if (turned) return;
      distance += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientHeight : 1);
      if (Math.abs(distance) < 45) return;
      turned = true;
      node.scrollTo({
        left: target.offsetLeft,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [rail, locked, pageCount]);
}
