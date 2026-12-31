import { afterEach, beforeEach, vi } from 'vitest';

// The project has no DOM library, and server rendering does not run effects. This is just enough DOM for the real
// react-dom: mounting, updating and unmounting are its own.
export class El extends EventTarget {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  childNodes: El[] = [];
  parentNode: El | null = null;
  attrs: Record<string, string> = {};
  data = '';
  vars: Record<string, string> = {};
  style = { setProperty: (name: string, value: string) => { this.vars[name] = value; }, removeProperty: (name: string) => { delete this.vars[name]; } };
  constructor(public nodeName: string, public ownerDocument: unknown) { super(); }
  get clientWidth() { return (this.ownerDocument as Doc).width; }
  getBoundingClientRect() { return { top: (this.ownerDocument as Doc).top }; }
  get tagName() { return this.nodeName; }
  get parentElement() { return this.parentNode; }
  get dataset() { return { ink: this.attrs['data-ink'], inkOrder: this.attrs['data-ink-order'], inkWhole: this.attrs['data-ink-whole'], inkOn: this.attrs['data-ink-on'], inkLive: this.attrs['data-ink-live'] }; }
  get textContent(): string { return this.data + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(text: string) { this.childNodes = []; this.data = text; }
  get firstChild(): El | null { return this.childNodes[0] ?? null; }
  get lastChild(): El | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): El | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); }
  getAttribute(name: string) { return this.attrs[name] ?? null; }
  hasAttribute(name: string) { return name in this.attrs; }
  get nodeValue() { return this.data; }
  set nodeValue(text: string) { this.data = text; }
  setAttribute(name: string, value: unknown) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  appendChild(child: El) { return this.insertBefore(child, null); }
  insertBefore(child: El, next: El | null) {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: El) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  /** Selectors are only `[attribute]` and `.class`. */
  matches(selector: string) {
    const [, attr, name] = selector.match(/^(?:\[([\w-]+)\]|\.([\w-]+))$/)!;
    return attr ? attr in this.attrs : (this.attrs.class ?? '').split(' ').includes(name!);
  }
  contains(el: El | null): boolean { return !!el && (el === this || this.contains(el.parentNode)); }
  closest(selector: string): El | null { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }
  querySelectorAll(selector: string): El[] {
    return this.childNodes.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  get options() { return this.childNodes; }   // <select>: react-dom looks for the selected one among them
  focus() { (this.ownerDocument as Doc).activeElement = this; }
  blur() { (this.ownerDocument as Doc).activeElement = null; }
  // For <dialog>: the browser itself turns Escape into close().
  open = false;
  showModal() { this.open = true; }
  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  }
  getContext() { return null; }   // canvas: line width is estimated from the number of letters
  /** The first in document order; it does not walk the tree past it. */
  querySelector(selector: string): El | null {
    for (const c of this.childNodes) {
      const found = c.matches(selector) ? c : c.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}
class Doc extends EventTarget {
  nodeType = 9;
  width = 0;   // width of any block, 0 means not measured
  top = 0;   // where the top of any block is on the screen
  defaultView: unknown;
  activeElement: El | null = null;
  head = this.createElement('head');
  body = this.createElement('body');
  createElement(name: string) { return new El(name.toUpperCase(), this); }
  // Node treats a removeEventListener call with `true` as a regular listener, not capture; browsers do it right.
  removeEventListener(type: string, listener: EventListener, options?: boolean | EventListenerOptions) {
    super.removeEventListener(type, listener, typeof options === 'boolean' ? { capture: options } : options);
  }
  createElementNS(_: string, name: string) { return new El(name, this); }
  createTextNode(text: string) { return Object.assign(new El('#text', this), { nodeType: 3, data: text }); }
}

/** A click. EventTarget has no bubbling: the React root listens for the event, so the target is set by hand. */
export function click(root: El, target: El) {
  const event = new Event('click');
  Object.defineProperty(event, 'target', { value: target });
  root.dispatchEvent(event);
}

/** A window and fake timers for every test of the file. `reduced` is prefers-reduced-motion. */
export function browser() {
  const page = { doc: new Doc(), reduced: false };
  beforeEach(() => {
    vi.useFakeTimers();
    page.reduced = false;
    const doc = page.doc = new Doc();
    const window = {
      document: doc, innerHeight: 800, location: { origin: 'https://thinice.example' }, HTMLIFrameElement: class {}, matchMedia: () => ({ matches: page.reduced }),
      addEventListener() {}, removeEventListener() {},   // "storage" from another tab does not arrive here
    };
    doc.defaultView = window;
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  });
  afterEach(async () => {
    vi.useRealTimers();
    // The React scheduler took the real setImmediate on import: let it finish while window is still there.
    await new Promise(setImmediate);
    vi.unstubAllGlobals();
  });
  return page;
}
