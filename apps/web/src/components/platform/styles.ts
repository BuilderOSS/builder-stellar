import { css } from 'styled-system/css';

/**
 * A Card holding list rows. 14px of side padding puts a linked row's hover background (which
 * reaches 8px past the row) 6px from the card edge, so its 10px radius sits inside the card's 16px
 * one; plain rows keep the same 18px text inset.
 */
export const listCard = css({ px: '3.5', py: '1.5' });

export const muted = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });

/** A Refresh icon while its data reloads; the label also changes, so motion is not the only cue. */
export const spinning = css({
  animation: 'spin 0.9s linear infinite',
  '@media (prefers-reduced-motion: reduce)': { animation: 'none' }
});

/** Keeps a compact `Address` (with its copy button) as wide as its text instead of the row. */
export const inlineAddress = css({ display: 'inline-flex', maxW: 'full', verticalAlign: 'middle' });
