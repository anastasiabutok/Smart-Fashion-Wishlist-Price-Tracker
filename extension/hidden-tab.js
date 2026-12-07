// Only added to shop pages while the daily check runs (see background.js), before the page's own code.
// Wishlists such as Zalando's load the next 100 products when an invisible marker at the end of the list
// comes into view (IntersectionObserver). Chrome does not report that in background tabs, so a hidden
// wishlist stopped at 100. This checks positions itself twice a second, only while the tab is hidden;
// in a tab you are looking at it does nothing and the browser's own reporting is used.
(() => {
  const Native = window.IntersectionObserver;
  if (!Native || Native.priceTrackerHiddenTab) return;
  const px = (v) => {
    const s = String(v ?? '0px').trim().split(/\s+/)[0];
    const n = parseFloat(s) || 0;
    return s.endsWith('%') ? (n / 100) * innerHeight : n;
  };
  class HiddenTabObserver extends Native {
    constructor(callback, options = {}) {
      super(callback, options);
      const margin = px(options.rootMargin);
      const targets = new Set();
      const reported = new Map(); // target -> intersecting, as last reported by this helper
      const tick = () => {
        if (!document.hidden || !targets.size) return;
        const entries = [];
        for (const target of targets) {
          if (!target.isConnected) continue;
          const r = target.getBoundingClientRect();
          const inView = r.bottom >= -margin && r.top <= innerHeight + margin && r.right >= 0 && r.left <= innerWidth;
          if (inView === (reported.get(target) ?? false)) continue;
          reported.set(target, inView);
          entries.push({ target, isIntersecting: inView, intersectionRatio: inView ? 1 : 0, boundingClientRect: r, intersectionRect: inView ? r : new DOMRectReadOnly(), rootBounds: null, time: performance.now() });
        }
        if (entries.length) callback(entries, this);
      };
      const timer = setInterval(tick, 500);
      const observe = super.observe.bind(this);
      const unobserve = super.unobserve.bind(this);
      const disconnect = super.disconnect.bind(this);
      this.observe = (t) => { targets.add(t); observe(t); };
      this.unobserve = (t) => { targets.delete(t); reported.delete(t); unobserve(t); };
      this.disconnect = () => { targets.clear(); reported.clear(); clearInterval(timer); disconnect(); };
    }
  }
  HiddenTabObserver.priceTrackerHiddenTab = true;
  window.IntersectionObserver = HiddenTabObserver;
})();
