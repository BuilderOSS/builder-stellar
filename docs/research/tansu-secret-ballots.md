# Research: Tansu and secret ballots for Tribe Builder

Status: research, 2026-12-04. No decision has been made. Nothing here changes code or contracts.

A Stellar builder team told us that "Tansu already runs anonymous votes on Soroban" and offered to help plug it in.
Sacco tribes list secret ballots as out of scope ([`sacco-tribes.md`](../designs/sacco-tribes.md), "Elections" and
open question 6). This note sets out what Tansu's anonymous voting actually does, whether it fits our Governor, and
what to ask the Tansu team.

## Summary

- Tansu's "anonymous" vote is a **secret choice, not a secret voter**. Each ballot is three Pedersen commitments on
  BLS12-381, plus the vote and its blinding values encrypted with RSA-OAEP to one project key. The voter's address,
  their weight, and the fact that they voted are public.
- The choice is hidden **from the public only**. Whoever holds the project's RSA private key can read every ballot,
  at any time, including while the vote is open. That key holder also computes the tally. The contract checks that
  the tally is honest (it opens the sum of the commitments), so the key holder can leak votes or refuse to tally, but
  cannot forge a result.
- There is **no proof that a ballot is valid** (one choice set to 1). The key holder is expected to find malformed
  ballots and remove them. Tansu's own pre-audits have carried this as a medium finding since May 2026, and it is on
  their roadmap.
- Weighted votes work: the tally is weighted, and weights come from badges, a token balance, or an NQG contract. Each
  ballot's weight is public.
- The scheme is built into Tansu's own DAO contract. There is no "ballot box" library or contract for another DAO to
  call. A tribe could only use it by registering a Tansu project and running its votes there, under Tansu's rules
  (fixed approve, reject, and abstain; a supermajority rule with no quorum; at most 1,000 votes).
- **Recommendation:** don't wire Tansu into the Governor or the Treasury now. If a Sacco pilot asks for secret
  elections, start with an advisory secret poll backed by a Tansu project, ratified by a normal public Governor
  proposal (shape (c2) below). Keep a native commitment-based counting mode in the Governor as a later option, and
  only after the ballot-validity proof exists and the licence question is answered.

## Sources and how they were checked

Repository: [`Consulting-Manao/tansu`](https://github.com/Consulting-Manao/tansu) (a GitHub mirror; the README says
development happens on Radicle). Read at commit `88ff213088609873097d12e55af9ef8909d2321d` (2026-12-03). Contract
paths below are relative to that commit, for example
[`contracts/tansu/src/contract_dao.rs`](https://github.com/Consulting-Manao/tansu/blob/88ff213088609873097d12e55af9ef8909d2321d/contracts/tansu/src/contract_dao.rs).
The last change to `contract_dao.rs` is `da60c3f`.

Each claim below carries one of these marks:

- **[code]**: verified by reading the contract or dApp source at that commit.
- **[repo docs]**: read in the repository's own documentation (`website/docs/…`, `Audits/…`, `README.md`) but not
  checked against code.
- **[web]**: read on a public web page.
- **[estimate]**: our own reasoning, not measured.

We did not deploy, invoke, or simulate any Tansu contract. We tried to run Tansu's cost tests locally, but the
command was not permitted in this session, so the cost figures below are estimates.

Web pages read: [tansu.dev](https://tansu.dev), and the SCF Public Goods Award page
["Tansu Integration & SCF Credentials"](https://scf-public-goods-maintenance.github.io/pg-award/tansu-and-scf-credential/).

## 1. What Tansu is

| | |
|---|---|
| Purpose | "Decentralized project governance on Stellar" for open-source projects: on-chain commit hashes, a DAO per project, membership badges, and attestations of releases **[repo docs]** `README.md` |
| Who builds it | Consulting Manao GmbH; the principal maintainer is the GitHub user `tupui` **[repo docs]** `tansu.toml`; the tansu.dev footer says "Made by Consulting Manao GmbH" **[web]** |
| Funding | SCF awards in rounds 28, 30, and 41 (README badge) **[repo docs]** |
| Maturity | About 1,050 commits since May 2024. The `tansu` contract crate is version 4.0.0 on `soroban-sdk` 30.0.0. Tags run to `v3.0.0` **[code]** |
| Where it runs | Testnet and mainnet. Contract IDs in `deployments/`: mainnet `CDXINK2T3P46M4LWK35FVIXXHJ2XHAS4FOVCGVPJ63YV5OVTM24IY5BI`, testnet `CBXKUSLQPVF35FYURR5C42BPYA5UOVDXX2ELKIM2CAJMCI6HXG2BHGZA`, with an executor on each **[repo docs]**. Not checked on chain |
| Real use | The SCF Public Goods Award uses it for NQG-weighted anonymous votes, "Operational for 2026 Q2 award round" **[web]** |
| Licence | BSD 3-Clause for the code, **with a preamble**: "All novel aspects of the DAO and versioning with a smart contract as described in the README.md are not free to use", and Pamphile Roy keeps "all copyright and licensing use" **[code]** `LICENSE`. This is not a standard open-source licence term, and it needs a clear answer before we copy or adapt any of it |
| Audits | Seven internal "pre-audit" reports (May to November 2026), described as an "independent internal security assessment". No third-party audit report is in the repository, and we found none on the web **[repo docs]** `Audits/README.md` |

## 2. How anonymous voting works

### 2.1 The cryptography **[code]**

- **Generators.** `anonymous_voting_setup` derives two BLS12-381 G1 points with `hash_to_g1`: `g` from
  `"VOTE_GENERATOR"` and `h` from `"SEED_GENERATOR"`, each with its own domain tag. It stores them with the project's
  RSA public key in `AnonymousVoteConfig` (`contract_dao.rs:46-84`, `types.rs:136`).
- **Ballot.** The voter's client picks a choice as a vector `[approve, reject, abstain]` such as `[1, 0, 0]`, and a
  random seed `r_i` for each entry (384 random bits reduced modulo the group order, `dapp/src/utils/anonymousVoting.ts:28`).
  It computes three Pedersen commitments `C_i = g·v_i + h·r_i` in the browser with `@noble/curves`.
- **Encryption.** Each `v_i` and `r_i` is encrypted separately with RSA-OAEP (2048-bit, SHA-256) to the project's
  public key. The plaintext is prefixed with `voter:project:proposal`, which binds it to that ballot
  (`dapp/src/utils/crypto.ts`, `anonymousVoting.ts:110-125`).
- **On chain.** `vote` stores `AnonymousVote { address, weight, encrypted_seeds[3], encrypted_votes[3], commitments[3] }`
  (`types.rs:117`). It checks that there are three commitments, each in the G1 subgroup, and that each ciphertext is at
  most 1,024 characters (`contract_dao.rs:775-797`). It then adds `weight·C_i` into a persistent aggregate for the
  proposal (`update_proposal_tallies`, `contract_dao.rs:1544`).
- **Tally.** After the vote, the key holder decrypts every ballot off chain, rejects any that are not one-hot or do
  not match their commitments, and sums `T_i = Σ w·v_i` and `S_i = Σ w·r_i mod q` (`anonymousVoting.ts:127-220`).
  `execute(maintainer, project, id, Some(tallies), Some(seeds))` recomputes `g·T_i + h·S_i` and compares it with the
  stored aggregate (`proof_from_aggregates`, `contract_dao.rs:1625`). If they match, the result stands.

This is commit-and-open of a homomorphic sum. It is **not** a zero-knowledge proof system, and Tansu's docs say so
**[repo docs]** `website/docs/developers/governance.mdx`.

### 2.2 What stays secret, and from whom

| Item | Public | Key holder |
|---|---|---|
| Who voted | Visible (`Voters` list, `VoteCast` event, ballot key) **[code]** | Visible |
| Weight of each ballot | Visible (`AnonymousVote.weight`) **[code]** | Visible |
| Each choice | Hidden (commitment, ciphertext) | **Visible at any time**, during the vote too |
| Running tally | Hidden | Visible |
| Final weighted tally | Revealed by `execute` | Computes it |
| Vote comments | Public under the voter's address, on anonymous votes too **[repo docs]** | Visible |

The SCF award page says pilots "vote without revealing identity using a single address" **[web]**. The code does
not hide the voter: the address is the ballot's key and is stored in the clear. The same page also says "space owners
can inspect votes", which matches the key-holder row above.

Receipts: the dApp offers a vote receipt (`VoteReceiptView.tsx`, `VoteReceiptPdf.tsx`) **[code]**. A voter who keeps
their seeds can prove how they voted to a third party, so the scheme does not resist vote buying or coercion.

### 2.3 When and how the tally is revealed

- `execute` is open to any project maintainer, once `voting_ends_at` plus the execution delay (24 hours by default)
  has passed. It can run earlier once the project's attestation threshold of maintainers have voted
  (`contract_dao.rs:930-960`) **[code]**.
- The key holder must also be the one to supply tallies, so in practice the maintainer who executes holds the key,
  or works with whoever does.
- Ballots are temporary ledger entries that expire 14 days after the earliest execution time. The aggregate is
  persistent, but the tally is decrypted from the ballots, so an anonymous proposal must be tallied before they
  expire **[code]** (`BALLOT_GRACE`, `set_ballot`), **[repo docs]**.
- The result rule is a supermajority: Approved if `approve > reject + abstain`, Rejected if `reject > approve +
  abstain`, otherwise Cancelled (`tallies_to_result`, `contract_dao.rs:1718`) **[code]**. There is no quorum.

### 2.4 Trust assumptions

- **One RSA key per project**, generated in a maintainer's browser and downloaded. One key serves every proposal
  **[code]** `AnonymousKeySetup.tsx`, `types.rs:136`. If it leaks, every past and future ballot of the project is
  readable. If it is lost, open anonymous proposals cannot be tallied and can only be vetoed or revoked
  **[repo docs]**.
- **Any one maintainer** can call `anonymous_voting_setup` and replace the key, including during an open vote, which
  splits ballots across two keys (pre-audit L-12, "Not changed: documented") **[repo docs]** `Audits/2026-09-26-pre-audit.md`.
- **Ballot validity is off chain.** A voter can commit to `[2, 0, 0]` or a huge value. The aggregate check still
  passes, because it only opens the sum, and a huge value can make the proposal impossible to execute. The answer is
  for the key holder to inspect ballots and call `remove_vote` (pre-audit M-09, F-01, open since May 2026; Tansu's
  docs list a "range or one-hot proof per ballot" as roadmap) **[code]**, **[repo docs]**.
- **Maintainers moderate alone.** Any one maintainer can `remove_vote`, `veto`, or mark conflicts of interest
  **[code]**. On an anonymous vote, removing a ballot happens after the maintainer has read it.
- Tansu's own docs suggest threshold cryptography and time-lock encryption as best practice or future work. Neither
  exists in the code **[repo docs]**.

### 2.5 Costs

| Action | On-chain work | Estimate |
|---|---|---|
| Create an anonymous proposal | Builds the proposer's zero-weight abstain commitments (3 scalar multiplications), writes proposal, tallies, voters | Low tens of millions of instructions **[estimate]**. Plus a 5 XLM deposit, returned on execute or veto, forfeited on revoke **[code]** |
| Cast an anonymous vote | 3 subgroup checks, 3 G1 scalar multiplications, 3 additions; writes a ballot of about 2.4 KB (6 RSA ciphertexts of about 344 base64 characters each, plus 3 × 96-byte points) and rewrites the voters list | Roughly 15 to 25 million of the 400 million instruction limit **[estimate]**. Tansu's docs quote about 0.04 XLM of rent for a ballot on a 7-day vote on mainnet **[repo docs]**. The voters list is one entry of up to 44 KB at 1,000 voters, rewritten by every vote, so late votes pay more write fees **[code]** |
| Tally (`execute`) | 6 scalar multiplications and 3 additions against the stored aggregate, independent of the number of voters | Constant, low tens of millions of instructions **[estimate]** |
| `proof` (sums ballots one by one) | 3 multiplications per ballot | The dApp notes it "stops at about 37 ballots" within one transaction **[code]** `anonymousVoting.ts:7-9`. `execute` does not use it |

The ~37-ballot figure implies about 10 million instructions for three scalar multiplications and additions, which is
where the vote estimate comes from.

### 2.6 Limits **[code]**

- At most **1,000 votes** per proposal, and at most 500 of them with weight 1 (`MAX_VOTES_PER_PROPOSAL`,
  `MAX_DEFAULT_WEIGHT_VOTES`).
- **Three options only**: approve, reject, abstain. No multi-candidate or ranked ballots.
- Weight is a `u32`, chosen by the voter up to their maximum: badges (`get_max_weight`), whole token units up to the
  current balance (no snapshot; Tansu's docs call token-weighted results "advisory"), or `get_voting_power(user) ->
  u32` from an NQG contract, read when the ballot is cast with no snapshot.
- Voting periods from 1 day (configurable) to 30 days. Proposals are listed 9 per page.

## 3. Interfaces

Contract entry points **[code]** (`contracts/tansu/src/lib.rs`, `contract_dao.rs`):

```
anonymous_voting_setup(maintainer, project_key, public_key: String)
get_anonymous_voting_config(project_key) -> AnonymousVoteConfig
create_proposal(proposer, project_key, title, ipfs, voting_ends_at, public_voting: bool,
                token_contract: Option<Address>, outcome_contracts: Option<Vec<OutcomeContract>>) -> u32
vote(voter, project_key, proposal_id, vote: Vote::AnonymousVote(..), ipfs: Option<String>)
execute(maintainer, project_key, proposal_id, tallies: Option<Vec<u128>>, seeds: Option<Vec<U256>>) -> ProposalStatus
proof(project_key, proposal_id, tallies, seeds) -> bool          // read; sums the live ballots
build_commitments_from_votes(project_key, votes, seeds)          // reference only: calling it, even in simulation, leaks the vote
remove_vote / veto / revoke_proposal / add_conflict_of_interest  // maintainer moderation
get_proposal / get_dao / get_vote_comment                        // reads
```

A project must first be registered (`register`, a 5 XLM non-refundable deposit) with its maintainers.

Tools **[code]**: the TypeScript bindings in `dapp/packages/tansu` (private, version 0.0.0, not published), the dApp's
ballot code in `dapp/src/utils/anonymousVoting.ts`, and `tools/tally.py` for batch tallying with a key file.

**Can a contract call it?**

- `vote` uses `voter.require_auth()`, so a contract address can vote, but a contract cannot keep a secret, so that is
  no use for secret ballots. Real voters must sign from their own wallets.
- `execute` uses maintainer auth, and a contract can be a maintainer. Tansu's `registry-tansu-manager` does this,
  but it passes no tallies and so cannot run an anonymous proposal (pre-audit 2026-11-10) **[code]**. A purpose-built
  maintainer contract that accepts `(tallies, seeds)` from anyone and forwards them would work, because `execute`
  checks them against the commitments.
- Outcomes run through `tansu-executor`, which calls `target.execute_fn(args)` with its own, worthless authority
  **[code]**. A Tansu result therefore cannot move our Treasury's funds directly. The target must accept the call
  without auth, or a manager contract must pre-authorise it.
- Any contract can read a result with `get_proposal(project_key, id).status`.

## 4. Fit with Tribe Builder

### 4.1 How our Governor counts

Our Governor is the OpenZeppelin Stellar Governor. `cast_vote` reads the voter's weight from the vote source at the
proposal snapshot and calls OZ `governor::count_vote` with a public `vote_type` (`contracts/governor/src/contract.rs:1202`).
Execution goes through `treasury.execute`, which calls `Governor.consume`. The vote source interface
(`docs/designs/governance-adapter.md` §1) supplies **weights only**. Counting is not pluggable: there is no seam where a
vote source could accept a hidden ballot. A secret ballot inside the Governor means a new Governor implementation, not
a new vote source.

### 4.2 Where secret ballots matter for tribes

- **Sacco elections** (board, committees) at the AGM: the clearest need. Our planned `election` module has candidates
  per seat. Tansu offers three options per proposal, so an election becomes one proposal per candidate, which is the
  clumsy option B in `sacco-tribes.md`.
- **Sacco loans** are approved by `m` of `n` committee signatures within policy, not by member votes
  (`sacco-tribes.md`, "Loans"). Secret ballots do not apply there.
- **Savings circles** vote every loan as a full DAO vote (CEO-4). A secret ballot could reduce social pressure in a
  small group, but in a group of 10 to 30 people with public voter lists and weights, the tally alone often reveals
  how people voted.

A practical problem for Saccos: the key holder sees every ballot during the vote. If the officers hold the key, the
people standing for election can read the votes. The key would need to sit with someone outside the contest, such as
an election officer or the auditor, and the Sacco would need to accept that.

### 4.3 Weighted votes and anonymity

Weights work with Tansu's scheme because the commitments add up homomorphically. Two caveats:

- Each ballot's weight is public. With membership weights (one badge, one vote) every ballot has weight 1, which
  reveals nothing more than turnout. With NQG scores, an unusual weight can identify a voter, and a large weight can
  dominate a visible tally.
- Tansu reads weight when the ballot is cast, with no snapshot. Our Governor's weights come from a checkpoint at the
  proposal snapshot. To keep our semantics, a tribe would plug in a small **weight shim**: a contract with
  `get_voting_power(user) -> u32` that returns the tribe's Token or NQG adapter votes at a fixed snapshot ledger,
  scaled to `u32`. Tansu would call it as the project's "NQG contract".

One member, one vote is the safer default for Sacco elections, and it matches cooperative practice.

### 4.4 Integration shapes

#### (a) A separate Tansu vote whose result is relayed

A tribe gets a Tansu project. Its maintainer is a small **tally relay** contract that we write and the tribe's Treasury
administers. A weight shim (§4.3) is set as the project's NQG contract. The election runs as an anonymous Tansu
proposal. A named key holder decrypts and tallies, and anyone submits `(tallies, seeds)` to the relay, which calls
`execute`. The result reaches us in one of two ways:

1. The relay records the result, and our `election` module or a Governor proposal reads it with `get_proposal`.
2. The Tansu proposal's outcome calls our `election` module's `record_result`, which accepts calls only from the relay
   path (pre-authorised by the relay, as `registry-tansu-manager` does).

- **Effort:** medium to large. Two new contracts (relay, shim), an `election` adapter, key-holder tooling in the app,
  a 5 XLM project deposit per tribe and 5 XLM per proposal, and renewal of the Tansu-side state we depend on.
- **Risks:** we depend on a third-party contract we don't control, which is upgradable by Tansu's admins. Tansu's rules
  apply: supermajority with no quorum, three options, 1,000 votes, `u32` weights, no snapshot. The ballot-validity
  gap remains. Tansu maintainers can veto or remove votes, so the relay must be the only maintainer. And the
  licence preamble is unclear.

#### (b) A Governor counting mode or vote source backed by Tansu

A vote source cannot do it (§4.1). The real option is a **new Governor implementation** with a commitment-based
counting mode: `cast_secret_vote` stores commitments and ciphertexts, keeps a weighted aggregate as Tansu does, and
`queue` accepts `(tallies, seeds)` and checks them before applying our quorum and majority rules. This reuses Tansu's
idea, not its contract.

- **Effort:** large. A Governor release through the Manager, a storage-layout change, an audit of new cryptographic
  code, a key ceremony in the app, indexer changes, and a migration path for existing tribes.
- **Risks:** the same off-chain validity gap unless we add a one-hot proof (an OR-proof per ballot and a sum proof:
  more cryptography, more instructions). The key-holder trust model is a poor fit for a platform whose promise is
  that the Treasury moves only by member vote. And the licence preamble may cover exactly this design.
- **Benefit:** our quorum, snapshot, timelock, and Treasury path stay as they are, with no third-party dependency.

#### (c) An advisory secret poll in the app

The secret vote has no on-chain power. The board or the members then ratify the result with a normal public Governor
proposal, or record it in the `election` module by officer signature.

- **(c1) Off chain:** our server collects encrypted ballots. Small effort, but members must trust us as the tallier
  and the store, which conflicts with our custody stance. Not recommended.
- **(c2) On Tansu, advisory:** the app creates an anonymous proposal on a Tansu project for the tribe, with no outcome
  contracts, and shows the verified result. Members vote from their own wallets through our app, using the Tansu
  bindings. The key holder is a named election officer.
- **Effort (c2):** small to medium. No contract changes on our side; app screens for a poll, the vote, and the
  key-holder tally; one Tansu project registration per tribe.
- **Risks (c2):** the same trust model as (a), but nothing on our side depends on it, so a failure costs a re-run, not
  funds. Passkey smart wallets must be able to sign Tansu `vote` calls, which we have not tested.

### 4.5 Indexer and app

- **Indexer (`packages/goldsky`).** Today the pipelines decode our own contracts' events. Any Tansu shape means
  adding Tansu's contract ID to the pipeline and decoding its `ProposalCreated`, `VoteCast`, `VoteRemoved`,
  `ProposalExecuted`, and `ProposalVetoed` events (`contracts/tansu/src/events.rs`), filtered to our tribes' project
  keys. Ballot contents are not needed, and should not be stored in the read model. The activity feed would show
  that a member voted, without the choice, and the result once tallied.
- **App.** Commitment building and RSA encryption in the browser (`@noble/curves`, Web Crypto), a key-holder flow
  (generate, back up, and use the key to tally), clear copy that the voter, their weight, and their turnout are
  public, and a warning that comments are public. Shape (b) would also change the vote panel, proposal states, and
  the Governor bindings.

## 5. Recommendation

1. **Don't integrate Tansu into the Governor or the Treasury now.** The scheme hides choices from the public but not
   from the key holder, has no on-chain ballot-validity check, and is unaudited by a third party. Those are acceptable
   for an advisory or community vote, and not yet for votes that move a tribe's money.
2. **Answer the Sacco pilot honestly:** secret ballots are possible in the sense of "hidden from other members, known
   to one named election officer". Ask the pilot Sacco whether that meets their need before building anything.
3. **If they want it, build shape (c2)** for elections only: an advisory Tansu poll in the app, ratified by a public
   proposal or by officer signature in the `election` module. It is the smallest step that tests real demand.
4. **Revisit (b) later**, as a native counting mode, once a one-hot proof exists (in Tansu or elsewhere), the licence
   question is settled, and a pilot has shown that secret ballots are used.
5. Do not pursue (a) unless the Tansu team commits to the interface we would depend on. It carries most of (b)'s
   effort and adds a third-party dependency.

## 6. Questions for the Tansu team

1. **Licence.** What do "novel aspects of the DAO … are not free to use" cover? Would a separate tribe DAO using
   Tansu's contract, or our own Governor using the same commitment scheme, need a licence?
2. **Voter anonymity.** The SCF page says pilots vote "without revealing identity". The contract stores the address.
   Is there a plan to hide the voter (for example nullifiers or a relayer), or is "anonymous" meant as "secret
   choice"?
3. **Ballot validity.** What is the plan and timeline for the one-hot or range proof (M-09, F-01)? Which proof system,
   and what instruction cost per ballot?
4. **Key custody.** Is threshold decryption (several key holders) or a per-proposal key planned? Can
   `anonymous_voting_setup` be locked while an anonymous vote is open (L-12)?
5. **Contract maintainers.** Would you accept a relay contract as a project's sole maintainer for anonymous votes,
   given `registry-tansu-manager::trigger` cannot pass tallies today?
6. **Snapshots.** Could `create_proposal` take a snapshot ledger that is passed to the weight contract, instead of
   reading weight when the ballot is cast?
7. **More options.** Is a multi-option ballot (one commitment per candidate) planned, for elections?
8. **Quorum.** Is a per-project quorum planned, or is the supermajority rule fixed?
9. **Upgrades and stability.** Who can upgrade the mainnet contract, with what timelock, and how stable will the
   `vote` and `execute` interfaces be?
10. **Audit.** Is a third-party audit planned (for example through the Soroban Audit Bank), and will it cover the
    anonymous-vote path and the dApp's ballot code?
11. **Real-world numbers.** How many voters and proposals did the SCF award rounds have, and what did votes and
    tallies cost on mainnet?
12. **Wallets.** Have anonymous votes been cast from passkey smart wallets (contract accounts)?
