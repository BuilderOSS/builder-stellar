import type { xdr } from '@stellar/stellar-sdk';

/**
 * Test fixtures only. An `ScVal` in stellar-xdr's JSON form, as the Goldsky dataset delivers event
 * data and `app.proposal_detail.args_typed` serves it: the SDK's own `toJson()`, so the converter is
 * checked against an independent writer (u32/i32 as numbers, wider integers as decimal strings,
 * bytes as hex, String and Symbol escape-bytes encoded, Void as "void").
 */
export function toXdrJson(value: xdr.ScVal): unknown {
  return value.toJson();
}

/** stellar-xdr's escape-bytes: printable ASCII as is, `\\`, `\0 \t \n \r`, and `\xNN` otherwise. */
export function escapeBytes(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    if (b === 0x5c) out += '\\\\';
    else if (b === 0) out += '\\0';
    else if (b === 9) out += '\\t';
    else if (b === 10) out += '\\n';
    else if (b === 13) out += '\\r';
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return out;
}
