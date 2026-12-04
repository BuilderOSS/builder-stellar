import { Address, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';

/**
 * XDR-JSON (stellar-xdr's JSON form, as the Goldsky dataset delivers event data) to `ScVal`, for
 * the values contracts emit and take as arguments. The indexer keeps a proposal's call arguments in
 * this form (`app.proposal_detail.args_typed`, migration 0019), so the proposal page rebuilds every
 * call exactly, whatever the callee, without knowing its signature.
 *
 * Anything this cannot read throws: a call is never re-encoded from a guess. The proposal ID check
 * that follows catches any value that would not encode to the bytes the chain hashed.
 */
export function scValFromXdrJson(value: unknown): xdr.ScVal {
  if (value === 'void') return xdr.ScVal.scvVoid();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(unreadable(value));
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length !== 1) throw new Error(unreadable(value));
  const [kind, inner] = entries[0]!;
  switch (kind) {
    case 'void':
      return xdr.ScVal.scvVoid();
    case 'bool':
      if (typeof inner !== 'boolean') throw new Error(unreadable(value));
      return xdr.ScVal.scvBool(inner);
    case 'u32':
      return xdr.ScVal.scvU32(Number(integer(inner, 32, false)));
    case 'i32':
      return xdr.ScVal.scvI32(Number(integer(inner, 32, true)));
    case 'u64':
      return xdr.ScVal.scvU64(xdr.Uint64.fromString(integer(inner, 64, false).toString()));
    case 'i64':
      return xdr.ScVal.scvI64(xdr.Int64.fromString(integer(inner, 64, true).toString()));
    case 'timepoint':
      return xdr.ScVal.scvTimepoint(xdr.Uint64.fromString(integer(inner, 64, false).toString()));
    case 'duration':
      return xdr.ScVal.scvDuration(xdr.Uint64.fromString(integer(inner, 64, false).toString()));
    case 'u128':
    case 'i128': {
      const n = BigInt.asUintN(128, integer(inner, 128, kind === 'i128'));
      const hi = n >> 64n;
      const lo = n & MASK_64;
      return kind === 'u128'
        ? xdr.ScVal.scvU128(new xdr.Uint128Parts({ hi: u64(hi), lo: u64(lo) }))
        : xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: i64(hi), lo: u64(lo) }));
    }
    case 'u256':
    case 'i256': {
      const n = BigInt.asUintN(256, integer(inner, 256, kind === 'i256'));
      const parts = [192n, 128n, 64n, 0n].map((shift) => (n >> shift) & MASK_64);
      return kind === 'u256'
        ? xdr.ScVal.scvU256(
            new xdr.Uint256Parts({
              hiHi: u64(parts[0]!),
              hiLo: u64(parts[1]!),
              loHi: u64(parts[2]!),
              loLo: u64(parts[3]!)
            })
          )
        : xdr.ScVal.scvI256(
            new xdr.Int256Parts({
              hiHi: i64(parts[0]!),
              hiLo: u64(parts[1]!),
              loHi: u64(parts[2]!),
              loLo: u64(parts[3]!)
            })
          );
    }
    case 'bytes':
      if (typeof inner !== 'string' || !/^(?:[0-9a-fA-F]{2})*$/.test(inner)) throw new Error(unreadable(value));
      return xdr.ScVal.scvBytes(Buffer.from(inner, 'hex'));
    case 'string':
      if (typeof inner !== 'string') throw new Error(unreadable(value));
      return xdr.ScVal.scvString(unescapeXdrJsonBytes(inner));
    case 'symbol':
      if (typeof inner !== 'string') throw new Error(unreadable(value));
      return xdr.ScVal.scvSymbol(unescapeXdrJsonBytes(inner));
    case 'address':
      if (typeof inner !== 'string') throw new Error(unreadable(value));
      return Address.fromString(inner).toScVal();
    case 'vec':
      // Vec(None) and Vec(Some([])) encode differently; keep whichever the chain had.
      if (inner === null) return xdr.ScVal.scvVec(null as unknown as xdr.ScVal[]);
      if (!Array.isArray(inner)) throw new Error(unreadable(value));
      return xdr.ScVal.scvVec(inner.map(scValFromXdrJson));
    case 'map':
      if (inner === null) return xdr.ScVal.scvMap(null as unknown as xdr.ScMapEntry[]);
      if (!Array.isArray(inner)) throw new Error(unreadable(value));
      return xdr.ScVal.scvMap(
        inner.map((entry) => {
          if (!entry || typeof entry !== 'object' || !('key' in entry) || !('val' in entry))
            throw new Error('Unreadable map entry in the indexed arguments.');
          return new xdr.ScMapEntry({ key: scValFromXdrJson(entry.key), val: scValFromXdrJson(entry.val) });
        })
      );
    case 'error': {
      // A contract error code ({"contract": 3}); the host's own error kinds are not call arguments.
      const code = inner && typeof inner === 'object' ? (inner as Record<string, unknown>).contract : undefined;
      if (code === undefined) throw new Error(unreadable(value));
      return xdr.ScVal.scvError(xdr.ScError.sceContract(Number(integer(code, 32, false))));
    }
    default:
      throw new Error(unreadable(value));
  }
}

/** One proposal's typed arguments, one array of XDR-JSON values per action, as `ScVal`s. */
export function typedProposalCallArgs(argsTyped: unknown, actionCount: number): xdr.ScVal[][] {
  if (!Array.isArray(argsTyped) || argsTyped.length !== actionCount)
    throw new Error('The indexed arguments do not match the proposal’s actions.');
  return argsTyped.map((call) => {
    if (!Array.isArray(call)) throw new Error('The indexed arguments do not match the proposal’s actions.');
    return call.map(scValFromXdrJson);
  });
}

/**
 * XDR-JSON writes a String or Symbol with escape-bytes (stellar-xdr StringM): printable ASCII as
 * is, a backslash as \\, the bytes 0, 9, 10 and 13 as \0 \t \n \r, and every other byte as \xNN.
 * Back to the exact bytes, as the decoder reads them (packages/goldsky/src/decoded-events.script.js
 * `unescapeBytes`), but without a UTF-8 round trip: a contract string need not be valid UTF-8.
 * Text that is not escape-bytes (non-ASCII, or a backslash that starts no escape) was never
 * escaped, so it is kept as its UTF-8 bytes.
 */
export function unescapeXdrJsonBytes(value: string): Buffer {
  if (!value.includes('\\')) return Buffer.from(value, 'utf8');
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return Buffer.from(value, 'utf8');
    if (c !== 0x5c) {
      bytes.push(c);
      continue;
    }
    const next = value.charAt(i + 1);
    if (next === 'x') {
      const hex = value.slice(i + 2, i + 4);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return Buffer.from(value, 'utf8');
      bytes.push(parseInt(hex, 16));
      i += 3;
    } else {
      const simple = ESCAPES[next];
      if (simple === undefined) return Buffer.from(value, 'utf8');
      bytes.push(simple);
      i += 1;
    }
  }
  return Buffer.from(bytes);
}

const ESCAPES: Record<string, number> = { '\\': 0x5c, '0': 0, t: 9, n: 10, r: 13 };
const MASK_64 = (1n << 64n) - 1n;

const u64 = (n: bigint) => xdr.Uint64.fromString(n.toString());
const i64 = (n: bigint) => xdr.Int64.fromString(BigInt.asIntN(64, n).toString());

/**
 * A whole number in range: a JSON number (u32, i32) or a decimal string (64 bits and wider). Wide
 * values from older stellar-xdr releases come as parts ({hi, lo}, or {hi_hi, hi_lo, lo_hi, lo_lo}).
 */
function integer(value: unknown, bits: number, signed: boolean): bigint {
  let n: bigint;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('Unsafe integer in the indexed arguments.');
    n = BigInt(value);
  } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    n = BigInt(value);
  } else if (value && typeof value === 'object') {
    const p = value as Record<string, unknown>;
    const word = (key: string, wordSigned: boolean) => {
      const part = integer(p[key], 64, wordSigned);
      return wordSigned ? part : BigInt.asUintN(64, part);
    };
    if (bits === 128 && 'hi' in p && 'lo' in p) n = (word('hi', signed) << 64n) + word('lo', false);
    else if (bits === 256 && 'hi_hi' in p)
      n =
        (word('hi_hi', signed) << 192n) +
        (word('hi_lo', false) << 128n) +
        (word('lo_hi', false) << 64n) +
        word('lo_lo', false);
    else throw new Error('Unreadable integer in the indexed arguments.');
  } else {
    throw new Error('Unreadable integer in the indexed arguments.');
  }
  const min = signed ? -(1n << BigInt(bits - 1)) : 0n;
  const max = (1n << BigInt(signed ? bits - 1 : bits)) - 1n;
  if (n < min || n > max) throw new Error('Integer out of range in the indexed arguments.');
  return n;
}

function unreadable(value: unknown) {
  const text = JSON.stringify(value) ?? String(value);
  return `Unreadable value in the indexed arguments: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
}
