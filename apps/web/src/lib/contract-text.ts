import { isValidHttpUrl } from '@/lib/validation';

/**
 * Text rules the Metadata contract applies to strings it copies into token
 * JSON or layer URLs (artwork names, IPFS group strings and the renderer
 * base). A string that breaks them fails on chain with InvalidName (7313) or
 * StringTooLong (7312), so forms check them first.
 */

/** Artwork layer and item names: `common::MAX_ARTWORK_NAME_LENGTH`. */
export const MAX_ARTWORK_NAME_BYTES = 64;
/** Settings strings such as the renderer base: `common::MAX_STRING_LENGTH`. */
export const MAX_CONTRACT_STRING_BYTES = 256;

export const SAFE_TEXT_MESSAGE =
  'Remove quotes, backslashes, line breaks, and other control or text-direction characters';

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Mirrors `common::is_safe_text`: valid UTF-8 (no lone surrogate, which would
 * not encode), no `"` or `\`, no C0, DEL or C1 control character, and no
 * bidirectional override or isolate (U+202A to U+202E, U+2066 to U+2069).
 */
export function isSafeContractText(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (
      char === '"' ||
      char === '\\' ||
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      (code >= 0xd800 && code <= 0xdfff)
    )
      return false;
  }
  return true;
}

/** An artwork layer or item name the Metadata contract accepts. */
export function isContractArtworkName(value: string): boolean {
  return value.length > 0 && utf8ByteLength(value) <= MAX_ARTWORK_NAME_BYTES && isSafeContractText(value);
}

/**
 * A renderer base the Metadata contract accepts: it starts with `https://` or
 * `http://` exactly as typed (lower case; `http://` is for local development
 * deployments), parses as a URL, fits 256 bytes, and is safe text.
 */
export function isContractRendererBase(value: string): boolean {
  return (
    /^https?:\/\//.test(value) &&
    isValidHttpUrl(value) &&
    utf8ByteLength(value) <= MAX_CONTRACT_STRING_BYTES &&
    isSafeContractText(value)
  );
}
