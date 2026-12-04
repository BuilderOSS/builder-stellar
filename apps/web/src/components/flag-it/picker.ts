// "Point at it": picking an element on the live page. Agentation is the engine only (it names the
// element, its path, nearby text and classes); none of its toolbar is used. Nothing here renders
// React: an outline follows the pointer, and a tap on the page is caught before the page sees it,
// so links and buttons do not fire while the tester is pointing.

import { getElementClasses, getNearbyText, identifyElement } from 'agentation';
import { css } from 'styled-system/css';

import type { FlagMark } from './marks';

export const TOOL_ATTRIBUTE = 'data-flag-tool';
const TOOL = `[${TOOL_ATTRIBUTE}]`;
const POINTING = 'data-flag-pointing';

const outlineClass = css({
  position: 'fixed',
  top: '0',
  left: '0',
  zIndex: 'flag',
  pointerEvents: 'none',
  borderRadius: '6px',
  boxShadow: 'inset 0 0 0 2px token(colors.signal), 0 0 0 9999px token(colors.signal.wash)',
  opacity: '0',
  transitionProperty: 'transform, width, height, opacity',
  transitionDuration: 'fast',
  transitionTimingFunction: 'out',
  '@media (prefers-reduced-motion: reduce)': { transitionProperty: 'opacity' }
});

/** On <body> while pointing: a crosshair over the whole page, except over the tools themselves. */
const pointingCursor = css({
  cursor: 'crosshair',
  '& *:not([data-flag-tool], [data-flag-tool] *)': { cursor: 'crosshair' }
});

/** Next.js and library plumbing that says nothing about where the code is. */
const PLUMBING =
  /^(SegmentViewNode|InnerLayoutRouter|OuterLayoutRouter|RenderFromTemplateContext|ScrollAndFocusHandler|InnerScrollAndFocusHandler|AppRouter|Router|HotReload|ServerRoot|Root|Head|Slot|SlotClone|Primitive.*|.*(Provider|Boundary|Fallback|Context|Portal))$/;

/** The React components around an element, outermost first: a pointer for whoever fixes it. */
function reactComponents(el: Element): string | undefined {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  let fiber = key ? (el as unknown as Record<string, unknown>)[key] : null;
  const names: string[] = [];
  while (fiber && names.length < 6) {
    const f = fiber as { type?: unknown; return?: unknown };
    const type = f.type as { displayName?: string; name?: string } | string | undefined;
    const name = typeof type === 'function' || typeof type === 'object' ? (type?.displayName ?? type?.name) : undefined;
    // Minified production names (one or two letters) say nothing: leave them out.
    if (name && name.length > 2 && /^[A-Z]/.test(name) && !PLUMBING.test(name) && !names.includes(name)) {
      names.push(name);
    }
    fiber = f.return;
  }
  return names.length
    ? names
        .reverse()
        .map((n) => `<${n}>`)
        .join(' ')
    : undefined;
}

function isFixed(el: Element): boolean {
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const position = getComputedStyle(n).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

export type Picked = Omit<FlagMark, 'id' | 'n' | 'comment'>;

/** Panda's hashed atomic classes ("giehHC cKVNfI"): what Agentation names an element by when it has no better name. */
const HASHED_CLASSES = /^[A-Za-z]{5,7}( [A-Za-z]{5,7})*$/;

/** A name a person can find: Agentation's, or else the tag and the start of its text. */
function nameOf(el: HTMLElement, name: string): string {
  if (!HASHED_CLASSES.test(name.trim()) || !el.classList.contains(name.trim().split(' ')[0]!)) return name;
  const text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
  const tag = el.tagName.toLowerCase();
  return text ? `${tag} "${text.length > 40 ? `${text.slice(0, 39)}…` : text}"` : tag;
}

/** What is kept about a picked element. Coordinates are where the pin goes. */
function describe(el: HTMLElement, x: number, y: number): Picked {
  const { name: found, path } = identifyElement(el);
  const name = nameOf(el, found);
  const r = el.getBoundingClientRect();
  const fixed = isFixed(el);
  const selected = window.getSelection()?.toString().trim();
  return {
    element: name,
    elementPath: path,
    nearbyText: getNearbyText(el) || undefined,
    cssClasses: getElementClasses(el) || undefined,
    reactComponents: reactComponents(el),
    selectedText: selected || undefined,
    boundingBox: { x: r.x, y: r.y, width: r.width, height: r.height },
    fixed,
    x: fixed ? x : x + window.scrollX,
    y: fixed ? y : y + window.scrollY
  };
}

/**
 * Start picking. Returns the function that stops it. `onPick` gets each element the tester taps;
 * Escape calls `onCancel`. Taps on the tester's own tools pass through.
 */
export function startPicker({ onPick, onCancel }: { onPick: (picked: Picked) => void; onCancel: () => void }) {
  const outline = document.createElement('div');
  outline.className = outlineClass;
  outline.setAttribute(TOOL_ATTRIBUTE, '');
  outline.setAttribute('aria-hidden', 'true');
  document.body.appendChild(outline);
  document.documentElement.setAttribute(POINTING, '');
  // css() returns several atomic classes, separated by spaces.
  const cursorClasses = pointingCursor.split(' ').filter(Boolean);
  document.body.classList.add(...cursorClasses);

  const target = (e: Event): HTMLElement | null => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t.closest(TOOL)) return null;
    return t;
  };

  const show = (el: HTMLElement | null) => {
    if (!el) {
      outline.style.opacity = '0';
      return;
    }
    const r = el.getBoundingClientRect();
    outline.style.opacity = '1';
    outline.style.transform = `translate(${r.x - 2}px, ${r.y - 2}px)`;
    outline.style.width = `${r.width + 4}px`;
    outline.style.height = `${r.height + 4}px`;
  };

  const onMove = (e: PointerEvent) => show(target(e));
  // The page must not react to a tap meant for picking: no focus, no pointerdown handlers, no link.
  const block = (e: Event) => {
    if (!target(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  const onClick = (e: MouseEvent) => {
    const el = target(e);
    if (!el) return;
    block(e);
    show(el);
    onPick(describe(el, e.clientX, e.clientY));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };

  const opts = { capture: true } as const;
  const blocked = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart'] as const;
  document.addEventListener('pointermove', onMove, opts);
  for (const type of blocked) document.addEventListener(type, block, opts);
  document.addEventListener('click', onClick, opts);
  document.addEventListener('keydown', onKey, opts);

  return () => {
    document.removeEventListener('pointermove', onMove, opts);
    for (const type of blocked) document.removeEventListener(type, block, opts);
    document.removeEventListener('click', onClick, opts);
    document.removeEventListener('keydown', onKey, opts);
    document.documentElement.removeAttribute(POINTING);
    document.body.classList.remove(...cursorClasses);
    outline.remove();
  };
}
