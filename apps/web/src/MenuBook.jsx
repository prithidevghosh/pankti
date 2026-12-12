import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const pageSize = 4;

export function MenuBook({ groups, renderChapter, locked, shopName, dishCount }) {
  const rail = useRef(null);
  const [position, setPosition] = useState(0);
  const pages = [];
  for (const [category, dishes] of groups) {
    for (let i = 0; i < dishes.length; i += pageSize) {
      pages.push({ category, dishes: dishes.slice(i, i + pageSize) });
    }
  }
  const current = Math.min(position, pages.length - 1);
  function turn(index) {
    const target = rail.current?.children[index];
    if (!target || locked) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.current.scrollTo({ left: target.offsetLeft, behavior: smooth ? 'smooth' : 'instant' });
  }
  // Native swipes and horizontal trackpad gestures go straight to the rail.
  // A vertical mouse wheel can turn a leaf too. At either end it scrolls the site.
  useEffect(() => {
    const node = rail.current;
    if (!node || locked || pages.length < 2) return;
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
  }, [locked, pages.length]);
  return (
    <section className="menu-book" aria-label="Your menu">
      <header className="book-cover">
        <img src="/folded-menu.webp" alt="" width="420" height="280" />
        <div>
          <p>{shopName}</p>
          <h2>Your menu</h2>
          <span>
            {dishCount} {dishCount === 1 ? 'dish' : 'dishes'}
          </span>
        </div>
      </header>
      <div className="book-paper">
        <div
          ref={rail}
          className="book-rail"
          data-locked={locked}
          tabIndex={0}
          aria-label="Menu leaves"
          onKeyDown={(e) => {
            if (
              e.target !== e.currentTarget ||
              !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)
            )
              return;
            e.preventDefault();
            turn(
              { Home: 0, End: pages.length - 1, ArrowLeft: current - 1, ArrowRight: current + 1 }[
                e.key
              ],
            );
          }}
          onScroll={(e) => {
            const node = e.currentTarget;
            if (!node.clientWidth) return;
            const offset = node.scrollLeft / node.clientWidth;
            const index = Math.round(offset);
            setPosition(index);
            for (let i = Math.max(0, index - 1); i <= Math.min(index + 1, pages.length - 1); i++) {
              node.children[i].style.setProperty(
                '--turn',
                String(Math.max(-1, Math.min(1, offset - i))),
              );
            }
          }}
        >
          {pages.map((page, i) => (
            <div
              className="book-leaf"
              key={page.category + ':' + page.dishes[0].id}
              data-current={current === i}
              inert={current !== i ? true : undefined}
            >
              {renderChapter(page.category, page.dishes)}
            </div>
          ))}
        </div>
        {pages.length > 1 && (
          <div className="book-controls">
            {groups.size > 1 && (
              <label>
                Jump to section
                <select
                  aria-label="Jump to menu section"
                  disabled={locked}
                  value={pages[current].category}
                  onChange={(e) => turn(pages.findIndex((p) => p.category === e.target.value))}
                >
                  {[...groups.keys()].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            )}
            <nav aria-label="Menu pages">
              <button
                type="button"
                aria-label="Previous menu page"
                disabled={locked || current === 0}
                onClick={() => turn(current - 1)}
              >
                <ChevronLeft size={19} />
              </button>
              <span aria-live="polite" aria-atomic="true">
                {current + 1} / {pages.length}
              </span>
              <button
                type="button"
                aria-label="Next menu page"
                disabled={locked || current === pages.length - 1}
                onClick={() => turn(current + 1)}
              >
                <ChevronRight size={19} />
              </button>
            </nav>
          </div>
        )}
      </div>
    </section>
  );
}
