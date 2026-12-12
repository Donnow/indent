// Fenwick tree for variable row heights. Both hit testing and resizing
// require logarithmic work, independent of the number of mounted rows.
export class Heights {
  constructor(values) {
    this.tree = new Float64Array(values.length + 1);
    for (let i = 1; i < this.tree.length; i++) {
      this.tree[i] += values[i - 1];
      const j = i + (i & -i);
      if (j < this.tree.length) this.tree[j] += this.tree[i];
    }
  }
  add(i, delta) {
    for (i++; i < this.tree.length; i += i & -i) this.tree[i] += delta;
  }
  top(i) {
    let n = 0;
    for (; i; i -= i & -i) n += this.tree[i];
    return n;
  }
  at(offset) {
    let i = 0;
    for (
      let step = 2 ** Math.floor(Math.log2(this.tree.length));
      step;
      step >>= 1
    ) {
      const j = i + step;
      if (j < this.tree.length && this.tree[j] <= offset) {
        offset -= this.tree[j];
        i = j;
      }
    }
    return i;
  }
}
export class WindowList {
  mounted = new Map();
  cache = new Map();
  /** @param {Window | HTMLElement} [scroll] */
  constructor(scroll = window) {
    /** @type {Window | HTMLElement} */
    this.scroll = scroll;
    this.observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const row = entry.target;
        if (!(row instanceof HTMLElement)) continue;
        const i = +row.dataset.index;
        if (this.mounted.get(i) !== row) continue;
        const h = row.offsetHeight;
        if (h && this.sizes[i] !== h) {
          this.heights.add(i, h - this.sizes[i]);
          this.sizes[i] = h;
          this.cache.set(this.items[i].id, h);
          changed = true;
        }
      }
      if (changed) this.draw();
    });
    const schedule = () => {
      if (!this.frame)
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          this.draw();
        });
    };
    scroll.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
  }
  reset(container, items, make) {
    this.observer.disconnect();
    this.mounted.clear();
    this.container = container;
    this.items = items;
    this.make = make;
    this.sizes = items.map((x) => this.cache.get(x.id) || x.height || 29);
    this.heights = new Heights(this.sizes);
    this.draw();
  }
  draw() {
    if (!this.container?.isConnected) return;
    const scroller = this.scroll instanceof HTMLElement ? this.scroll : null;
    this.container.style.height = this.heights.top(this.items.length) + "px";
    const offset =
      (scroller ? scroller.getBoundingClientRect().top : 0) -
      this.container.getBoundingClientRect().top;
    const start = this.heights.at(offset - 450),
      end = Math.min(
        this.items.length,
        this.heights.at(
          offset + (scroller ? scroller.clientHeight : innerHeight) + 450,
        ) + 1,
      );
    for (const [i, row] of this.mounted) {
      if ((i < start || i >= end) && !row.contains(document.activeElement)) {
        this.observer.unobserve(row);
        row.remove();
        this.mounted.delete(i);
      } else row.style.top = this.heights.top(i) + "px";
    }
    for (let i = start; i < end; i++) this.mount(i);
  }
  mount(i) {
    if (!this.mounted.has(i)) {
      const row = this.make(this.container, this.items[i], i);
      row.dataset.index = i;
      row.style.top = this.heights.top(i) + "px";
      this.mounted.set(i, row);
      this.observer.observe(row);
    }
    return this.mounted.get(i);
  }
}
