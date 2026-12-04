'use client';

import { create } from 'zustand';

/**
 * One element that stays usable while a Sheet or Dialog is open: the testers' Flag it tools, so a
 * bug inside a sheet can be reported. Ark's modal dialogs block pointer events outside their
 * content, hide everything else from screen readers, and trap focus. Zag lets an element through
 * each of those:
 *
 * - `persistentElements` on the dialog keeps pointer events on it (and a click there from closing
 *   the dialog);
 * - an element inside the dialog with `aria-controls` naming a non-modal `role="region"` and
 *   `aria-expanded="true"` makes the focus trap and the screen-reader hiding treat that region as
 *   part of the dialog.
 *
 * `Sheet` and `Dialog` pass the first and render `<OverModalsLink />` for the second, and ignore an
 * Escape pressed inside it. All of it does nothing until the element is on the page: it marks
 * itself present with `useOverModals`.
 */
export const OVER_MODALS_ID = 'over-modals';

const overModalsElement = (): HTMLElement | null =>
  typeof document === 'undefined' ? null : document.getElementById(OVER_MODALS_ID);

/** For a modal's `persistentElements`. */
export const OVER_MODALS = [overModalsElement];

/** On a part of the element over modals that handles Escape itself (the open Flag it card). */
export const HANDLES_ESCAPE = 'data-handles-escape';

/**
 * For a modal's `onEscapeKeyDown`: Escape pressed in a part that handles it itself belongs to that
 * part (it closes the Flag it card), so the modal under it stays open. Anywhere else, the modal
 * closes as usual.
 */
export function keepOpenOnOverModalsEscape(event: KeyboardEvent) {
  const target = event.target;
  const part = target instanceof Element ? target.closest(`[${HANDLES_ESCAPE}]`) : null;
  if (part && overModalsElement()?.contains(part)) event.preventDefault();
}

/** Whether the element is on the page: set by it as it mounts and unmounts. */
export const useOverModals = create<{ present: boolean }>(() => ({ present: false }));

/** Inside a modal's content: lets focus and screen readers reach the element over it. */
export function OverModalsLink() {
  const present = useOverModals((s) => s.present);
  if (!present) return null;
  return <span hidden aria-controls={OVER_MODALS_ID} aria-expanded="true" />;
}
