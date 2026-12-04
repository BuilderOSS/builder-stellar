// Screenshots for a report: the current screen (modern-screenshot, loaded only when asked) or an
// image the tester picks. Both are scaled to at most 1600 px and compressed under the server's cap.

import { FEEDBACK_SCREENSHOT_MAX_BYTES } from '@/lib/feedback/contract';

import { TOOL_ATTRIBUTE } from './picker';

const MAX_DIM = 1600;
const MAX_PICK_BYTES = 15 * 1024 * 1024;

/** Decoded size of a base64 data URL. */
const bytesOf = (dataUrl: string) => Math.ceil(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

function scaled(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const ratio = Math.min(1, MAX_DIM / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot make a screenshot.');
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** WebP where the browser writes it, else JPEG, at the best quality under the cap. */
function compress(canvas: HTMLCanvasElement): string {
  for (const type of ['image/webp', 'image/jpeg']) {
    for (let q = 0.82; q >= 0.4; q -= 0.12) {
      const url = canvas.toDataURL(type, q);
      if (!url.startsWith(`data:${type}`)) break;
      if (bytesOf(url) <= FEEDBACK_SCREENSHOT_MAX_BYTES) return url;
    }
  }
  throw new Error('That screenshot is too large, even compressed.');
}

const PIN = 'data-flag-shot-pin';
const MEDIA_TIMEOUT_MS = 2500;
/** The whole capture: past this it gives up, and this browser is remembered as one that cannot. */
export const CAPTURE_LIMIT_MS = 15000;
const NO_CAPTURE_KEY = 'tribes.flag-no-capture';
const CAPTURE_FAILED = 'Screenshots do not work in this browser. Attach an image instead.';

/** Whether screenshots failed on this device before; then only attaching an image is offered. */
export function captureKnownBroken(): boolean {
  try {
    return localStorage.getItem(NO_CAPTURE_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberCaptureBroken() {
  try {
    localStorage.setItem(NO_CAPTURE_KEY, '1');
  } catch {
    // Blocked storage: it is tried again next time.
  }
}

/**
 * The capture draws the page moved up by its scroll position: restoreScrollPosition moves <body>.
 * A moved <body> carries its fixed children (the tab bar would land at the foot of the whole page)
 * and nothing sticks in a page that is not scrolled (the top bar would scroll away). So, before
 * cloning, each fixed and sticky element is tagged with the style that puts it where it is on
 * screen: a fixed one gets its exact box against <body>, a sticky one the shift from where it would
 * sit if it did not stick. The tags come off when the capture is done.
 */
function pinFixedAndSticky(): () => void {
  const tagged: HTMLElement[] = [];
  const body = document.body.getBoundingClientRect();
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
    if (el.closest(`[${TOOL_ATTRIBUTE}]`) || tagged.some((t) => t.contains(el))) continue;
    const style = getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'sticky') continue;
    const now = el.getBoundingClientRect();
    if (now.width === 0 || now.height === 0) continue;
    let rules: string;
    if (style.position === 'fixed') {
      rules = [
        `top:${now.top - body.top}px`,
        `left:${now.left - body.left}px`,
        `width:${now.width}px`,
        `height:${now.height}px`,
        'right:auto',
        'bottom:auto',
        'margin:0',
        'transform:none',
        'translate:none'
      ].join(';');
    } else {
      const inline = el.style.position;
      el.style.position = 'static';
      const flow = el.getBoundingClientRect();
      el.style.position = inline;
      const dx = now.left - flow.left;
      const dy = now.top - flow.top;
      if (!dx && !dy) continue;
      const [tx = '0px', ty = '0px'] = style.translate === 'none' ? [] : style.translate.split(' ');
      rules = `translate:calc(${tx} + ${dx}px) calc(${ty} + ${dy}px)`;
    }
    el.setAttribute(PIN, rules);
    tagged.push(el);
  }
  return () => tagged.forEach((el) => el.removeAttribute(PIN));
}

/**
 * The visible screen, without the Flag it tools: the page shifted by the scroll position, fixed and
 * sticky parts where they are on screen, at up to twice its CSS size so small text stays readable.
 */
async function captureScreen(): Promise<string> {
  const { domToCanvas } = await import('modern-screenshot');
  const unpin = pinFixedAndSticky();
  try {
    const canvas = await domToCanvas(document.documentElement, {
      width: window.innerWidth,
      height: window.innerHeight,
      scale: Math.min(window.devicePixelRatio || 1, 2),
      backgroundColor: getComputedStyle(document.body).backgroundColor || 'white',
      features: { restoreScrollPosition: true },
      // The library waits for every image on the page first, 30 seconds by default, and some
      // browsers never finish lazy images off screen. Anything not loaded within a few seconds is
      // drawn empty instead.
      timeout: MEDIA_TIMEOUT_MS,
      filter: (node) => !(node instanceof Element && node.closest(`[${TOOL_ATTRIBUTE}]`)),
      onCloneNode: (cloned) => {
        if (!(cloned instanceof Element)) return;
        for (const el of Array.from(cloned.querySelectorAll<HTMLElement>(`[${PIN}]`))) {
          for (const rule of (el.getAttribute(PIN) ?? '').split(';')) {
            const at = rule.indexOf(':');
            if (at > 0) el.style.setProperty(rule.slice(0, at), rule.slice(at + 1), 'important');
          }
        }
      }
    });
    return compress(scaled(canvas, canvas.width, canvas.height));
  } finally {
    unpin();
  }
}

/**
 * The screen, within CAPTURE_LIMIT_MS. A capture that throws or runs past it is given up on (a late
 * result is dropped) and the device is remembered, so next time only attaching an image is offered.
 */
export async function captureScreenWithin(): Promise<string> {
  let timer = 0;
  const limit = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error(CAPTURE_FAILED)), CAPTURE_LIMIT_MS);
  });
  try {
    return await Promise.race([captureScreen(), limit]);
  } catch {
    rememberCaptureBroken();
    throw new Error(CAPTURE_FAILED);
  } finally {
    window.clearTimeout(timer);
  }
}

/** An image the tester picked from their device. */
export async function fileToScreenshot(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > MAX_PICK_BYTES) throw new Error('That image is over 15 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    return compress(scaled(bitmap, bitmap.width, bitmap.height));
  } finally {
    bitmap.close();
  }
}
