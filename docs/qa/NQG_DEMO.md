# NQG testnet demonstration: run record

The record of one run of `scripts/nqg-demo.mjs` on testnet: the demonstration that
[nqg-compatibility.md](../designs/nqg-compatibility.md) §2 describes, for the SCF #44 Tranche 2 NQG deliverable. The
runbook is in [DAO deployment](../DAO_DEPLOYMENT.md). The contracts are throwaway: a demo Manager built from this
branch, not the dev or production Manager.

**Run:** 2026-12-03, branch `feat/nqg-demo` (on `feat/nqg-adapter`). **Result:** 43 checks passed, 0 failed.

## What ran

1. **SCF's NQG contract.** `governance` from `stellar/stellar-community-fund-contracts` at `c9db8e8`, built with this
   repository's pinned toolchain (sha256 `c2001189…bb6031`). It was deployed at round 1 with SCF's example layers
   (`Neuron1` + `Neuron2` summed, `Neuron3` as a product). SCF's `examples/data/neurons_output.json` was uploaded with
   its five example users mapped to demo accounts, and then SCF's own `calculate_voting_powers` ran.
2. **The tribe.** An `nqg-votes` adapter was deployed for the tribe's predicted Token and Treasury, with 9 decimals and
   a 120-second activation delay, and the demo Manager approved it. Then `create_dao` with a locked, members-only Token
   and the adapter as vote source. Four example users received one membership token each. The fifth, who has the
   highest NQG score, was never a member.
3. **Round 1.** The keeper (`scripts/nqg-keeper.mjs`) synced it into epoch 1, and the tribe launched.
4. **A proposal and round 2.** A member proposed that the Treasury change the adapter's activation delay. NQG then
   published round 2, which raised another member's score enough to defeat the proposal. The keeper activated epoch 2
   before voting opened. The proposal was still counted on epoch 1, its snapshot. It succeeded, and the Treasury
   executed it on the adapter.

## Scores and voting power

NQG scores are 18-decimal fixed point; adapter power is in 9 decimals (a score of 1.0 is `1 000 000 000`).

| Account | Example user | Member | Round 1 score | Epoch 1 power | Round 2 score | Epoch 2 power |
|---|---|---|---|---|---|---|
| DAO_OWNER (`testnet-dev`) | user1 | yes | 113.0 | 113.0 | 233.0 | 233.0 |
| MEMBER_A (`alice`) | user2 | yes | 126.2 | 126.2 | 126.2 | 126.2 |
| MEMBER_B | user3 | yes | 81.5 | 81.5 | 81.5 | 81.5 |
| MEMBER_C | user4 | yes | 40.5 | 40.5 | 40.5 | 40.5 |
| OUTSIDER | user5 | no | 152.5 | 0 | 152.5 | 0 |
| **Total** | | | | **361.2** | | **481.2** |

The proposal's quorum was 36.12, which is 10% of the epoch 1 total. MEMBER_A voted for with 126.2. DAO_OWNER voted
against with 113.0, its epoch 1 weight; with its epoch 2 weight of 233.0 it would have defeated the proposal. The
outsider, the account with the highest score, could not propose. After execution, the adapter's activation delay was
90 seconds, and a proposal created then would use epoch 2.

## Contracts

| Contract | Address |
|---|---|
| Demo Manager | [`CBIF7PSU…H2UMJ`](https://stellar.expert/explorer/testnet/contract/CBIF7PSUYMA7HSNJQXU6F24VAHFROT6VNUYUAIS7HOWEYCOUK4WH2UMJ) |
| SCF NQG governance | [`CBRY35HK…ATH2Z`](https://stellar.expert/explorer/testnet/contract/CBRY35HKQFVPU7FZQFW7GU3SRZ2QTMQBVP7ITG5C4V3RRBYYQZJATH2Z) |
| `nqg-votes` adapter | [`CAMK4RW4…4UQAQ`](https://stellar.expert/explorer/testnet/contract/CAMK4RW45WAIRQNJU2UMCAWYNURU7OIMOPTLXRDDTJNWVPSEPEV4UQAQ) |
| Token | [`CBK4BUI3…3HJB4`](https://stellar.expert/explorer/testnet/contract/CBK4BUI3YBEHUAAUQOGGCLFDTINWBKYIJU5Z3KVIPGCK6MOT2MF3HJB4) |
| Governor | [`CC4Z326M…625TT`](https://stellar.expert/explorer/testnet/contract/CC4Z326MWJBGJJFRGXP3S7PC4VW2745BGRJO4EZEWOSM6W3BKQN625TT) |
| Treasury | [`CDQF7WDD…QSEFH`](https://stellar.expert/explorer/testnet/contract/CDQF7WDDAYWVAGB7QCEVLTXPFA2Y7K3JJ2KHOT5OE4FV5AXLMVOQSEFH) |

## Key transactions

| Step | Transaction |
|---|---|
| Deploy SCF's NQG contract | [`83d660a5…`](https://stellar.expert/explorer/testnet/tx/83d660a5c813e2800e82d0008a9508cd00abfdecc57c2f2c2e8d62e176e4f66e) |
| Round 1 `calculate_voting_powers` | [`72ad02a2…`](https://stellar.expert/explorer/testnet/tx/72ad02a2d5cb5bc0fbafb1a5cb096d6b0fc5993d35bd82de265a291e95e149f2) |
| Deploy the adapter | [`21508237…`](https://stellar.expert/explorer/testnet/tx/2150823731fae35ff6c012325e37fd0b88e2453ee73f5ecbf2eaefd71727ec22) |
| Propose | [`a13c9622…`](https://stellar.expert/explorer/testnet/tx/a13c96223f34de03f815ee8612cd583474bef05e1d81d38468a72c4b3464c81d) |
| Round 2 `calculate_voting_powers` | [`17106927…`](https://stellar.expert/explorer/testnet/tx/171069278b136d5f9e2cbd64109ea52bdec1b69345d10c71e7f3d7d691ea4450) |
| Keeper: open, stage, activate epoch 2 | [`9dcee66c…`](https://stellar.expert/explorer/testnet/tx/9dcee66cbf5e7e7620fec8d884536664fa3f504885d250487772c4d8abf8b8ff), [`4a99d37e…`](https://stellar.expert/explorer/testnet/tx/4a99d37e03356c3e5fe402678268a0dd4b23f0ae11b68a857f872e77b7602ca6), [`9b2e7b42…`](https://stellar.expert/explorer/testnet/tx/9b2e7b42c676808b2e496424756c9b8998d431846ecfd667741fa93920117856) |
| MEMBER_A votes for (126.2) | [`bfd77a9f…`](https://stellar.expert/explorer/testnet/tx/bfd77a9f7260ff9f6a6b450aff08cbdcd796c9b199f418e9de0964b5be6ac2ec) |
| DAO_OWNER votes against (113.0) | [`2fd3f639…`](https://stellar.expert/explorer/testnet/tx/2fd3f63956bf7f5b8a7d4d1e1eea32c62d044f2d2cbafdc2626d898b58950a83) |
| Treasury executes on the adapter | [`6575e973…`](https://stellar.expert/explorer/testnet/tx/6575e973b598721d35e5c52abd6071fe30c2fa7c7b8259dc093be2ba711b4856) |

## Found while running

SCF's upload script passes neuron and layer ids as `{"string":"0"}`. A current stellar CLI accepts that but stores
it as literal text, so `calculate_voting_powers` then fails with `NeuronResultNotSet` (7). The demo passes the ids
as quoted JSON (`'"0"'`), which is what the CLI's help shows for a `String` argument.
