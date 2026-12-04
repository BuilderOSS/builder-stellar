# Research: Tansu compared with Tribe Builder, and secret ballots

Status: research, 2026-12-04. No decision has been made. Nothing here changes code or contracts.

Tansu is a governance platform on Soroban that offers anonymous votes. Sacco tribes list secret ballots as out of
scope ([`sacco-tribes.md`](../designs/sacco-tribes.md), "Elections" and open question 6). This note compares Tansu
with Tribe Builder, measures how its DAOs are used, explains how its anonymous votes work, and assesses whether they
could give tribes secret ballots.

## Summary

- **Different products.** Tansu is one shared contract that gives each open-source project a light DAO, with commit
  and release records, badges, and maintainer moderation. Tribe Builder deploys a separate set of contracts per
  community, with an NFT membership, a treasury that only moves by proposal, and an OpenZeppelin Governor. They
  overlap on proposals and votes on Soroban, and on support for Neural Quorum Governance (NQG) weights.
- **Usage is narrow.** On mainnet, Tansu has 10 projects. One of them, the SCF Public Goods Award's Q4 2026 round,
  accounts for 24 of the 25 proposals ever made. All 24 were anonymous, closed on 28 and 29 October 2026, and drew
  28 distinct voters (14 to 22 per proposal). Eight projects have never made a proposal. No mainnet proposal has
  used a public vote, token weights, or an outcome contract. On testnet, 789 of 829 projects are automated test runs;
  the real use there is the SCF Q2 and Q3 rounds (anonymous) and the Stellar Registry (public votes with outcome
  contracts). See §2.
- **"Anonymous" means a secret choice, not a secret voter.** Each ballot is three Pedersen commitments on BLS12-381,
  with the vote and its blinding values encrypted with RSA-OAEP to one project key. The voter's address, weight, and
  turnout are public.
- **The choice is hidden from the public only.** Whoever holds the project's private key can read every ballot at
  any time, including during the vote, and computes the tally. The contract checks the tally against the stored
  commitments, so the key holder can leak votes or refuse to tally, but cannot forge a result.
- **No on-chain proof that a ballot is valid.** The key holder is expected to find and remove malformed ballots.
  Tansu's internal reviews have carried this as a medium finding since May 2026. No third-party audit was found.
- **No reusable ballot component.** The scheme is built into Tansu's DAO contract, with its rules: three options, a
  supermajority with no quorum, at most 1,000 votes, `u32` weights, and no snapshot. Our Governor's counting is not
  pluggable through the vote source.
- **Recommendation.** Don't integrate Tansu into the Governor or the Treasury now. If a Sacco pilot asks for secret
  elections, start with an advisory secret poll backed by Tansu and ratified by a public Governor proposal. Keep a
  native commitment-based counting mode as a later option, after a ballot-validity proof exists and Tansu's licence
  terms are clear. See §8.

## Sources and method

Tansu's repository is [`Consulting-Manao/tansu`](https://github.com/Consulting-Manao/tansu), a GitHub mirror of its
Radicle repository. We read it at commit `88ff213088609873097d12e55af9ef8909d2321d` (2026-12-03). Contract paths below
are relative to that commit, for example
[`contracts/tansu/src/contract_dao.rs`](https://github.com/Consulting-Manao/tansu/blob/88ff213088609873097d12e55af9ef8909d2321d/contracts/tansu/src/contract_dao.rs).

Each claim carries one of these marks:

- **[code]**: verified by reading the contract or dApp source at that commit.
- **[chain]**: read from Tansu's live contracts on 2026-12-04 with read-only simulations and ledger-entry reads through
  public RPC endpoints. No transaction was signed or sent.
- **[repo docs]**: read in Tansu's own documentation, audit notes, or README, not checked against code.
- **[web]**: read on a public web page.
- **[estimate]**: our own reasoning, not measured.

The mainnet contract reports `soroban-sdk` 29.0.1 in its metadata, while the repository head uses 30.0.0 **[chain]**,
**[code]**. The deployed code may therefore differ in detail from the source we read. The contract's metadata names
its Radicle source and a reproducible build image, which would let anyone check this.

We tried to run Tansu's cost tests locally, but that was not permitted in this session, so cost figures are estimates.

Web pages read: [tansu.dev](https://tansu.dev), [app.tansu.dev](https://app.tansu.dev) (the public project list
only), and the SCF Public Goods Award page
["Tansu Integration & SCF Credentials"](https://scf-public-goods-maintenance.github.io/pg-award/tansu-and-scf-credential/).

## 1. Tansu at a glance

| | |
|---|---|
| Purpose | "Decentralized project governance on Stellar" for open-source projects: on-chain commit hashes, a DAO per project, membership badges, and attestations of releases with SBOM and CVE evidence **[repo docs]** `README.md` |
| Who builds it | Consulting Manao GmbH (Austria). The principal maintainer is the GitHub user `tupui` **[repo docs]** `tansu.toml`, **[web]** |
| Funding | SCF awards in rounds 28, 30, and 41 (README badge) **[repo docs]** |
| Maturity | About 1,050 commits since May 2024. The `tansu` crate is version 4.0.0. Release tags run to `v3.0.0` **[code]** |
| Networks | Mainnet `CDXINK2T3P46M4LWK35FVIXXHJ2XHAS4FOVCGVPJ63YV5OVTM24IY5BI` and testnet `CBXKUSLQPVF35FYURR5C42BPYA5UOVDXX2ELKIM2CAJMCI6HXG2BHGZA`, each with an executor contract **[repo docs]** `deployments/`, **[chain]** |
| Contract admin | On mainnet, 2 admins with a threshold of 1 (`get_admins_config`) **[chain]**. Upgrades wait 24 hours, during which another admin can cancel (pre-audit F-01, accepted) **[repo docs]** |
| Licence | BSD 3-Clause for the code, **with a preamble**: "All novel aspects of the DAO and versioning with a smart contract as described in the README.md are not free to use", and Pamphile Roy keeps "all copyright and licensing use" **[code]** `LICENSE`. This is not a standard open-source term |
| Audits | Seven internal "pre-audit" reports (May to November 2026), described as an "independent internal security assessment". No third-party report is in the repository, and we found none on the web **[repo docs]** `Audits/README.md` |
| App | A browser-only dApp that reads RPC, IPFS, and git hosts directly, with no user database. Accepting terms of service is required to use it **[web]** |

## 2. Activity on Tansu

### 2.1 Mainnet **[chain]**

`get_projects` returns 10 projects (page 1 does not exist). For each, we read every proposal page (`get_dao`), the
anonymous-vote configuration, the NQG contract, and each proposal's persistent voter list.

| Project | Maintainers | Anonymous setup | NQG weights | Proposals | Result |
|---|---|---|---|---|---|
| `stellarpgq4` (SCF Public Goods Award, Q4 2026) | 2 | Yes | Yes | 24, all anonymous | 23 Approved, 1 Cancelled |
| `tansu` | 1 | Yes | No | 1, anonymous, closed 30 October 2025 | Cancelled, with no votes besides the proposer's zero-weight abstain |
| `stroopies` | 2 | No | Yes | 0 | |
| `switchlydex` | 1 | Yes | No | 0 | |
| `stellarpg` (parent of `stellarpgq4`) | 1 | No | No | 0 | |
| `javastellarsdk`, `phpstellarsdk`, `iosstellarsdk`, `fluttersdk`, `securityportal` | 1 each | No | No | 0 | |

The Q4 round in detail:

- 24 proposals, one per funded project, all created by the same proposer, with votes closing on 28 and 29 October
  2026. No proposal had outcome contracts, so nothing ran on chain beyond recording the result.
- 28 distinct voters across the round. Each proposal had 14 to 22 voters (20 on average), not counting the
  proposer's automatic zero-weight entry.
- No votes of weight 1 were cast (`DefaultVotes` is 0), which fits NQG weights for invited voters.
- Every ballot has since expired, as designed: ballots are temporary entries that live 14 days past execution. Only
  the voter lists and the aggregate tallies remain.

The SCF page also describes a Q2 2026 round as operational **[web]**. The `stellarpg` project on mainnet has no
proposals: the Q2 and Q3 rounds ran on testnet (§2.2).

Across mainnet, then: 25 proposals in about 13 months, one active DAO, and one batch of decisions per quarter. Tansu
also records commits and attestations, which this survey did not measure.

### 2.2 Testnet

We read every project page and every proposal page of the testnet contract **[chain]**. Voter lists were not read.

- 829 projects, of which 789 have names of automated test runs (`e2e…`, `test…`). 179 projects have proposals, 376
  proposals in all, and 172 of those projects are test runs. Most testnet proposals (280 of 376) closed in November
  and December 2026, which matches test activity rather than use.
- Seven named projects have proposals. Three carry most of the real use:

| Project | Proposals | Vote | Votes closed | Result |
|---|---|---|---|---|
| `stellarpga` (SCF Public Goods Award, Q2 2026) | 17 | Anonymous | 28 April 2026 | 17 Approved |
| `stellarpgq3` (SCF Public Goods Award, Q3 2026) | 19 | Anonymous | 11 August to 23 September 2026 | 18 Approved, 1 Cancelled |
| `stellarregistry` (Stellar Registry) | 24 | Public, each with an outcome contract | 13 June to 3 December 2026 | 10 Approved, 1 Rejected, 3 Cancelled, 1 Vetoed, 9 Active |

- The other named projects (`stellarmembers3`, `stellarmembers4`, `myProject`, and `StellarMail`) have one to four
  proposals each.

This answers where the earlier SCF rounds ran: Q2 and Q3 on testnet, Q4 on mainnet. The Stellar Registry project is
the one sustained use of public votes that run outcome contracts, through Tansu's `registry-tansu-manager`.

### 2.3 Tribe Builder, for context

Tribe Builder runs on testnet only. Release 2 is live at tribes.build, on contracts 0.6.1. It has no mainnet usage to
compare, and our testnet tribes are mostly our own test and demonstration tribes, so a usage comparison is not yet
meaningful.

## 3. Side-by-side comparison

| Aspect | Tansu | Tribe Builder |
|---|---|---|
| Who it is for | Open-source projects, and the SCF award rounds | Communities, savings groups, and Saccos ("tribes") |
| Deployment model | One shared contract for every project. A project is a key inside it, registered for a 5 XLM non-refundable deposit | A Manager deploys a separate Token, Metadata, Governor, and Treasury per tribe, plus chosen modules |
| Membership | An address-level member record with badges per project. No token | A membership NFT (one token, one vote), with optional locked transfers, members-only delegation, and DAO recovery |
| Vote weights | Badges (maintainer-set), a token balance (no snapshot; Tansu calls it advisory), or an NQG contract's `get_voting_power`, read when the ballot is cast | Token checkpoints at the proposal snapshot, or an approved vote source such as our per-tribe NQG adapter, also checkpointed |
| Proposals | Anyone may propose for a 5 XLM deposit, returned on execute or veto | Members at or above the proposal threshold. No deposit |
| Choices | Approve, reject, abstain | For, against, abstain |
| Result rule | A choice must exceed the other two combined. No quorum | OpenZeppelin majority, with a quorum of up to 50% of voting supply, fixed at proposal time |
| Voting window | 1 to 30 days | Voting delay, period, and queue delay each 5 minutes to 30 days |
| Execution | A maintainer executes after the vote and a delay (24 hours by default), or early once enough maintainers voted. Up to three outcome calls, run by a separate executor contract without Tansu's authority | Anyone queues a passed proposal and, after the queue delay, anyone executes it through the Treasury, which dispatches every action in order |
| Treasury | None. Tansu holds only deposits | Every tribe has one. Funds move only by an executed proposal |
| Moderation | Any one maintainer can remove a vote, veto, revoke, or mark conflicts of interest | None by design: no role stands above the members' vote |
| Secret ballots | Yes: a secret choice from the public, visible to the key holder (§4) | No. Votes are public, tied to pseudonymous addresses |
| Who can change the rules | Maintainers alone (governance settings, keys, maintainer list) | Only an executed proposal (the Treasury is every contract's admin after launch) |
| Upgrades | Contract admins (2 admins, threshold 1 on mainnet) with a 24-hour delay | Each tribe adopts a new implementation from the Manager's registry by proposal |
| Storage | Ballots are temporary entries, deleted 14 days after execution | Persistent state, kept alive by a renewal sweep the app runs |
| Indexing | None. The dApp reads RPC and IPFS directly | Goldsky into PostgreSQL, read by the app through Prisma |
| Other features | Commit records, release attestations, SBOM and CVE evidence, Git identity binding, sub-projects | Auctions, a marketplace, claim lists, assurance launches, NQG tribes, white-label sites |
| Networks | Mainnet and testnet | Testnet |
| Licence | BSD 3-Clause with a reserved-rights preamble | MIT |
| Security review | Internal pre-audits only | Internal review of contracts 0.6.0, fixed in 0.6.1. An external audit package is prepared (`docs/audit`) |

What this means for us:

- Tansu's trust model puts maintainers in charge: they moderate votes, execute results, and hold the decryption key.
  Ours puts no one above the members' vote. For secret ballots, that difference matters more than the cryptography.
- Both products read NQG scores for SCF-style weighting. Our adapter snapshots scores by epoch; Tansu reads them live
  and asks operators to keep votes within the membership contract's power hold.
- Tansu's anonymous votes are in real use, but at a small scale: one DAO, 28 voters, and a single trusted operator.

## 4. How anonymous voting works

### 4.1 The cryptography **[code]**

- **Generators.** `anonymous_voting_setup` derives two BLS12-381 G1 points with `hash_to_g1`: `g` from
  `"VOTE_GENERATOR"` and `h` from `"SEED_GENERATOR"`, each with its own domain tag. It stores them with the project's
  RSA public key in `AnonymousVoteConfig` (`contract_dao.rs:46-84`, `types.rs:136`).
- **Ballot.** The voter's client picks a choice as a vector `[approve, reject, abstain]`, such as `[1, 0, 0]`, and a
  random seed `r_i` for each entry (384 random bits reduced modulo the group order,
  `dapp/src/utils/anonymousVoting.ts:28`). It computes three Pedersen commitments `C_i = g·v_i + h·r_i` in the browser
  with `@noble/curves`.
- **Encryption.** Each `v_i` and `r_i` is encrypted separately with RSA-OAEP (2048-bit, SHA-256) to the project's
  public key. The plaintext is prefixed with `voter:project:proposal`, which binds it to that ballot
  (`dapp/src/utils/crypto.ts`, `anonymousVoting.ts:110-125`).
- **On chain.** `vote` stores `AnonymousVote { address, weight, encrypted_seeds[3], encrypted_votes[3], commitments[3] }`
  (`types.rs:117`). It checks that there are three commitments, each in the G1 subgroup, and that each ciphertext is at
  most 1,024 characters (`contract_dao.rs:775-797`). It then adds `weight·C_i` to a persistent aggregate for the
  proposal (`update_proposal_tallies`, `contract_dao.rs:1544`).
- **Tally.** After the vote, the key holder decrypts every ballot off chain, rejects any that are not one-hot or that
  do not match their commitments, and sums `T_i = Σ w·v_i` and `S_i = Σ w·r_i mod q`
  (`anonymousVoting.ts:127-220`). `execute(maintainer, project, id, Some(tallies), Some(seeds))` recomputes
  `g·T_i + h·S_i` and compares it with the stored aggregate (`proof_from_aggregates`, `contract_dao.rs:1625`). If
  they match, the result stands.

This is commit-and-open of a homomorphic sum. It is **not** a zero-knowledge proof system, and Tansu's docs say so
**[repo docs]** `website/docs/developers/governance.mdx`.

### 4.2 What stays secret, and from whom

| Item | Public | Key holder |
|---|---|---|
| Who voted | Visible (`Voters` list, `VoteCast` event, ballot key) **[code]**, **[chain]** | Visible |
| Weight of each ballot | Visible (`AnonymousVote.weight`) **[code]** | Visible |
| Each choice | Hidden (commitment, ciphertext) | **Visible at any time**, during the vote too |
| Running tally | Hidden | Visible |
| Final weighted tally | Revealed by `execute` | Computes it |
| Vote comments | Public under the voter's address, on anonymous votes too **[repo docs]** | Visible |

The SCF award page says pilots "vote without revealing identity using a single address" **[web]**. The contract
does not hide the voter: the address is the ballot's key, and we read the Q4 round's voter lists in the clear
**[chain]**. The same page says "space owners can inspect votes", which matches the key-holder column.

Receipts: the dApp offers a vote receipt (`VoteReceiptView.tsx`, `VoteReceiptPdf.tsx`) **[code]**. A voter who keeps
their seeds can prove how they voted to someone else, so the scheme does not resist vote buying or coercion.

### 4.3 When and how the tally is revealed **[code]**

- Any project maintainer can call `execute` once `voting_ends_at` plus the execution delay (24 hours by default) has
  passed. It can run earlier once the project's attestation threshold of maintainers have voted
  (`contract_dao.rs:930-960`).
- The tallies must come from the key holder, so in practice the maintainer who executes holds the key or works with
  whoever does.
- Ballots expire 14 days after the earliest execution time (`BALLOT_GRACE`). The aggregate is persistent, but the
  tally is decrypted from the ballots, so an anonymous proposal must be tallied before they expire.
- The result rule is the supermajority in §3 (`tallies_to_result`, `contract_dao.rs:1718`).

### 4.4 Trust assumptions

- **One RSA key per project**, generated in a maintainer's browser and downloaded. One key serves every proposal
  **[code]** `AnonymousKeySetup.tsx`, `types.rs:136`. If it leaks, every past and future ballot of the project can be
  read. If it is lost, open anonymous proposals cannot be tallied and can only be vetoed or revoked **[repo docs]**.
- **Any one maintainer** can call `anonymous_voting_setup` and replace the key, even during an open vote, which splits
  the ballots across two keys (pre-audit L-12, "Not changed: documented") **[code]**, **[repo docs]**.
- **Ballot validity is checked off chain.** A voter can commit to `[2, 0, 0]` or a very large value. The aggregate
  check still passes, because it only opens the sum, and a very large value can make the proposal impossible to
  execute. The answer is for the key holder to inspect ballots and call `remove_vote` (pre-audit M-09 and F-01, open
  since May 2026; Tansu's docs list a "range or one-hot proof per ballot" as roadmap) **[code]**, **[repo docs]**.
- **Maintainers moderate alone.** Any one maintainer can remove a vote, veto, or mark conflicts of interest **[code]**.
  On an anonymous vote, the maintainer removes a ballot after reading it.
- Tansu's docs suggest threshold cryptography and time-lock encryption as best practice or future work. Neither
  exists in the code **[repo docs]**.

### 4.5 Costs

| Action | On-chain work | Estimate |
|---|---|---|
| Create an anonymous proposal | Builds the proposer's zero-weight abstain commitments (3 scalar multiplications); writes the proposal, tallies, and voter list | Low tens of millions of instructions **[estimate]**, plus the 5 XLM deposit **[code]** |
| Cast an anonymous vote | 3 subgroup checks, 3 G1 scalar multiplications, 3 additions; writes a ballot of about 2.4 KB (6 RSA ciphertexts of about 344 base64 characters, plus 3 × 96-byte points) and rewrites the voter list | Roughly 15 to 25 million of the 400 million instruction limit **[estimate]**. Tansu's docs quote about 0.04 XLM of rent per ballot on a 7-day vote **[repo docs]**. The voter list is one entry of up to 44 KB at 1,000 voters, rewritten by each vote, so later votes pay more write fees **[code]** |
| Tally (`execute`) | 6 scalar multiplications and 3 additions against the stored aggregate, whatever the number of voters | Constant, low tens of millions of instructions **[estimate]** |
| `proof` (sums the ballots one by one) | 3 multiplications per ballot | The dApp notes it "stops at about 37 ballots" in one transaction **[code]** `anonymousVoting.ts:7-9`. `execute` does not use it |

The 37-ballot figure implies about 10 million instructions for three scalar multiplications and additions, which is
where the vote estimate comes from.

### 4.6 Limits **[code]**

- At most **1,000 votes** per proposal, and at most 500 of them with weight 1.
- **Three options only.** No multi-candidate or ranked ballots.
- Weight is a `u32`, chosen by the voter up to their maximum, read when the ballot is cast, with no snapshot.
- Voting periods from 1 day (configurable per project) to 30 days.

## 5. Interfaces

Contract entry points **[code]** (`contracts/tansu/src/lib.rs`, `contract_dao.rs`):

```
anonymous_voting_setup(maintainer, project_key, public_key: String)
get_anonymous_voting_config(project_key) -> AnonymousVoteConfig
create_proposal(proposer, project_key, title, ipfs, voting_ends_at, public_voting: bool,
                token_contract: Option<Address>, outcome_contracts: Option<Vec<OutcomeContract>>) -> u32
vote(voter, project_key, proposal_id, vote: Vote::AnonymousVote(..), ipfs: Option<String>)
execute(maintainer, project_key, proposal_id, tallies: Option<Vec<u128>>, seeds: Option<Vec<U256>>) -> ProposalStatus
proof(project_key, proposal_id, tallies, seeds) -> bool          // read; sums the live ballots
build_commitments_from_votes(project_key, votes, seeds)          // reference only: calling it, even in simulation, reveals the vote
remove_vote / veto / revoke_proposal / add_conflict_of_interest  // maintainer moderation
get_projects / get_dao / get_proposal / get_vote_comment         // reads
```

A project key is the keccak-256 hash of the project's name. A project must first be registered (`register`, 5 XLM,
not refunded) with its maintainers.

Tools **[code]**: TypeScript bindings in `dapp/packages/tansu` (private, version 0.0.0, not published), the dApp's
ballot code in `dapp/src/utils/anonymousVoting.ts`, and `tools/tally.py` for tallying a round with a key file.

**Can a contract call it?**

- `vote` uses `voter.require_auth()`, so a contract address can vote, but a contract cannot keep a secret. Real
  voters must sign from their own wallets.
- `execute` uses maintainer auth, and a contract can be a maintainer. Tansu's `registry-tansu-manager` does this, but
  it passes no tallies and so cannot run an anonymous proposal (pre-audit 2026-11-10) **[code]**. A purpose-built
  maintainer contract that accepts `(tallies, seeds)` from anyone and forwards them would work, because `execute`
  checks them against the commitments.
- Outcomes run through `tansu-executor`, which calls `target.execute_fn(args)` with its own authority, which is worth
  nothing **[code]**. A Tansu result therefore cannot move our Treasury's funds directly. The target must accept the
  call without auth, or a manager contract must pre-authorise it.
- Any contract can read a result with `get_proposal(project_key, id).status`.

## 6. Fit with Tribe Builder

### 6.1 How our Governor counts

Our Governor is the OpenZeppelin Stellar Governor. `cast_vote` reads the voter's weight from the vote source at the
proposal snapshot and calls OpenZeppelin's `governor::count_vote` with a public `vote_type`
(`contracts/governor/src/contract.rs:1202`). Execution goes through `treasury.execute`, which calls `Governor.consume`.
The vote source interface ([`governance-adapter.md`](../designs/governance-adapter.md) §1) supplies **weights only**.
Counting is not pluggable, so there is no place where a vote source could accept a hidden ballot. A secret ballot
inside the Governor means a new Governor implementation, not a new vote source.

### 6.2 Where secret ballots matter for tribes

- **Sacco elections** (board and committees) at the AGM are the clearest need. Our planned `election` module has
  candidates per seat. Tansu offers three options per proposal, so an election becomes one proposal per candidate:
  the clumsy option B in `sacco-tribes.md`.
- **Sacco loans** are approved by `m` of `n` committee signatures within policy, not by member votes
  (`sacco-tribes.md`, "Loans"). Secret ballots do not apply.
- **Savings circles** vote on every loan as a full DAO vote (CEO-4). A secret ballot could reduce social pressure,
  but in a group of 10 to 30 people with public voter lists and weights, the tally alone often shows how people
  voted.

The key holder sees every ballot during the vote. If a Sacco's officers hold the key, the people standing for
election can read the votes. The key would need to sit with someone outside the contest, such as an election
officer or the auditor, and the Sacco would need to accept that.

### 6.3 Weighted votes and secrecy

Weights work with Tansu's scheme, because the commitments add up. Two caveats:

- Each ballot's weight is public. With one membership, one vote, every ballot has weight 1, which reveals only
  turnout. With NQG scores, an unusual weight can identify a voter, and a large weight can dominate a visible tally.
- Tansu reads weight when the ballot is cast, with no snapshot. To keep our semantics, a tribe would need a small
  **weight shim**: a contract with `get_voting_power(user) -> u32` that returns the tribe's Token or NQG adapter votes
  at a fixed snapshot ledger, scaled to `u32`, set as the Tansu project's NQG contract.

One member, one vote is the safer default for Sacco elections, and it matches cooperative practice.

### 6.4 Integration shapes

#### (a) A separate Tansu vote whose result is relayed

A tribe gets a Tansu project. Its only maintainer is a small **tally relay** contract that we write and the tribe's
Treasury administers. A weight shim (§6.3) is the project's NQG contract. The election runs as an anonymous Tansu
proposal. A named key holder decrypts and tallies, and anyone submits `(tallies, seeds)` to the relay, which calls
`execute`. The result reaches us in one of two ways:

1. The relay records the result, and our `election` module or a Governor proposal reads it with `get_proposal`.
2. The Tansu proposal's outcome calls our `election` module's `record_result`, which accepts calls only through the
   relay (pre-authorised by the relay, as `registry-tansu-manager` does).

- **Effort:** medium to large. Two new contracts (relay and shim), an `election` adapter, key-holder tooling in the
  app, 5 XLM per tribe and per proposal, and renewal of the Tansu state we depend on.
- **Risks:** a dependency on a contract we don't control, which Tansu's admins can upgrade. Tansu's rules apply:
  supermajority without quorum, three options, 1,000 votes, `u32` weights, and no snapshot. The ballot-validity gap
  remains. The relay must be the only maintainer, or Tansu maintainers could veto or remove votes. The licence
  preamble is unclear.

#### (b) A Governor counting mode or vote source backed by Tansu

A vote source cannot do it (§6.1). The real option is a **new Governor implementation** with a commitment-based
counting mode: `cast_secret_vote` stores commitments and ciphertexts, keeps a weighted aggregate as Tansu does, and
`queue` accepts `(tallies, seeds)` and checks them before applying our quorum and majority rules. This reuses Tansu's
idea, not its contract.

- **Effort:** large. A Governor release through the Manager, a storage-layout change, an audit of new cryptographic
  code, a key ceremony in the app, indexer changes, and an upgrade path for existing tribes.
- **Risks:** the same off-chain validity gap, unless we add a one-hot proof (a disjunctive proof per ballot and a sum
  proof: more cryptography and more instructions). A key holder who sees every ballot sits badly with our promise
  that no role stands above the members' vote. The licence preamble may cover this design.
- **Benefit:** our quorum, snapshot, queue delay, and Treasury path stay as they are, with no third-party dependency.

#### (c) An advisory secret poll in the app

The secret vote has no on-chain power. The members ratify the result with a normal public Governor proposal, or the
officers record it in the `election` module by signature.

- **(c1) Off chain:** our server collects encrypted ballots. Little effort, but members must trust us to tally and
  store them, which conflicts with our custody stance. Not recommended.
- **(c2) On Tansu, advisory:** the app creates an anonymous proposal on a Tansu project for the tribe, with no outcome
  contracts, and shows the verified result. Members vote from their own wallets through our app, using the Tansu
  bindings. The key holder is a named election officer.
- **Effort (c2):** small to medium. No contract changes on our side; app screens for the poll, the vote, and the
  key holder's tally; one Tansu project registration per tribe.
- **Risks (c2):** the same trust model as (a), but nothing on our side depends on it, so a failure costs a re-run,
  not funds. We have not tested whether passkey smart wallets can sign Tansu `vote` calls.

### 6.5 Indexer and app

- **Indexer (`packages/goldsky`).** The pipelines decode only our own contracts' events today. Any Tansu shape means
  adding Tansu's contract ID and decoding `ProposalCreated`, `VoteCast`, `VoteRemoved`, `ProposalExecuted`, and
  `ProposalVetoed` (`contracts/tansu/src/events.rs`), filtered to our tribes' project keys. Ballot contents are not
  needed and should not be stored. The activity feed would show that a member voted, without the choice, and the
  result once tallied.
- **App.** Commitment building and RSA encryption in the browser (`@noble/curves`, Web Crypto), a key-holder flow
  (generate, back up, and use the key to tally), and plain copy saying that the voter, their weight, their turnout,
  and any comment are public. Shape (b) would also change the vote panel, proposal states, and the Governor bindings.

## 7. What we could learn from Tansu

These do not depend on adopting its anonymous votes:

- **Temporary ballots.** Tansu stores ballots as temporary entries and keeps only aggregates, which keeps votes cheap.
  We keep OpenZeppelin's persistent `HasVoted` records, which our renewal sweep then has to manage.
- **Conflicts of interest.** A per-proposal list of addresses that may not vote. Sacco loan rules already need this
  for committee members who are borrowers or guarantors.
- **Reproducible build metadata.** Tansu's mainnet contract carries its source repository, source hash, and build
  image in its metadata. Our [reproducible builds](../REPRODUCIBLE_BUILDS.md) guide covers the same ground; carrying
  the same metadata would let anyone check a deployed tribe's code.

## 8. Recommendation

1. **Don't integrate Tansu into the Governor or the Treasury now.** Its anonymous votes hide choices from the public
   but not from the key holder, have no on-chain ballot-validity check, are reviewed only internally, and run today
   in one mainnet DAO with 28 voters. That is acceptable for an advisory or community vote, not yet for votes that move a
   tribe's money.
2. **Describe the option to the Sacco pilot plainly:** a ballot can be hidden from other members, but one named
   election officer can see it. Ask whether that meets their need before building anything.
3. **If it does, build shape (c2)** for elections only: an advisory Tansu poll in the app, ratified by a public
   proposal or by officer signatures in the `election` module. It is the smallest step that tests real demand.
4. **Revisit (b) later**, as a native counting mode, once a one-hot proof exists (in Tansu or elsewhere), the licence
   is clear, and a pilot has shown that secret ballots get used.
5. **Don't pursue (a)** unless the Tansu team commits to the interface we would depend on. It carries most of (b)'s
   effort and adds a third-party dependency.

## 9. Questions for the Tansu team

1. **Licence.** What do "novel aspects of the DAO … are not free to use" cover? Would a tribe using Tansu's contract,
   or our own Governor using the same commitment scheme, need a licence?
2. **Voter anonymity.** The SCF page says pilots vote "without revealing identity", but the contract stores the
   address. Is a hidden voter planned (for example nullifiers or a relayer), or does "anonymous" mean "secret
   choice"?
3. **Ballot validity.** What is the plan and timeline for the one-hot or range proof (M-09, F-01)? Which proof system,
   and at what instruction cost per ballot?
4. **Key custody.** Is threshold decryption (several key holders) or a per-proposal key planned? Can
   `anonymous_voting_setup` be locked while an anonymous vote is open (L-12)?
5. **Contract maintainers.** Would a relay contract as a project's only maintainer be supported for anonymous votes,
   given that `registry-tansu-manager::trigger` cannot pass tallies today?
6. **Snapshots.** Could `create_proposal` take a snapshot ledger that is passed to the weight contract, instead of
   reading weight when the ballot is cast?
7. **More options.** Is a multi-option ballot (one commitment per candidate) planned for elections?
8. **Quorum.** Is a per-project quorum planned, or is the supermajority rule fixed?
9. **Upgrades and stability.** The mainnet contract has 2 admins with a threshold of 1. Is a higher threshold
   planned, and how stable will the `vote` and `execute` interfaces be?
10. **Deployed source.** Which commit is the mainnet contract built from? Its metadata reports `soroban-sdk` 29.0.1,
    and the repository head uses 30.0.0.
11. **Audit.** Is a third-party audit planned, for example through the Soroban Audit Bank, and will it cover the
    anonymous-vote path and the dApp's ballot code?
12. **Real-world numbers.** What did votes and tallies cost on mainnet in the Q4 round, and how did the key holder
    handle malformed ballots, if any?
13. **Wallets.** Have anonymous votes been cast from passkey smart wallets (contract accounts)?
