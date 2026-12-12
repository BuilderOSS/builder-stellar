# Walkthroughs, December 2026: the vetoer and the fast track

A full walkthrough round on testnet after contracts 0.8.0 reached the dev Manager (the vetoer, veto by vote,
and the supermajority fast track), with an exploratory pass checked against `DESIGN.md`. It added three
walkthroughs (W23 to W25), brought the older specs up to date, and fed the web fixes and design changes in
the 0.8.0 polish pull request (#271, `fix/web-0.8.0-polish`). Every bug is in `docs/qa/BUG_LEDGER.md`
(BUG-080-1 to BUG-080-19, on that branch).

How to repeat it: see `docs/qa/WALKTHROUGHS.md`. The chain cases ran against a production build of the polish
branch (`pnpm --dir apps/e2e build:app` with `E2E_MANAGER_ARTIFACT=deploys/dev-testnet-manager.json`), on
the `w03` to `w25` timelines, two or three timelines at a time.

## Results

"Passed" means every case passed on testnet against the polish build, in one run or across resumed runs
of the same chain walk (`E2E_RESUME=1`).

| Walkthrough | `@chain` | `@matrix` | Notes |
| --- | --- | --- | --- |
| W01 connect and sign in | n/a | Passed (24) | Rerun with the follow-ups (#274) |
| W02 discover, W13 treasury, W17 renewal | Passed | Passed | W17's platform-page cases timed out on the slow Platform → Tribes check before the cache in #271, then passed on their own |
| W03 create a tribe | Passed (2) | Passed (24) | The chain cases ran with the follow-ups (#274) |
| W04 setup and launch | Passed (1) | n/a | Ran with the follow-ups (#274) |
| W05 launch drive | Passed | n/a | Each drive is single use: recreate it just before the run (`scripts/w05-drive-fixtures.mjs`) |
| W06 auction, W12 claims | Passed (5 and 4) | Passed (24) | |
| W07 and W08 proposals | Passed | Passed (18) | |
| W09 proposal actions, W15 | Passed | Passed (6 and 6) | Includes members and round 2 |
| W10 market | Passed (7) | Passed (12) | The chain cases ran with the follow-ups (#274) |
| W11 pools, W14 members | Passed | Passed | Rerun after W16 brought E2E Pools to the latest releases. Stocking a pool failed until the BUG-080-19 fix |
| W16 upgrades | Passed | Passed | `release-070-nqg` from 0.7.0 to 0.8.0, and E2E Pools from 0.4.0 to the latest approved releases |
| W18 to W21 white-label sites | n/a | Partly run (9 of 34) | Site colours and the platform 404s passed. Every case that loads a showcase tribe answered 404: those tribes are on the builder Manager, which only the production read model indexes, and the walk was run with the dev read model. See "Not covered" |
| W22 NQG | n/a | Passed (42) | Against dev.tribes.build. The members case read the note's old wording; the spec now follows #271 (#274) |
| W23 vetoer and veto by vote | Passed | Passed (24) | The end-date case passed once the vetoer's end had passed on chain |
| W24 fast track | Passed | Passed (18) | Rerun with the follow-ups (#274) after member B's token was moved back: VS-01 and the four early passes passed. The spec now reads the status line's "needed (urgent): reached" wording from #271 |
| W25 NQG with a vetoer and the fast track | Passed (15) | n/a | `w25-setup` passed: `testnet-dev` is vetoer and the fast track is 60%. The proposals that must pass are voted on first: twelve votes in a row can outlast a five-minute window |

## What the round found

**In the app** (fixed in #271, all in the ledger):

- Bids were refused on every auction made before sale gates (P1, BUG-080-1), and a vetoer chosen at creation
  was lost before Setup could name it (P1, BUG-080-4: Setup never loaded the creation record, and retiring the
  draft dropped the choice).
- Errors raised inside a proposal's actions showed raw contract codes (BUG-080-2); the fast-track summary said
  every proposal could pass early (BUG-080-3).
- Percentage fields, the vetoer in Setup, the launch confirm, proposal pages, confirmation timeouts, and claim
  and holder checks (BUG-080-5 to BUG-080-13), and the copy across create, launch, Manage, proposals, market,
  treasury, and auctions (BUG-080-8, 080-11, 080-14).
- Platform → Tribes counted problems in its badge and put a future date beside Expired (BUG-080-15).
- Execute on a proposal whose switch matched the live value failed with error 7217; the action form now
  refuses a switch that changes nothing (BUG-080-16).
- A page that failed on the server showed React's "Minified React error #441"; it now says the server
  couldn't load the page, with a reference (BUG-080-17).
- UTC dates (a vetoer's end, a pool's close) read "10 Dec 2026, 05:53 UTC" beside every other date's
  "10 December 2026"; they now read "10 December 2026 at 05:53 UTC" (BUG-080-18).
- Every pool trade, Stock and Buy, failed with "The transaction could not be prepared": the server read one
  pool row with an empty order, which Prisma refuses for a view (P1, BUG-080-19, also on `dev`).

**Design changes the user approved** (in #271): plain sentences for every public activity event; member
counts without the tribe's own contracts; "Allow USDC in your wallet" in place of "trustline", with a tip
that names the trustline; the full confirmation card on auctions, claims, holder controls, and Add funds;
approvals that end at a date; **Start a separate proposal** from the GOV-01 dialog; a five-minute server cache
for Platform → Tribes; and every font size on the type scale, with a lint guard. The shared Button's sizes
follow in #272, which merges after #271. The early-decision checkbox stays, and **Keep both** is gone for
every clash.

**In the walkthroughs** (this pull request): W23 to W25 are new. Older specs follow the polish copy (W05, W09,
W11, W12, W14, W16, W23, W24), W16 upgrades any tribe to its latest approved releases and counts the
upgrades inside one grouped item, W05 has new drive fixtures, and the chain walks resume cleanly: a walk
whose proposals have closed starts again, a wait reads the index until it catches up, and each run's
proposal text is unique so an earlier cancelled proposal can't block it (error 5001).

## Not covered

- W18 to W21's tribe pages (25 of 34 site cases). The showcase tribes are on the builder testnet Manager,
  and only the production read model indexes it. A run with the dev read model passes the site colours and
  the platform 404s, but answers 404 for each showcase tribe. To run the rest, point the sites build at a
  read model that indexes the builder Manager (`APP_DATABASE_URL`, read only). Nothing in this round changes
  the site pages.
- Machine sleep and heavy load caused timeouts that were not app faults (a blank page, a sign-in that never
  finished). With four or more lanes at once, the local server's database pool ran out of connections
  (`timeout exceeded when trying to connect`). Each was rerun with fewer lanes.

## Follow-ups

All four from this round are fixed in #274 (BUG-080-20 to 080-23): a Platform → Tribes cache shared by
every server instance (appdata migration 0004, which must be applied on each database before it takes
effect), the currency on claim and launch-drive payment rows, a Members range that counts members only,
and a check before Execute that names the action that would fail and why.
