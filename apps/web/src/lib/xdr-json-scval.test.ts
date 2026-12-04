import { Address, nativeToScVal, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { describe, expect, it } from 'vitest';

import { keccak256Bytes } from '@/lib/keccak';
import { encodeIndexedProposalCallArgs, proposalCallId } from '@/lib/proposal-call';
import type { ProposalEncodingContext } from '@/lib/proposal-supported-calls';
import { scValFromXdrJson, typedProposalCallArgs, unescapeXdrJsonBytes } from '@/lib/xdr-json-scval';
import { escapeBytes, toXdrJson } from '@/lib/xdr-json-scval.fixtures';

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const account = (n: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const config = {
  name: 'testnet',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: Networks.TESTNET,
  tokenContractId: contract(1),
  governorContractId: contract(2),
  treasuryContractId: contract(3),
  auctionContractId: contract(4),
  marketplaceContractId: contract(5),
  metadataContractId: contract(6),
  claimsContractId: contract(7)
} as ProposalEncodingContext;
const xdrs = (calls: xdr.ScVal[][]) => calls.map((call) => call.map((arg) => arg.toXDR('base64')));
const symbolMap = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.entries(fields).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val }))
  );

describe('a proposal re-encodes from its typed arguments, whatever it calls', () => {
  it('reproduces a real testnet proposal ID from the Goldsky XDR-JSON of its proposal_created event', () => {
    // packages/goldsky/test/dao-events-transform.test.mjs: the dataset's row for proposal c3678ab2….
    const data = JSON.parse(
      '{"map":[{"key":{"symbol":"args"},"val":{"vec":[{"vec":[{"address":"CB372B54CDBT6Y3RWUEWWOKEWQVZ5KGLQ7OFAXW4W7VNH7PWXJOMZ4ZG"},{"address":"GCLGEIQB4RCG63LSIBSHQ6T67YICWKTHSORNHVXHFVVGXISZU3MQU6CO"}]}]}},{"key":{"symbol":"description"},"val":{"string":"{\\"title\\":\\"test proposal\\",\\"description\\":\\"test\\",\\"url\\":\\"\\"}"}}]}'
    );
    // What migration 0019 serves: each action's `vec`.
    const argsTyped = data.map[0].val.vec.map((call: { vec: unknown[] }) => call.vec);
    const description = unescapeXdrJsonBytes(data.map[1].val.string).toString('utf8');
    const targets = ['CC6NMFVKCHMRKFA7M333CVEFAVPLXT3XAZHZX6Q4SGNDNTKZEKWTLXT2'];
    const functions = ['mint'];
    const encoded = encodeIndexedProposalCallArgs({ targets, functions, args: [], argsTyped }, config);
    expect(proposalCallId(targets, functions, encoded, keccak256Bytes(description))).toBe(
      'c3678ab26edd57c0b5dffe866fac0be8ae0fb5aa827549b01e6252cea6adacff'
    );
  });

  // A treasury purchase-like authorize (AuthNode.args is Vec<Val>), then a call to a contract this
  // app has no signature for, with u64, i128, u32, bytes, options (None and Some), a String with
  // escaped bytes, a Symbol and a nested vector.
  const external = contract(42);
  const asset = contract(43);
  const treasury = config.treasuryContractId!;
  const seller = account(9);
  const memo = 'Pay Ana’s café \\ 🎉\n';
  const original: xdr.ScVal[][] = [
    [
      xdr.ScVal.scvVec([
        symbolMap({
          args: xdr.ScVal.scvVec([
            nativeToScVal(treasury, { type: 'address' }),
            nativeToScVal(seller, { type: 'address' }),
            nativeToScVal(975n, { type: 'i128' })
          ]),
          contract: nativeToScVal(asset, { type: 'address' }),
          fn_name: xdr.ScVal.scvSymbol('transfer'),
          sub: xdr.ScVal.scvVec([])
        })
      ])
    ],
    [
      nativeToScVal(18446744073709551615n, { type: 'u64' }),
      nativeToScVal(-170141183460469231731687303715884105728n, { type: 'i128' }),
      xdr.ScVal.scvU32(4294967295),
      xdr.ScVal.scvBytes(Buffer.from('00ff10', 'hex')),
      xdr.ScVal.scvVoid(),
      nativeToScVal(7n, { type: 'u64' }),
      xdr.ScVal.scvString(Buffer.from(memo, 'utf8')),
      xdr.ScVal.scvSymbol('swap_exact'),
      xdr.ScVal.scvVec([xdr.ScVal.scvBool(true), xdr.ScVal.scvI32(-5), xdr.ScVal.scvVec([])])
    ]
  ];
  const targets = [treasury, external];
  const functions = ['authorize', 'swap'];
  // The Goldsky dataset's XDR-JSON, written out by hand rather than generated from `original`.
  const argsTyped = [
    [
      {
        vec: [
          {
            map: [
              {
                key: { symbol: 'args' },
                val: { vec: [{ address: treasury }, { address: seller }, { i128: '975' }] }
              },
              { key: { symbol: 'contract' }, val: { address: asset } },
              { key: { symbol: 'fn_name' }, val: { symbol: 'transfer' } },
              { key: { symbol: 'sub' }, val: { vec: [] } }
            ]
          }
        ]
      }
    ],
    [
      { u64: '18446744073709551615' },
      { i128: '-170141183460469231731687303715884105728' },
      { u32: 4294967295 },
      { bytes: '00ff10' },
      'void',
      { u64: '7' },
      { string: 'Pay Ana\\xe2\\x80\\x99s caf\\xc3\\xa9 \\\\ \\xf0\\x9f\\x8e\\x89\\n' },
      { symbol: 'swap_exact' },
      { vec: [{ bool: true }, { i32: -5 }, { vec: [] }] }
    ]
  ];
  const description = keccak256Bytes('Typed arguments');

  it('rebuilds Vec<Val>, an external contract, wide integers, bytes, options and strings byte for byte', () => {
    const encoded = encodeIndexedProposalCallArgs({ targets, functions, args: [], argsTyped }, config);
    expect(xdrs(encoded)).toEqual(xdrs(original));
    expect(proposalCallId(targets, functions, encoded, description)).toBe(
      proposalCallId(targets, functions, original, description)
    );
    // The fixture writer agrees with the hand-written form.
    expect(original.map((call) => call.map(toXdrJson))).toEqual(argsTyped);
  });

  it('falls back to the known signatures before migration 0019, which cannot rebuild the external call', () => {
    const decoded = [[[{ args: [treasury, seller, '975'], contract: asset, fn_name: 'transfer', sub: [] }]], []];
    expect(() =>
      encodeIndexedProposalCallArgs({ targets, functions, args: decoded, argsTyped: null }, config)
    ).toThrow();
    // A call the app knows still re-encodes from the untyped arguments.
    const known = encodeIndexedProposalCallArgs(
      { targets: [config.governorContractId!], functions: ['set_quorum_bps'], args: [[1000]], argsTyped: null },
      config
    );
    expect(xdrs(known)).toEqual([[xdr.ScVal.scvU32(1000).toXDR('base64')]]);
  });

  it('refuses typed arguments that do not line up with the actions', () => {
    expect(() =>
      encodeIndexedProposalCallArgs({ targets, functions, args: [], argsTyped: argsTyped.slice(0, 1) }, config)
    ).toThrow(/match/);
    expect(() => typedProposalCallArgs([{ u32: 1 }], 1)).toThrow(/match/);
  });

  it('changes the proposal ID when one typed value changes, so a wrong type cannot pass the check', () => {
    const asU64 = argsTyped.map((call, i) =>
      i === 1 ? call.map((arg, j) => (j === 2 ? { u64: '4294967295' } : arg)) : call
    );
    const encoded = encodeIndexedProposalCallArgs({ targets, functions, args: [], argsTyped: asU64 }, config);
    expect(proposalCallId(targets, functions, encoded, description)).not.toBe(
      proposalCallId(targets, functions, original, description)
    );
  });
});

describe('scValFromXdrJson', () => {
  it('reads every integer width, in range only', () => {
    for (const value of [
      nativeToScVal(-1n, { type: 'i64' }),
      nativeToScVal((1n << 128n) - 1n, { type: 'u128' }),
      nativeToScVal((1n << 256n) - 1n, { type: 'u256' }),
      nativeToScVal(-(1n << 255n), { type: 'i256' }),
      xdr.ScVal.scvI32(-2147483648),
      xdr.ScVal.scvTimepoint(xdr.Uint64.fromString('1790000000')),
      xdr.ScVal.scvDuration(xdr.Uint64.fromString('86400'))
    ])
      expect(scValFromXdrJson(toXdrJson(value)).toXDR('base64')).toBe(value.toXDR('base64'));
    expect(() => scValFromXdrJson({ u32: 4294967296 })).toThrow(/range/);
    expect(() => scValFromXdrJson({ i128: '170141183460469231731687303715884105728' })).toThrow(/range/);
    expect(() => scValFromXdrJson({ u64: '-1' })).toThrow(/range/);
    expect(() => scValFromXdrJson({ u128: 9007199254740992 })).toThrow(/Unsafe/);
    expect(() => scValFromXdrJson({ u64: '1.5' })).toThrow(/Unreadable integer/);
  });

  it('reads 128- and 256-bit parts from older stellar-xdr releases', () => {
    expect(scValFromXdrJson({ i128: { hi: '-1', lo: '18446744073709551615' } }).toXDR('base64')).toBe(
      nativeToScVal(-1n, { type: 'i128' }).toXDR('base64')
    );
    expect(scValFromXdrJson({ u128: { hi: '1', lo: '0' } }).toXDR('base64')).toBe(
      nativeToScVal(1n << 64n, { type: 'u128' }).toXDR('base64')
    );
    expect(scValFromXdrJson({ u256: { hi_hi: '0', hi_lo: '0', lo_hi: '1', lo_lo: '2' } }).toXDR('base64')).toBe(
      nativeToScVal((1n << 64n) + 2n, { type: 'u256' }).toXDR('base64')
    );
  });

  it('keeps Vec(None) and Map(None) apart from empty ones', () => {
    expect(scValFromXdrJson({ vec: null }).toXDR('base64')).not.toBe(scValFromXdrJson({ vec: [] }).toXDR('base64'));
    expect(scValFromXdrJson({ map: null }).toXDR('base64')).not.toBe(scValFromXdrJson({ map: [] }).toXDR('base64'));
    expect(toXdrJson(scValFromXdrJson({ vec: null }))).toEqual({ vec: null });
  });

  it('reads every address kind and a contract error', () => {
    for (const address of [account(1), contract(1)])
      expect(scValFromXdrJson({ address }).toXDR('base64')).toBe(Address.fromString(address).toScVal().toXDR('base64'));
    expect(scValFromXdrJson({ error: { contract: 3 } }).type).toBe('scvError');
  });

  it('refuses what it cannot read rather than guess', () => {
    for (const value of [
      null,
      5,
      'ledger_key_contract_instance',
      { bool: 'false' },
      { bytes: 'abc' },
      { bytes: 'zz' },
      { u32: 1, i32: 1 },
      { contract_instance: {} },
      { map: [{ key: { u32: 1 } }] },
      { error: { auth: 'arith_domain' } },
      { address: 'GNOTANADDRESS' }
    ])
      expect(() => scValFromXdrJson(value), JSON.stringify(value)).toThrow();
  });
});

describe('unescapeXdrJsonBytes', () => {
  it('reads escape-bytes back to the exact bytes, invalid UTF-8 included', () => {
    const bytes = Buffer.concat([Buffer.from('a\\b\0\t\n\r "q" café 🎉', 'utf8'), Buffer.from([0xff, 0x00])]);
    expect(unescapeXdrJsonBytes(escapeBytes(bytes))).toEqual(bytes);
  });

  it('keeps text that was never escaped as its UTF-8 bytes, as the decoder does', () => {
    expect(unescapeXdrJsonBytes('plain text').toString('utf8')).toBe('plain text');
    expect(unescapeXdrJsonBytes('already café \\x41').toString('utf8')).toBe('already café \\x41');
    expect(unescapeXdrJsonBytes('bad \\q escape').toString('utf8')).toBe('bad \\q escape');
    expect(unescapeXdrJsonBytes('short \\x4').toString('utf8')).toBe('short \\x4');
  });
});
