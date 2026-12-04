# NQG testnet demonstration: run record

The record of runs of `scripts/nqg-demo.mjs` on testnet: the demonstration that
[nqg-compatibility.md](../designs/nqg-compatibility.md) §2 describes, for the SCF #44 Tranche 2 NQG deliverable. The
runbook is in [DAO deployment](../DAO_DEPLOYMENT.md). The contracts are throwaway: demo Managers built from these
branches, not the dev or production Manager.

Runs 1 and 2 used a 120-second activation delay, which the contracts now refuse: the wait must be at least one day,
and at `create_dao` at least the voting delay, voting period, and safety delay plus one day. The script now uses
87,300 seconds with the 300-second governance minimums. Round 2 is staged before the proposal, and the member proposes
two minutes before it can count, so a run takes about two days.

## Run 2: the Manager deploys the adapter

**Run:** 2026-12-03, branch `feat/nqg-factory`. **Result:** 71 checks passed, 0 failed.

The same scenario as run 1, with the adapter created by `create_dao` (`VoteSource::Nqg`) instead of being deployed and
approved by hand ([governance-adapter.md](../designs/governance-adapter.md) §4a):

1. The `nqg-votes` WASM (sha256 `903ac1a2…d8cc65`) was uploaded, registered as `NqgVotes`, and made current with
   `set_current_nqg_votes`. This is the one-time platform step.
2. `create_dao` with `governance.nqg` deployed the tribe's adapter at `predict_vote_adapter`, gating by the new locked
   Token and governed by the new Treasury. The adapter is not on the approval list, and the tribe launched on its code.
3. Scores, powers, quorum (36.12), and votes are identical to run 1. MEMBER_A voted for with 126.2, DAO_OWNER against
   with 113.0 (233.0 in epoch 2). The proposal succeeded, and the Treasury executed it on the adapter.

Testnet RPC dropped several replies during this run, and one proposal's voting window closed while the run was
stalled. The keeper and the demo now re-read chain state after a lost reply instead of failing or resending, and this
run used a clean state.

| Contract | Address |
|---|---|
| Demo Manager | [`CCY4YF23…3GEW6`](https://stellar.expert/explorer/testnet/contract/CCY4YF23BIQS4LNU4FIM5CVM7C4OHHVMMJYOBQPQEWBFTKT3EIK3GEW6) |
| SCF NQG governance | [`CALXINQE…4XTGZL`](https://stellar.expert/explorer/testnet/contract/CALXINQEWJI2X6VYC5CFLNP5VJITXIAVY7FX5PVDWM44PZCTD44XTGZL) |
| `nqg-votes` adapter (deployed by the Manager) | [`CBGWZG5X…MSFDSG`](https://stellar.expert/explorer/testnet/contract/CBGWZG5XDK3RFOZJDIQNGZQPR26D6HBBNHHTEAETGGUZSZGBU4MSFDSG) |
| Token | [`CBNRGFVS…RLOCFG`](https://stellar.expert/explorer/testnet/contract/CBNRGFVS2D44MTSDLP3FB4H73K5QKU3734773LKZJZF4EBEJWTRLOCFG) |
| Governor | [`CBEE6PLE…MVXKL`](https://stellar.expert/explorer/testnet/contract/CBEE6PLEZ6Y3GSDVZUDRMFNQ5CMSCNVM5TVOIDIZVEYUPJVHVLNMVXKL) |
| Treasury | [`CCHKRN2U…YSBCYF`](https://stellar.expert/explorer/testnet/contract/CCHKRN2UBB6WF2VMWUOFFH3LTNUJLMW46TNQSRRKWILNQG56JIYSBCYF) |

| Step | Transaction |
|---|---|
| Upload `nqg_votes.wasm` | [`8dc163b6…`](https://stellar.expert/explorer/testnet/tx/8dc163b65dce938387c48673259a09070f4528095bd419543516e54fb1e8407b) |
| `register_implementation("NqgVotes")` | [`6ff8e487…`](https://stellar.expert/explorer/testnet/tx/6ff8e487470e5ef5920640ebeb4fc173a3fbc74acb7659cae7d716b95a2faf9e) |
| `set_current_nqg_votes` | [`f6d1f20f…`](https://stellar.expert/explorer/testnet/tx/f6d1f20f401a3a36cb8f6c0b925a2874c4f26003a2638884dc28b80610cd3f03) |
| `create_dao` (deploys the adapter) | [`c7b756c0…`](https://stellar.expert/explorer/testnet/tx/c7b756c0269066d33f1590060894bc36ed423ecfedfc8ef42a8f9d318acd92cd) |
| Propose | [`c90ed608…`](https://stellar.expert/explorer/testnet/tx/c90ed608368e53b1edc42d8814d36a113d0b2a2aace92cf65f70c660e0097e8f) |
| Keeper: activate epoch 2 | [`28784046…`](https://stellar.expert/explorer/testnet/tx/2878404602cd7664758cb68b0d1b72cf1c943966edf8a06fcc3cdac563aed73b) |
| MEMBER_A votes for (126.2) | [`18dd95c9…`](https://stellar.expert/explorer/testnet/tx/18dd95c9c50506c8088c8098fd32b8d418e37bdc2a9c3149073cc44d5096fa4c) |
| DAO_OWNER votes against (113.0) | [`2894bf34…`](https://stellar.expert/explorer/testnet/tx/2894bf3456979c73113aa127dd53034e837d608f53fdd5b252a738a5bdcc0b62) |
| Treasury executes on the adapter | [`33896794…`](https://stellar.expert/explorer/testnet/tx/338967947e3200747f5cf999441982ad08fc36bf28ede476d2600dca66f8d597) |

## Run 1: an adapter deployed and approved by hand

**Run:** 2026-12-03, branch `feat/nqg-demo` (on `feat/nqg-adapter`). **Result:** 43 checks passed, 0 failed.

### What ran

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

### Scores and voting power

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

### Contracts

| Contract | Address |
|---|---|
| Demo Manager | [`CBIF7PSU…H2UMJ`](https://stellar.expert/explorer/testnet/contract/CBIF7PSUYMA7HSNJQXU6F24VAHFROT6VNUYUAIS7HOWEYCOUK4WH2UMJ) |
| SCF NQG governance | [`CBRY35HK…ATH2Z`](https://stellar.expert/explorer/testnet/contract/CBRY35HKQFVPU7FZQFW7GU3SRZ2QTMQBVP7ITG5C4V3RRBYYQZJATH2Z) |
| `nqg-votes` adapter | [`CAMK4RW4…4UQAQ`](https://stellar.expert/explorer/testnet/contract/CAMK4RW45WAIRQNJU2UMCAWYNURU7OIMOPTLXRDDTJNWVPSEPEV4UQAQ) |
| Token | [`CBK4BUI3…3HJB4`](https://stellar.expert/explorer/testnet/contract/CBK4BUI3YBEHUAAUQOGGCLFDTINWBKYIJU5Z3KVIPGCK6MOT2MF3HJB4) |
| Governor | [`CC4Z326M…625TT`](https://stellar.expert/explorer/testnet/contract/CC4Z326MWJBGJJFRGXP3S7PC4VW2745BGRJO4EZEWOSM6W3BKQN625TT) |
| Treasury | [`CDQF7WDD…QSEFH`](https://stellar.expert/explorer/testnet/contract/CDQF7WDDAYWVAGB7QCEVLTXPFA2Y7K3JJ2KHOT5OE4FV5AXLMVOQSEFH) |

### Key transactions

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

### Found while running

SCF's upload script passes neuron and layer ids as `{"string":"0"}`. A current stellar CLI accepts that but stores
it as literal text, so `calculate_voting_powers` then fails with `NeuronResultNotSet` (7). The demo passes the ids
as quoted JSON (`'"0"'`), which is what the CLI's help shows for a `String` argument.
