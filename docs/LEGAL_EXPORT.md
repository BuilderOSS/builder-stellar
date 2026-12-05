# Legal entity export

**Manage → Legal entity export** (`/dao/<tribe>/admin/legal`) collects what a DAO legal-wrapper provider asks for at intake. It supports two providers:

- **MIDAO**, which registers Marshall Islands DAO LLCs;
- **DAObox**, which designs and forms legal wrappers in several places, including Marshall Islands DAO LLCs.

The page exports two files:

- `<legal-name>-<provider>-<date>.json`: the machine-readable bundle (`$schema: https://tribes.build/schemas/legal-export/v3`).
- `<legal-name>-<provider>-<date>.md`: the same content as a readable summary.

This is the legal wrapper wizard: it exports a bundle and files nothing itself.

## What it is not

The export **assists** legal set-up. It does **not** replace independent legal advice. It doesn't form an entity, file anything, or talk to a provider. Tribe Builder isn't a law firm, a registered agent, or a party to any registration. Formation, KYC, the operating agreement, and tax treatment are between the tribe, its lawyers, and the provider. The page says this before the first step, and both files repeat it at the top.

Nothing is sent anywhere. The bundle is built in the browser from public data and the founders' answers, then downloaded to the device. The founders decide who receives it.

## One exporter, two providers

Neither provider publishes an API, an import format, a schema, or an intake form we could fill in directly (see [What the providers publish](#what-the-providers-publish-read-2026-12-04)). MIDAO's portal asks its own questions after login. DAObox starts with a call, then a proposal and a DAO vote. So the bundle follows the providers' published **forms**:

- **MIDAO:** the Certificate of Formation, the operating agreement template, the BOIR (Form 2), Form 1, and the annual filing (Form 4).
- **DAObox:** its DAO formation checklist.

There is one exporter and one schema. The founders choose the provider in the first step, because three things differ:

- **Legal form.** MIDAO forms only Marshall Islands DAO LLCs. DAObox also forms a Wyoming DUNA, a Cayman foundation company, a Swiss association, and others. Outside the Marshall Islands, the "DAO LLC" name rule, the non-profit or for-profit choice, the management type, and the DAO LLC filings don't apply.
- **Identity checks.** MIDAO's test is who *owns* 25% or more of the governance rights, sorted into categories A, B and C. DAObox asks everyone with 25% or more of the *voting power*, and every manager.
- **What else they ask.** DAObox's checklist asks where authority lives, what treasury controls exist, the emergency path, counterparties, and maintenance.

A Marshall Islands DAO LLC files MIDAO's forms whoever prepares them: MIDAO's Certificate of Formation template names MIDAO Directory Services as the registered agent. A DAObox bundle for that legal form therefore includes the same `daoLlcFiling` block.

## What the providers publish (read 2026-12-04)

How it was read: `docs.midao.org` has no `llms.txt` (`midao.org/llms.txt` covers only the marketing site), so all 48 pages in its sitemap were read, with the forms they link. `docs.daobox.io` has `llms.txt` and `llms-full.txt`; both were read, with every page in `daobox.io/sitemap.xml`.

The user docs carry the reader-facing version of this: [Legal entities](../apps/docs/content/concepts/legal-entities.mdx) compares the providers, and [Legal entity export](../apps/docs/content/guides/legal/export.mdx) walks through the page.

### MIDAO

| Topic | What the docs say | Source |
|---|---|---|
| Process | Service agreement and payment, then the onboarding portal, the operating agreement, KYC/KYB with the BOIR, and three formation documents: the FIBL application, the Certificate of Formation, and Form 1. MIDAO then files with the Registrar. 21 to 28 days. | [Registration process](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/registration-process) |
| Name | Ends in "DAO LLC". The space before "DAO LLC" is optional. A name can be reserved for 6 months. A trading name (DBA) is allowed. | [Naming](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/naming-your-dao-llc-and-dba-doing-business-as) |
| Certificate of Formation | Registered agent and office are fixed (MIDAO Directory Services). Exhibit A has three columns: "Smart Contract Type (Token, Treasury, Governance, etc…)", "Blockchain (Ethereum, Solana, etc…)", and "Address / Digital Ledger Identifier". A changed contract needs an updated Exhibit A. | [For-profit template](https://docs.midao.org/docs-assets/For-Profit%20DAO%20LLC%20Certificate%20of%20Formation%20Template.docx); DAO Regulations 2024 §12(1)(f) |
| Operating agreement | Placeholders for name, status, "[algorithmically or member]-managed", official online venues, purpose, the membership token (minimum, ticker, address, blockchain), voting weight, and the Voting Smart Contract. Exhibit A lists members by rule; Exhibit B lists initial contributions. The agreement prevails over the code. | [Operating agreements](https://docs.midao.org/dao-llc-structuring/dao-llc-operating-agreements-and-amendments) |
| Management | The DAO Act presumes member-managed unless the certificate says otherwise. | DAO Act §104(5), §108 |
| KYC and BOIR | Categories A (owns 25% or more), B (every manager), C (one member). SumSub runs the checks: liveness, passport, proof of address. The BOIR asks for name, date of birth, residential address, passport, each wallet's address and blockchain, share of membership interest, and category. The BOIR form says "more than 25%"; the guidance says "25% or more". | [KYC/KYB and beneficial ownership](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/kyc-kyb-and-beneficial-ownership-reporting) |
| Form 1 | The Representative Agent's name, mailing address, telephone, email, and the DAO LLC's official name. | [Form 1](https://docs.midao.org/docs-assets/Form%201%20Consent%20to%20Act%20as%20Representative%20Agent.pdf) |
| Annual filing | Due 31 January through the portal: fee, BOIR, the operating agreement if amended, Form 1 if changed, and Form 4, whose item 7 is the smart contract list. A for-profit reports gross revenue. | [Annual filings](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/annual-filings) |
| Tax | Non-profit: no tax. For-profit: MIDAO tells clients to confirm the rate, because the Net Profit Tax Act 2025 changes Marshall Islands tax from 1 October 2026. | [Non-profit vs for-profit](https://docs.midao.org/dao-llc-structuring/non-profit-vs.-for-profit), [MIDAO blog](https://www.midao.org/blog-posts/on-chain-governance-with-legal-recognition-how-it-works) |
| Chains | Written by name. Stellar and Soroban aren't mentioned. Payments in USDC on Solana and several EVM chains; other chains on request. | [Payment methods](https://docs.midao.org/midao-pricing-and-services/pricing-cost-comparison-and-payments/payment-methods) |
| Machine-readable intake | None. No API, schema, or upload format. The portal's questions are behind a login. | |

### DAObox

| Topic | What the docs say | Source |
|---|---|---|
| What it is | A "DAO agency" for legal structuring, governance, and compliance. Not a law firm. | [Overview](https://docs.daobox.io/overview/welcome-to-daobox-dao-legal-wrappers-and-governance-solutions) |
| Legal forms | Marshall Islands DAO LLC, Wyoming DUNA, Cayman foundation company, Swiss foundation, Swiss association, Wyoming DAO LLC, ADGM DLT Foundation, and others on request. Its Harmony framework prefers a Marshall Islands DAO LLC for a DAO with no US connection. | [Home](https://daobox.io/), [Harmony](https://harmony.daobox.io/) |
| Process | Discussion in the DAO, a DAObox proposal the DAO votes on, the budget sent, then design, formation, and appointing management. | [Marshall Islands DAO LLC guide](https://docs.daobox.io/educational/marshall-islands-dao-llc-as-a-dao-legal-wrapper-comprehensive-guide) |
| KYC | Directors, officers, and anyone with 25% or more of the voting power; at least one person always. For a DAO LLC: every member with 25% or more of the tokens or rights, and every managing member. DAObox can be the manager itself. | [FAQ](https://daobox.io/faq), [DAO LLC page](https://daobox.io/legal-wrapper/mashall-dao-llc) |
| Formation checklist | Operating model; governance authority chain; treasury and property controls; counterparty readiness; long-term maintenance. | [Formation guide](https://daobox.io/blog/dao-formation-2026-2027-legal-wrapper-guide-how-to-choose-the-right-legal-setup) |
| Chains | No chain is named except in passing. Stellar and non-EVM chains aren't mentioned. | |
| Machine-readable intake | None. The only form is a contact form (name, email, message). `docs.daobox.io/~gitbook/mcp` is a docs search server, not an intake. | |

### How to re-check

Run this before each schema version, and when a provider says its process changed:

1. Try `llms.txt` and `llms-full.txt` on each docs host first (`docs.midao.org`, `docs.daobox.io`). If they are missing, read the docs host's `sitemap.xml` page by page.
2. Open the forms the docs link: MIDAO's Certificate of Formation templates, operating agreement template, BOIR, Form 1, and Form 4.
3. Note each page's "last updated" date, and compare the rules above with `bundle.ts`: the name rule, the KYC thresholds and their basis, the Exhibit A columns, the operating agreement placeholders, and the checklist headings.
4. Update the tables here, the [Legal entities](../apps/docs/content/concepts/legal-entities.mdx) page, and the source links in `MIDAO_SOURCES` and `DAOBOX_SOURCES`. Bump the schema version if a field's meaning changes.

## The flow

1. **Entity:**
   - **who will receive it:** MIDAO or DAObox. For DAObox, the founders also choose a **legal form**: Marshall Islands DAO LLC (the default), Wyoming DUNA, Cayman Islands foundation company, Swiss association, or not decided yet;
   - **the proposed legal name**, prefilled from the tribe name. For a Marshall Islands DAO LLC it must end with "DAO LLC" ([MIDAO's naming rule](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/naming-your-dao-llc-and-dba-doing-business-as)). The optional space is the one *before* "DAO LLC": "MIDAO LLC" and "MI DAO LLC" are both valid, and "DAOLLC" is not. Other legal forms only need a name;
   - **a trading name**;
   - **for a DAO LLC only:**
     - **non-profit, for-profit, or not decided yet.** This can't be converted later ([non-profit vs for-profit](https://docs.midao.org/dao-llc-structuring/non-profit-vs.-for-profit)), and the page says so. A non-profit picks its kind of good works (charitable, educational, scientific, religious, or other good works). A for-profit can describe how profits are shared and say whether any members are US persons (the IRS Form 8832 election MIDAO mentions);
     - **the management type:** algorithmically managed (the default) or member-managed. The DAO Act presumes member-managed unless the certificate says otherwise, and MIDAO's operating agreement template has an article for each;
   - **the purpose**, prefilled from the tribe description;
   - **under "More for the provider"** (optional): an estimate of treasury plus funding in US dollars, which both providers use to price a DAO LLC, and other initial contributions, one per line;
   - **for DAObox only, under "For DAObox's formation checklist"** (optional): what the entity is for, the emergency path, and who it will deal with.
2. **People:**
   - a contact (name required; email and role optional);
   - optional managers (name, role and Stellar address);
   - for a DAO LLC, an optional Representative Agent (Form 1);
   - notes for the provider.
3. **Review:** who the provider would ask to verify, under that provider's rule, and what is taken from the chain.
4. **Export:** a preview of the summary and the two downloads.

The answers live only in the page's memory and are gone on reload. This is deliberate, because they include contact details.

## Where each part comes from

| Bundle section | Source |
|---|---|
| `recipient`, `entity`, `contact`, `fees`, `notes` | The founders' answers |
| `tribe` | The tribe config: name, public URL, status (setup or live), and links from the verified profile |
| `blockchain` | The network: "Stellar" on the public network, "Stellar Testnet" on testnet. MIDAO writes chains by name |
| `membership` | The token's name and symbol; minted and voting supply and member count from the index (the `token.inventory`, `token.supply`, and `token.members` views, through `/api/dao/<id>/tokens` and `/members`); the token settings in force (transfers locked, members-only delegation, recovery); and which issuance modules exist |
| `governance` | `useGovernorSettings`: voting delay, voting period, proposal threshold, quorum, and the safety (queue) delay |
| `smartContracts` | Every module address in the tribe config, with its Exhibit A type, its blockchain and stellar.expert links, marked `live` or `deployed, not yet live` while the tribe is in setup |
| `treasury` | The Treasury address and its SAC balances, read live from RPC |
| `initialContributions` | The Treasury address, plus the founders' other contributions |
| `beneficialOwnership` | The top 25 holders by tokens owned and the top 25 by voting power (`/api/dao/<id>/members?by=tokens` and `by=votes`), merged |
| `daoLlcFiling` | Marshall Islands DAO LLC only. The above, arranged as MIDAO's forms ask (see below) |
| `formationChecklist` | DAObox only. DAObox's checklist, answered from the chain and the founders (see below) |
| `sources` | The provider page behind each rule, as `{ topic, url }` |

When a part fails to load, the Review step says so, and the bundle marks it `null` or "could not be read" rather than leaving it out.

## Marshall Islands DAO LLC filings (`daoLlcFiling`)

These fields are ready to copy into the documents MIDAO prepares.

- **`certificateOfFormationExhibitA`.** One row per contract, using the template's columns: "Smart Contract Type", "Blockchain", and "Address / Digital Ledger Identifier". The Treasury is included, because the DAO Regulations 2024 §12(1)(f) ask for the contracts that hold the treasury. Item 7 of the annual filing (Form 4) asks for the same list. A tribe's contracts upgrade in place and keep their address, so the note asks the registrar whether an upgrade needs an amended Exhibit A.
- **`operatingAgreement`.** The template's placeholders:
  - the four template choices;
  - name, status, management type, and purpose;
  - the official online venues (the tribe page and profile links);
  - membership: at least one token, with the ticker and the Voting Token Smart Contract's address and blockchain. Members are defined by that rule, not named, as MIDAO's [members page](https://docs.midao.org/dao-llc-structuring/members-membership-interests-managing-members) asks;
  - the voting weight;
  - the Voting Smart Contract (the Governor);
  - the voting process, in one paragraph, for a member-managed agreement or a governance exhibit;
  - Exhibit B, the initial contributions.
- **`beneficialOwnerReport`.** The BOIR columns this export fills (wallet addresses with their blockchain, share of membership interest, category), and those each person gives the registrar during KYC: name, date of birth, residential address, and passport. The export never collects identity details.
- **`representativeAgentForm`.** What Form 1 asks for. The agent fills it in directly.
- **`annualFiling`.** Due 31 January, and what it repeats.

## DAObox's formation checklist (`formationChecklist`)

DAObox's [formation checklist](https://daobox.io/blog/dao-formation-2026-2027-legal-wrapper-guide-how-to-choose-the-right-legal-setup) has five parts. The bundle answers each one:

- **Operating model.** What the entity is for, chosen by the founders.
- **Governance authority.** Decisions are proposals on the Governor. The Treasury executes them after the safety delay. Listed managers act off chain. Authority lives in a passed and executed proposal.
- **Treasury and controls.** The Treasury address and balances. Funds move only by an executed proposal, after the safety delay. There is no multisig or admin key over the Treasury after launch (see [Safety and security](../apps/docs/content/concepts/safety-and-security.mdx)). The emergency path comes from the founders.
- **Counterparties.** From the founders.
- **Maintenance.** Records are on chain. Storage renewal can be done by anyone.

It also notes that DAObox usually starts once the DAO approves the engagement and budget by vote, which a tribe does with a proposal.

## Beneficial ownership

MIDAO's published guidance ([KYC/KYB and beneficial ownership reporting](https://docs.midao.org/rmi-dao-llc-registration-and-compliance/kyc-kyb-and-beneficial-ownership-reporting)) sorts the people who must verify into three categories:

- **A:** anyone who *owns* 25% or more of the governance rights. These are beneficial owners.
- **B:** if no one is in A, every manager. These are also beneficial owners.
- **C:** if no one is in A or B, any member. MIDAO does not treat a category C member as a beneficial owner, but they are still reported and complete KYC.

The guidance and the DAO Act say "25% or more", while the BOIR form says "more than 25%". The export lists 25% or more, which covers both, and says so in `thresholdNote`.

DAObox's [FAQ](https://daobox.io/faq) asks for KYC from everyone with 25% or more of the voting power, and from every manager or director. At least one person always completes it, and DAObox can act as the manager itself. For a DAObox bundle, `explanation` gives this rule. The category is still filled in for a Marshall Islands DAO LLC, because its BOIR has a category column.

The export measures ownership as **membership tokens owned, of all tokens minted** (`BENEFICIAL_OWNER_BPS = 2500`; shares are rounded down). Voting power, which includes delegation, is reported beside it:

- `owners`: accounts or contracts owning 25% or more. These decide MIDAO's category.
- `votingPowerAtOrAboveThreshold`: delegates with 25% or more of the votes who don't own that much. MIDAO's registrar can weigh them, and DAObox counts them.
- `heldByTribeContracts`: tokens in the tribe's own Treasury, Auction or Marketplace. These are listed, never treated as an owner.

If either ranking or the minted supply can't be read, the category is `unknown` ("Category not known") rather than a guess, since "no one owns 25%" can't be known without them.

Each holder is marked as a Stellar account (G…) or a contract (C…), with its blockchain. A contract owner is flagged "confirm KYB and who controls it", because both providers look through a company or multisig to the people behind it.

Anyone at 25% or more of either measure is among the top four of that ranking, so one page of 25 from each ranking covers them. Ownership moves with transfers, so the bundle stamps `measuredAt`. The basis is written into the bundle so a provider can correct it.

## Schema (v3)

The top-level keys are:

- `$schema`, `generatedAt`, `generatedBy`, `disclaimer`;
- `recipient`, `entity`, `contact`, `tribe`, `blockchain`;
- `membership`, `governance`, `smartContracts`, `treasury`, `initialContributions`, `fees`;
- `beneficialOwnership`, `daoLlcFiling`, `formationChecklist`, `sources`, `notes`.

v3 (2026-12-04) changed:

- `recipient` (MIDAO or DAObox), with `entity.jurisdiction` and `jurisdictionLabel`. The DAO LLC fields (`entityType`, `managementType`, the Representative Agent note) are `null` for other legal forms;
- `entity.managementType`: `algorithmically-managed` or `member-managed`;
- `daoLlcFiling`, which takes in v2's `operatingAgreementProfile` as `operatingAgreement.templateChoices`;
- `formationChecklist`;
- `blockchain` on contracts, holders and managers' wallets, and `type` on contracts;
- `beneficialOwnership.rule` and `thresholdNote`, and `category` set to `null` outside the Marshall Islands;
- `sources` as a list of `{ topic, url }`;
- the provider in the file name.

v2 (2026-11-18) changed:

- the naming rule;
- ownership as the 25% basis, with voting power beside it;
- holder kinds;
- category C wording;
- the entity type's permanence;
- management wording;
- the operating agreement profile, Representative Agent, initial contributions, fee estimate, for-profit and non-profit details, contract live status, and sources.

Amounts and voting power are strings: exact integers, or seven-decimal SAC balances. Durations are seconds. Quorum and shares are basis points. The source of truth is `buildBundle` in `apps/web/src/lib/legal-export/bundle.ts`, and its tests are in `bundle.test.ts`. Any change to a field's meaning bumps the schema version.

## Open with the providers

The aim is for MIDAO to confirm that the bundle is useful for their intake.

Questions for MIDAO:

1. What fields does the onboarding portal ask for after login? Can a JSON or Markdown bundle be attached?
2. For category A, is "owns 25% or more" measured by token balance or by voting power? Against minted or circulating supply? At what date? Is it "25% or more" (the guidance) or "more than 25%" (the BOIR form)?
3. Does a contract or treasury holding 25% or more trigger KYB, or is it disregarded?
4. Does a contract upgrade that keeps the address need an amended Exhibit A? Should code hashes and versions sit beside the addresses?
5. Are Stellar and Soroban acceptable for token-tracked membership and smart-contract governance? Can fees be paid in USDC on Stellar? Their payment page invites other chains on request.
6. How should Stellar assets be valued for fee tiers?
7. Would a signed or hashed bundle help, and is there a partner intake path?

Questions for DAObox:

1. Would they take this bundle with a first contact, or after the engagement proposal passes?
2. Do they form entities for DAOs on Stellar? Nothing on their site mentions Stellar or any non-EVM chain.
3. For a Marshall Islands DAO LLC, do they file through MIDAO as the registered agent, and would the `daoLlcFiling` block save a step?
4. Is voting power the right measure for their 25% test, or ownership as MIDAO uses?
