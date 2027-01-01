export const paths = {
  panel: "M3 4h18v16H3zM9 4v16",
  folder: "M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z",
  cloud: "M6 18a5 5 0 0 1-1-10 7 7 0 0 1 13 2 4 4 0 1 1 0 8Z",
  view: "M3 7h6m4 0h8M3 17h10m4 0h4M9 5h4v4H9zM13 15h4v4h-4z",
  menu: "M4 6h16M4 12h16M4 18h16",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  home: "M2 11L12 2l10 9M5 9v11q0 1 1 1h4v-7h4v7h4q1 0 1-1V9",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  star: "M12 2l3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5L7 14.5l-5-5 7-1Z",
  check: "M4 12l5 5L20 6",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  plus: "M12 4v16M4 12h16",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2",
  inbox: "M2 13l4-9h12l4 9v7H2zM2 13h6l2 3h4l2-3h6",
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2v2H8z",
  copy: "M8 8h12v13H8zM15 5V3H4v13h1",
  trash: "M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3",
  note: "M4 16L17 3l4 4L8 20l-5 1zM15 5l4 4",
  close: "M5 5l14 14M19 5L5 19",
  box: "M4 4h16v16H4z",
  save: "M12 2v13m-5-5 5 5 5-5M3 15v6h18v-6",
  bold: "M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z",
  indent: "M4 6h16M11 12h9M11 18h9M4 9l4 3-4 3",
  outdent: "M4 6h16M11 12h9M11 18h9M8 9l-4 3 4 3",
  up: "M12 19V5m0 0-5 5m5-5 5 5",
  moveDown: "M12 5v14m0 0-5-5m5 5 5-5",
  undo: "M9 7 4 12l5 5M4 12h11a4.5 4.5 0 0 1 0 9h-2",
  redo: "m15 7 5 5-5 5M20 12H9a4.5 4.5 0 0 0 0 9h2",
  kbdHide: "M3 6h18v9H3zM7 10h.1M11 10h.1M15 10h.1M9 19l3 3 3-3",
};

/** @param {keyof typeof paths} k */
export const icon = (k) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path ' +
  (k === "more" ? 'style="stroke-width:3.6"' : "") +
  ' d="' +
  paths[k] +
  '"/></svg>';

/**
 * Create an element with plain text content (XSS-safe by default).
 * @template {keyof HTMLElementTagNameMap} K
 * @param {ParentNode} parent
 * @param {K} tag
 * @param {string} [cls]
 * @param {string} [text]
 * @param {(ev: MouseEvent) => void} [click]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(parent, tag, cls = "", text = "", click) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  if (click)
    e.onclick = (ev) => {
      ev.stopPropagation();
      click(ev);
    };
  parent.append(e);
  return e;
}

/**
 * Create an element with trusted internal HTML (icons, static guide markup).
 * @template {keyof HTMLElementTagNameMap} K
 * @param {ParentNode} parent
 * @param {K} tag
 * @param {string} [cls]
 * @param {string} [html]
 * @param {(ev: MouseEvent) => void} [click]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function elHtml(parent, tag, cls = "", html = "", click) {
  const e = el(parent, tag, cls, "", click);
  e.innerHTML = html;
  return e;
}

/**
 * @param {ParentNode} p
 * @param {keyof typeof paths} k
 * @param {string} label
 * @param {(ev: MouseEvent) => void} click
 * @param {string} [c]
 */
export function btn(p, k, label, click, c = "") {
  const b = elHtml(p, "button", c, icon(k), click);
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}

/** @param {string} title */
export function dialog(title) {
  const d = el(document.body, "dialog");
  el(d, "button", "close", "关闭", () => d.close());
  el(d, "h3", "", title);
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}

/**
 * @param {HTMLElement} pop
 * @param {Element} anchor
 * @param {[keyof typeof paths, string, () => void][]} options
 * @param {number[]} breaks
 * @param {[keyof typeof paths, string, () => void, boolean?][]} [quick]
 */
export function popup(pop, anchor, options, breaks = [], quick = []) {
  const r = anchor.getBoundingClientRect();
  pop.replaceChildren();
  pop.hidden = false;
  pop.scrollTop = 0;
  if (quick.length) {
    const bar = el(pop, "div", "pop-quick");
    for (const [k, label, fn, disabled] of quick) {
      const b = btn(bar, k, label, () => {
        pop.hidden = true;
        fn();
      });
      b.disabled = Boolean(disabled);
      el(b, "span", "", label);
    }
  }
  for (const [index, [k, label, fn]] of options.entries()) {
    const b = btn(
      pop,
      k,
      label,
      () => {
        pop.hidden = true;
        fn();
      },
      k === "trash" ? "danger" : "",
    );
    if (breaks.includes(index)) b.classList.add("separate");
    b.append(label);
  }
  pop.style.left =
    Math.max(5, Math.min(innerWidth - pop.offsetWidth - 6, r.left)) + "px";
  pop.style.top =
    Math.max(4, Math.min(innerHeight - pop.offsetHeight - 6, r.bottom + 4)) +
    "px";
}

/**
 * @param {string} text
 * @param {string} name
 */
export function download(text, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}

/** @param {HTMLTextAreaElement} e */
export function resize(e) {
  e.style.height = "0px";
  e.style.height = e.scrollHeight + "px";
}
