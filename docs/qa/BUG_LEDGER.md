# Bug ledger

Defects found by the walkthrough suite (`apps/e2e`) or while building it. The rules are in
`docs/plans/walkthroughs-and-docs.md` §3.6: fix the root cause, land each fix with a test at the lowest
level that catches it, and never `test.skip` without a ledger id here. P0 and P1 entries also get a
GitHub issue labelled `walkthrough`.

| Level | Meaning |
|---|---|
| P0 | Funds, authority, or data correctness |
| P1 | A flow is blocked |
| P2 | Wrong or misleading copy or state |
| P3 | Polish |

## Open

None. Two known items aren't app bugs:
- **Test tribes on dev's Discover.** dev.tribes.build lists the walkthrough tribes ("E2E …"); three docs
  shots show them.
- **Older screenshots.** Shots taken before #103 and #104 show the old transparent top bar and theme
  switch. The capture's retakes (`apps/e2e/capture/13-retakes`, `14-retakes-ui`) refresh the pages that
  can be photographed again.

## Fixed

### BUG-001 · Local Manager config points at the wrong RPC path
- **Flow:** local dev (`node scripts/local-up.mjs`), not a walkthrough path; found in the engineering review (§13.2).
- **Viewport and theme:** n/a.
- **Severity:** P2.
- **Steps:** run `node scripts/local-up.mjs`, then read `configs/local-manager.json`.
- **Expected:** `rpcUrl` is `http://localhost:8000/rpc`, the endpoint the app uses for `local`
  (`apps/web/src/config/networks.ts`).
- **Actual:** `rpcUrl` was `http://localhost:8000/soroban/rpc`, so the Manager artifact and the
  `stellar network` entry `deploy-manager.mjs` registers disagreed with the app.
- **Root cause:** the URL was written out twice, by hand, in two places.
- **Fix:** one constant in `scripts/local-network.mjs`, used by `local-up.mjs`.
- **Regression test:** `apps/web/src/config/networks.test.ts` asserts `NETWORKS.local` matches it.

### BUG-002 · The E2E Wallet was in a production build
- **Flow:** build (`pnpm build` without `NEXT_PUBLIC_E2E_WALLET`). Caught before merge, in the PR
  that added the wallet; it never reached `dev`.
- **Severity:** P0 had it shipped (a test-only signer path in production).
- **Steps:** `pnpm --dir apps/web build` with the flag unset.
- **Expected:** `✓ E2E Wallet absent from the build`.
- **Actual:** `apps/web/scripts/assert-e2e-wallet.mjs` failed: `static/chunks/…js: e2e_wallet, __e2eSign`.
- **Root cause:** Next inlines a `NEXT_PUBLIC_` variable only when it is set at build time. Unset, the
  guard `process.env.NEXT_PUBLIC_E2E_WALLET === '1'` in `lib/wallet-kit.ts` stayed a runtime check,
  so the bundler kept the module.
- **Fix:** `next.config.mjs` always defines the flag (`'1'` or `'0'`), so the guard folds to a constant
  and the module is dropped.
- **Regression test:** the assertion itself runs after every `pnpm build` (CI's Build Web job), with
  unit tests in `apps/web/scripts/assert-e2e-wallet.test.ts`.

### BUG-003 · A refused sign-in says "Wallet sign-in failed." instead of why
- **Flow:** W01, refused signature. All viewports and themes.
- **Severity:** P2.
- **Steps:** Connect, pick a wallet, refuse the sign-in signature.
- **Expected:** the error toast says the request was declined.
- **Actual:** "Couldn't connect your wallet · Wallet sign-in failed." for every wallet error.
- **Root cause:** `components/shell/wallet-session.tsx` read the reason only from `Error#message`.
  Stellar Wallets Kit modules (Varial, formerly Freighter, included) reject with plain `{ code, message }` objects, so
  every wallet's reason was dropped.
- **Fix:** `walletErrorMessage` in `lib/auth/client.ts` reads kit-shaped errors, and names a refusal
  (SEP-43 code -4, or a "rejected"/"declined" message) in plain words.
- **Regression test:** `lib/auth/wallet-error-message.test.ts`; W01 asserts the toast text.

### BUG-004 · Connecting again after a refused signature hangs on "Check wallet"
- **Flow:** W01, refused signature then retry. All viewports and themes.
- **Severity:** P1 (sign-in blocked until the modal is closed or the page reloaded).
- **Steps:** Connect, refuse the signature, press Connect again, and pick the wallet within about a
  second.
- **Expected:** the wallet asks for the sign-in signature.
- **Actual:** the wallet returns its address, but the modal stays open and the top bar shows
  "Check wallet" indefinitely.
- **Root cause:** Stellar Wallets Kit 2.6 `authModal()` renders the wallet list, then awaits
  `refreshSupportedWallets()` (up to 1s per wallet) before it subscribes to the pick. On a first
  connect the list shows "Loading wallets..." for that time; on a later one the cached list shows at
  once, so a quick pick is emitted before anyone listens and is lost. Upstream kit behaviour.
- **Fix:** `lib/wallet-connect-modal.ts` clears the kit's cached wallet list before opening the modal,
  so the loading state stays up until the kit listens.
- **Regression test:** `lib/wallet-connect-modal.test.ts`; W01's retry case picks the wallet at once.

### BUG-W09-1 · "Change the market payment asset" shows a contract id as its current value
- **Flow:** W09 (composer picker and Manage → Market), every viewport and theme.
- **Severity:** P2.
- **Steps:** on a launched tribe with a market, open New proposal → Add an action, or Manage → Market.
- **Expected:** `Now: XLM`, as the starting price reads `Now: 1 XLM`.
- **Actual:** `Now: CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.
- **Root cause:** the catalog's `currentValue` for `set-marketplace-payment-token` printed the
  market's `paymentAsset` (a SAC contract id); the auction setting already carried an `assetCode`.
- **Fix:** `useSettingValues` and Manage → Market pass the asset's code with the market config
  (`apps/web/src/lib/proposal-actions/use-setting-values.ts`,
  `apps/web/src/components/marketplace/admin-marketplace.tsx`); the catalog shows it, and the contract
  id only for an asset it can't name (`apps/web/src/lib/proposal-actions/catalog.ts`).
  The draft's and proposal page's summary had the same fault ("Change the market payment asset to
  CBIELTK…"): `getProposalActionSummary` now names a known asset by its code (`knownAssetCode` in
  `apps/web/src/lib/assets-config.ts`, used by `apps/web/src/lib/proposal-call.ts`).
- **Regression test:** `catalog.test.ts`, "names a known market asset by its code";
  `proposal-call.test.ts`, "payment asset summaries"; W09 picks
  `Change the market payment asset Now: XLM`.

### BUG-W09-2 · Manage overview doesn't say Market and Artwork need a vote after launch
- **Flow:** W15 (Manage overview), every viewport and theme.
- **Severity:** P2 (authority copy).
- **Steps:** open Manage on a launched tribe.
- **Expected:** every section whose changes go to a vote reads "Needs a vote".
- **Actual:** Market ("Listings, fees and pausing") and Artwork had no chip, as if anyone could change
  them, though launch hands the Marketplace and Metadata admin to the Treasury like the rest.
- **Root cause:** the overview's per-section access map listed profile, token, governance, owner, and
  auction only.
- **Fix:** the map moved to `apps/web/src/lib/manage-access.ts` (`manageSectionAccess`) with
  `artwork` and `marketplace` added; `apps/web/src/app/dao/[daoId]/admin/page.tsx` uses it.
- **Regression test:** `apps/web/src/lib/manage-access.test.ts`; W15's authority-copy check.

### BUG-W09-3 · "Recover a membership" stays disabled with DAO recovery turned on in the same draft
- **Flow:** W09 (composer), every viewport and theme.
- **Severity:** P1 (`dao-transfer` could not be proposed together with `set-dao-recovery`).
- **Steps:** New proposal → Add an action → DAO recovery (on) → Add to proposal → Add an action.
- **Expected:** "Recover a membership" is offered: its own reason says "Turn it on first, in this
  proposal or an earlier one". Likewise "Reopen the market" after "Pause the market" in the draft.
- **Actual:** it stayed disabled with "DAO recovery is off…", and "Reopen the market" with "The market
  is already open.", because availability read only the live settings.
- **Root cause:** `actionAvailability` was given the tribe's live values, never the draft's effect.
- **Fix:** `valuesAfterDraft` (`apps/web/src/lib/proposal-actions/catalog.ts`) applies the draft's
  switches and pauses in order; the picker uses it for availability and for a switch's starting value
  (on, then off), while "Now:" still shows the live value
  (`apps/web/src/lib/proposal-actions/components/action-picker-sheet.tsx`).
- **Regression test:** `catalog.test.ts`, "counts what the draft already does"; W09's members and
  market proposals.

### BUG-W09-4 · Recovery on, recover, recovery off can't be submitted
- **Flow:** W09 (composer review), every viewport and theme.
- **Severity:** P1 (the documented way to recover a lost key, with recovery off again afterwards,
  was blocked).
- **Steps:** New proposal → DAO recovery (on) → Recover a membership → DAO recovery (off) → review.
- **Expected:** it submits: each switch call changes the value it finds when it runs.
- **Actual:** "Turn DAO recovery off" showed "This is off already, and setting it again would fail
  the proposal." and the error "Another action in this draft changes the same resource to a different
  value.", which blocks submitting.
- **Root cause:** the unchanged-switch rule compared against the live setting, not the value the
  draft's earlier steps leave; the clash rule treated any two values for one switch as a conflict.
- **Fix:** `switchValueBefore` reads the switch at its place in the draft; a switch turned back with
  steps between is a plan, not a clash (on then off back to back still is)
  (`apps/web/src/lib/proposal-action-identity.ts`).
- **Regression test:** `proposal-action-identity.test.ts`, "reads a switch at its place in the
  draft"; W09's members proposal.

### BUG-W09-5 · Add a module and Remove a module add nothing to the proposal
- **Flow:** W09 (Manage → Membership), every viewport and theme.
- **Severity:** P1 (`create-module`, `register-module`, and `unregister-module` could not be proposed).
- **Steps:** Manage → Membership → Add a module → Invite lists → "Add 2 actions to your proposal"
  (or a module's options → Remove from tribe… → "Add 1 action to your proposal").
- **Expected:** the "Add this to your proposal?" review (the steps are high-risk), then the steps in
  the draft.
- **Actual:** the sheet closed and nothing was added: no review, no toast, an empty draft. The
  review dialog opened for a moment and closed itself.
- **Root cause:** the sheet closed first and proposed one animation frame later; the sheet's focus
  restore, after its exit animation, landed outside the newly opened review dialog, which dismissed
  it as a cancel.
- **Fix:** both sheets propose while still open; the review opens over the sheet, and the sheet closes
  when the steps are added (`onAdded`), or at once when no review is needed. A refusal now shows in
  the sheet (`apps/web/src/components/admin/modules/add-module-sheet.tsx`,
  `remove-module-sheet.tsx`, `modules-card.tsx`).
- **Regression test:** W09's modules proposal (round 1) and cleanup proposal (round 2).

### BUG-W03-1 · Walkthrough tribes pointed their image and renderer at localhost
- **Flow:** W03, Create (identity). Every viewport and theme. Harness defect, in `apps/e2e`.
- **Severity:** P1 (Create blocked in the walkthrough build; on chain it would have broken the tribe's
  art on dev.tribes.build).
- **Steps:** build with `pnpm --dir apps/e2e build:app`, open `/create`, fill in Identity, press
  Continue.
- **Expected:** the default tribe image and renderer base are on the dev deployment that serves the
  tribe, and Identity passes.
- **Actual:** "Use an https:// or ipfs:// image address" under the image; the defaults were
  `http://localhost:<port>/images/dao-logo.png` and `http://localhost:<port>/api/render`.
- **Root cause:** the walkthrough build set `NEXT_PUBLIC_SITE_URL` to the local server. The app
  derives the default image and renderer base from it, and both are written on chain at create.
- **Fix:** `apps/e2e/scripts/build-app.mjs` and `src/app-env.ts` name the dev site
  (`https://dev.tribes.build`, or `E2E_SITE_URL`); the suite still browses the local server.
- **Regression test:** W03's Create cases (they fail at Identity without it).

### BUG-W03-2 · Setup never names the voting pace
- **Flow:** W03 and W04, the setup page's "Voting rules" row. Every viewport and theme.
- **Severity:** P2.
- **Steps:** create a tribe with the Super fast pace, open Set up and launch.
- **Expected:** "Super fast: votes open after 5 minutes, run 10 minutes".
- **Actual:** "votes open after 5 minutes, run 10 minutes" for every pace.
- **Root cause:** `components/launch/launch-setup.tsx` read the Governor over RPC, which has no getter
  for the queue delay, then compared the pace with a queue delay of 0, which no pace has.
- **Fix:** `votingPaceOfSettings` in `lib/create-dao-presets.ts` compares the queue delay only when
  it is known.
- **Regression test:** `lib/create-dao-presets.test.ts` and `components/launch/launch-setup.test.tsx`;
  W03 asserts the row.

### BUG-W03-3 · Setup's auction price has no unit
- **Flow:** W03, the setup page's "Auctions" row. Every viewport and theme.
- **Severity:** P3.
- **Steps:** create an auction tribe, open Set up and launch.
- **Expected:** "5 minutes each · starts at 1 XLM" (DESIGN.md: amounts carry their unit).
- **Actual:** "5 minutes each · starts at 1".
- **Root cause:** `launch-setup.tsx` formatted the reserve price without the payment asset.
- **Fix:** the row adds the asset code from the auction's payment token (or the pending tribe's).
- **Regression test:** `components/launch/launch-setup.test.tsx`; W03 asserts the row.

### BUG-W03-4 · Artwork folder uploads ignored the deployment's upload switch
- **Flow:** W04, Artwork. Every viewport and theme.
- **Severity:** P2.
- **Steps:** on a build with `NEXT_PUBLIC_PINATA_UPLOADS_ENABLED=false`, choose an artwork folder and
  press Upload.
- **Expected:** the page says uploads are off before anyone presses Upload, and the server refuses
  directory uploads like every other upload.
- **Actual:** the button was enabled and failed after the click with a service error; with a Pinata
  key configured, `/api/pinata/generate-jwt` and `/api/pinata/pin-cid` would have uploaded anyway.
- **Root cause:** only `/api/uploads/*` checked the switch; the directory routes and the upload
  buttons didn't.
- **Fix:** `lib/uploads-enabled.ts` is the one check. Both directory routes answer 404
  `FEATURE_DISABLED` while uploads are off, and the folder and tribe image upload buttons are disabled
  with "Uploads are off on this deployment." A folder can still be checked in the browser.
- **Regression test:** `lib/uploads-enabled.test.ts`; W04 asserts the disabled button and its note.

### BUG-W02-1 · An unknown tribe link shows "Something went wrong" instead of Page not found
- **Flow:** W02, opening `/dao/<slug>` for a slug no tribe has. All viewports and themes.
- **Severity:** P2.
- **Steps:** open `/dao/e2e-no-such-tribe-w02`.
- **Expected:** HTTP 404 and the Page not found page, with Find a tribe.
- **Actual:** HTTP 500 and the generic error boundary ("An error occurred in the Server Components
  render").
- **Root cause:** `app/dao/[daoId]/layout.tsx` let `resolveDaoId`'s "DAO not found" error escape as a
  render error; the segment's `not-found.tsx` was never reached.
- **Fix:** `isDaoNotFound` in `lib/dao-db.ts`; the layout calls `notFound()` for it and still throws
  any other error (a read model that is down stays an error, not a 404).
- **Regression test:** `lib/dao-db.test.ts` (`isDaoNotFound`); W02 "an unknown tribe link says so".

### BUG-W02-2 · A treasury payout's high-risk warning describes something else
- **Flow:** W13, Treasury → Send funds → Add the payout to proposal. All viewports and themes.
- **Severity:** P2.
- **Steps:** propose a payout from the Treasury page.
- **Expected:** the review says what a payout does.
- **Actual:** "This action can change who controls the tribe, how the treasury works, or token
  balances." A payout does none of the first two.
- **Root cause:** `transfer-sac-token` fell through to the generic message in
  `highRiskMessage` (`lib/proposal-action-identity.ts`).
- **Fix:** its own message: "Sends funds out of the treasury. Check the recipient and the amount: once
  the proposal runs, the payment cannot be undone."
- **Regression test:** `lib/proposal-action-identity.test.ts`; W13 asserts the review text.

### BUG-W02-3 · A dialog opened after the page loads has no accessible name
- **Flow:** W13, composer → Submit proposal (the "Submit this proposal?" confirmation). Any `Dialog`
  or `Sheet` that mounts closed and opens later. All viewports and themes.
- **Severity:** P2 (screen readers announce an unnamed alert dialog).
- **Steps:** open the composer, go to Review, press Submit proposal.
- **Expected:** an `alertdialog` named "Submit this proposal?".
- **Actual:** an `alertdialog` with no name or description.
- **Root cause:** Zag's dialog checks for its title one frame after opening and drops
  `aria-labelledby` when it isn't there yet; with `lazyMount` and a portal the title often isn't.
- **Fix:** `components/ui/dialog.tsx` and `sheet.tsx` give Ark fixed title and description ids and
  set `aria-labelledby`/`aria-describedby` on the content themselves.
- **Regression test:** W13 finds the confirmation by role and name.

### BUG-W02-4 · "Loading your proposal" never goes away after submitting
- **Flow:** W13, a proposal submitted from the composer. All viewports and themes.
- **Severity:** P1 (the new proposal can't be seen without a reload or refocus).
- **Steps:** submit a proposal; the app opens its page as soon as the transaction confirms.
- **Expected:** "Loading your proposal" until the indexer has it, then the proposal.
- **Actual:** the loading state stayed after the read model had the proposal.
- **Root cause:** the first fetch is a 404 (not indexed yet), and SWR 2 skips `refreshInterval`
  revalidation while the cached result is an error, so the page never asked again.
- **Fix:** `app/dao/[daoId]/proposals/[proposalId]/page.tsx` revalidates every 3s while it waits for
  the index.
- **Regression test:** W13 waits for the proposal's title on its page after submitting.

### BUG-W02-5 · Checking a contribution pushes Cancel off the card and the page sideways
- **Flow:** W13, Treasury → Add funds → Review contribution. Mobile and tablet, both themes.
- **Severity:** P1 on phones (Cancel can't be pressed; the page scrolls sideways).
- **Steps:** at 375 or 768px wide, enter an amount and press Review contribution.
- **Expected:** Sign and send and Cancel side by side inside the card.
- **Actual:** Sign and send fills the row and Cancel sits past the card's edge; the page scrolls
  horizontally (38px at 768px) and Cancel is covered.
- **Root cause:** `components/treasury/fund-treasury.tsx` put a `block` (full-width) button and Cancel
  in a flex row.
- **Fix:** the row is a grid: the main button takes the remaining width, Cancel its own.
- **Regression test:** W13 "checks a contribution up to the signature, then cancels it" checks for
  horizontal scroll and presses Cancel at every viewport.

### BUG-W02-6 · A proposal the Governor refuses fails with a Buffer TypeError
- **Flow:** W13 rotation run, the same payout proposed a second time (tablet after desktop). Any
  proposal the Governor refuses in simulation: already exists, too few votes.
- **Severity:** P2.
- **Steps:** submit a proposal identical to one that exists (same actions, title, and reason).
- **Expected:** "Proposal failed · The proposal already exists.", nothing signed.
- **Actual:** "The first argument must be one of type string, Buffer, ArrayBuffer, Array, or
  Array-like Object. Received type object".
- **Root cause:** for a contract error, the bindings' `AssembledTransaction#result` is an `Err`
  holding the error's name, and the composer passed it straight to `Buffer.from` as the proposal id.
- **Fix:** `simulatedProposalId` in `lib/proposal-id.ts` returns the id for bytes and throws
  "Error(Contract, #N)" for an `Err`, so the usual Governor messages apply.
- **Regression test:** `lib/proposal-id.test.ts`; W13 submits the same proposal twice and expects the
  message with no second signature.

### BUG-W02-7 · The proposal composer scrolls sideways on phones when a payout suggests the title
- **Flow:** W13, a payout opened in the composer (rotation run, mobile 375×812).
- **Severity:** P1 on phones (the page pans sideways and Next: review can't be pressed).
- **Steps:** add a treasury payout, open the composer at 375px wide.
- **Expected:** the page fits the screen.
- **Actual:** the layout grew to 496px: "Suggested from the actions: Send 1 XLM to G…" holds a 56-character
  address that can't wrap, in a flex row whose items don't shrink.
- **Root cause:** the suggestion row in `app/dao/[daoId]/proposals/create/page.tsx` had no `min-width:
  0` or `overflow-wrap` for its children.
- **Fix:** its children can shrink and wrap anywhere.
- **Regression test:** W13's matrix case fills the composer and checks for horizontal scroll at every
  viewport (with the harness fix in BUG-W02-8).

### BUG-W02-8 · The harness's horizontal-scroll check missed overflow on phones
- **Flow:** every `@matrix` spec that calls `expectNoHorizontalScroll`, at mobile.
- **Severity:** P2 (a check that passes when the page overflows).
- **Root cause:** `apps/e2e/src/fixtures.ts` compared `scrollWidth` with `window.innerWidth`. With
  mobile emulation, content wider than the screen widens the layout viewport, so `innerWidth` grew
  with it (496 against a 375px screen) and the difference stayed 0.
- **Fix:** compare with `document.documentElement.clientWidth`, the screen's width.
- **Regression test:** BUG-W02-7's case fails without it.

### BUG-005 · Market amounts show seven trailing decimals
- **Flow:** W10, list a token (the sell form's "You receive" line). Every viewport and theme.
- **Severity:** P2.
- **Steps:** open Sell a token you own and enter a price of 5 XLM.
- **Expected:** "You receive 4.875 XLM if it sells", and prices such as "5 XLM", like the rest of the
  app.
- **Actual:** "You receive 4.8750000 XLM", and every market price, fee, summary, and spendable balance
  padded to seven decimals ("5.0000000 XLM").
- **Root cause:** `formatMarketplaceAmount` in `lib/marketplace/amount.ts` always printed all seven
  decimal places, unlike `formatStroops` and `formatAuctionAmount`.
- **Fix:** it drops trailing zeros (still exact, never rounded), so every market amount reads the same
  as elsewhere.
- **Regression test:** `lib/marketplace/amount.test.ts`; W10 asserts the proceeds line and the
  "Token #3 · 5 XLM" row.

### BUG-006 · Stopping a guided listing promised to "continue later from the Market page"
- **Flow:** W10, list again while the permission is live (Stop here after Allow); Change price stopped
  after its Cancel. Every viewport and theme.
- **Severity:** P2 (after a stopped Change price the token is unlisted).
- **Steps:** start List for sale or Change price, confirm the first step, then read the note and press
  Stop here.
- **Expected:** the note says what stays in place, and a token that came back is easy to list again.
- **Actual:** "The steps you confirmed stay done if you stop here. You can continue later from the
  Market page.", but nothing resumes. The note also showed only while no step was prepared, so in
  practice it was rarely visible.
- **Root cause:** `components/marketplace/sell-sequence.tsx` had one fixed sentence, whatever the
  confirmed steps were.
- **Fix:** `sellStopNote` (`lib/marketplace/sell.ts`) words the note from the confirmed steps (after
  Allow: the permission lasts about 1 hour and List for sale then takes one signature; after Cancel:
  the listing stays cancelled and the token stays in your wallet). The sequence reports what it
  confirmed on close, and a Change price stopped after Cancel opens the sell form with that token
  chosen.
- **Regression test:** `lib/marketplace/sell.test.ts`; W10 asserts the note after Allow.

### BUG-007 · Listing end presets looked available while the form was disabled
- **Flow:** W10 @matrix, the signed-out sell form. Every viewport and theme.
- **Severity:** P3.
- **Steps:** signed out, open Sell a token you own and press 1 day.
- **Expected:** the presets look unavailable, like the other fields.
- **Actual:** they looked live but ignored the press.
- **Root cause:** `components/marketplace/listing-end-field.tsx` dropped changes itself, because
  `SegmentedControl` had no `disabled` prop.
- **Fix:** `SegmentedControl` (`components/ui/segmented-control.tsx`) takes `disabled`, passed to Ark
  with the shared disabled style, and the listing end field passes it through.
- **Regression test:** `components/marketplace/sell-form.test.tsx` (the radios are disabled signed out).

### BUG-008 · Market settings named an action that doesn't exist and offered Pause and Reopen together
- **Flow:** W10 @matrix, Market settings (from the Market page). Every viewport and theme.
- **Severity:** P2.
- **Steps:** open Market settings for a tribe whose market is paused, then for one that is open.
- **Expected:** the page is named like the nav and its link ("Market settings"), the paused notice names
  "Reopen the market", and only the pause action that applies is offered, as in the composer.
- **Actual:** "Manage the marketplace", "Add a resume-marketplace action", and both Pause the market
  and Reopen the market, whatever the state.
- **Root cause:** `components/marketplace/admin-marketplace.tsx` listed every marketplace setting
  handler without the composer's `actionAvailability` check, and its copy predated the action names.
- **Fix:** the settings list filters by `actionAvailability` with the live market state; heading, back
  link, and notice use the current names.
- **Regression test:** W10's Market @matrix case asserts the heading and that only Pause the market
  shows on an open market.

### BUG-009 · Pool and comment errors from the market showed raw contract codes
- **Flow:** found reviewing W10's error paths (pools are W11). Every viewport and theme.
- **Severity:** P2.
- **Steps:** buy from a pool that sold its limit for the period (`Error(Contract, #7722)`).
- **Expected:** a plain sentence such as "This pool has sold as many tokens as it can for now. Try
  again when its next sales period starts."
- **Actual:** the raw simulation error.
- **Root cause:** `lib/marketplace/errors.ts` mapped only the resale codes; 7701, 7711, and 7716-7727
  (comments and pools, `contracts/marketplace/src/error.rs`) had no message.
- **Fix:** every marketplace contract error, 7701 to 7727, has a plain message.
- **Regression test:** `lib/marketplace/errors.test.ts` checks each code from 7701 to 7727.

### BUG-010 · Change price closed itself after Continue, so the price could not change
- **Flow:** W10, change a price. Found at desktop dark.
- **Severity:** P1 (Change price was blocked).
- **Steps:** in Your listings press Change price, enter a new price, and press Continue.
- **Expected:** the "Change the price" sequence opens at Step 1 of 3, Cancel the current listing.
- **Actual:** the sequence rendered for a moment and closed, leaving the listing unchanged.
- **Root cause:** Continue unmounts the Change price dialog and opens the sequence's dialog in the same
  render. Closing the first dialog returns focus to the Change price button, outside the new dialog,
  and `components/marketplace/sell-sequence.tsx` closed on any outside interaction
  (`closeOnInteractOutside={!busy}`).
- **Fix:** the guided sequence never closes on an outside press or focus; Close, Stop here, Done, and
  Escape still close it. This also keeps a stray press from dropping a sequence part way.
- **Regression test:** `components/marketplace/sell-sequence.test.tsx`; W10's Change price case.

### BUG-011 · Every resale purchase failed with "does not match the reviewed listing"
- **Flow:** W10, buy a listing. Found at desktop dark; every viewport (server side).
- **Severity:** P1 (no member could buy a resale listing).
- **Steps:** as another member, open a resale listing's Details, press Buy, then Check.
- **Expected:** the review shows the price and network fee, then Sign and send.
- **Actual:** "The simulated purchase does not match the reviewed listing. Refresh the listing and
  review it again; nothing was submitted." on every attempt.
- **Root cause:** `lib/marketplace/purchase-cycle.ts` proves the listing's creation from RPC
  `getEvents` and kept only events with `inSuccessfulContractCall` true. Current Stellar RPC servers
  return only successful-call events and no longer send that field (deprecated in the SDK), so the
  creation event was always dropped and the check failed closed.
- **Fix:** an event counts unless the field is explicitly `false`, which still rejects a failed call's
  events from an older server.
- **Regression test:** `lib/marketplace/purchase-cycle.test.ts` (an event without the field passes,
  one marked `false` fails); W10's buy case.

### BUG-012 · Cancelling your last listing closed the review before it confirmed
- **Flow:** W10, the seller cancels a listing. Found at desktop dark; every viewport and theme.
- **Severity:** P2 (the cancel went through, but the member never saw it confirm; a Change price on
  the only listing lost its sequence after the Cancel step).
- **Steps:** with one listing, press Cancel listing in Your listings, Check, then Sign and send.
- **Expected:** "Confirmed", the transaction, and Done, then the row is gone.
- **Actual:** on confirmation the whole dialog vanished with the row.
- **Root cause:** a confirmed cancel hides its listing at once (the pending change), and
  `components/marketplace/your-listings.tsx` returned nothing when no rows were left, unmounting the
  review and the Change price sequence it renders. `ListingCard` likewise hid its own card, with its
  review inside, on confirmation.
- **Fix:** Your listings renders its review, Change price dialog, and sequence outside the section, so
  they stay mounted, with their state, when no rows are left; a public card reports its cancel or
  return only when its review closes.
- **Regression test:** W10's cancel and listing-end cases (each acts on the seller's only listing).

### BUG-W11-1 · Market settings showed the payment asset as a contract id
- **Flow:** W11, Market settings (`/dao/<tribe>/admin/marketplace`), "Change the market payment
  asset". Every viewport and theme.
- **Severity:** P2.
- **Steps:** open Market settings of a tribe whose market takes XLM.
- **Expected:** "Now: XLM".
- **Actual:** "Now: CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", while the select under
  it said XLM.
- **Root cause and fix:** the same defect as BUG-W09-1, found by W11 and W09 in parallel. It is fixed
  once, by BUG-W09-1's change (`knownAssetCode` and the `assetCode` on the market's setting values);
  W11 carries no code of its own for it.
- **Regression test:** BUG-W09-1's tests in `lib/proposal-actions/catalog.test.ts` and
  `lib/proposal-call.test.ts`; W11's Market settings @matrix case ("Now: XLM").

### BUG-W11-2 · A holder action's review widened the token page past the screen
- **Flow:** W14, a token page's "Your token" form, Review. Desktop (the right column), and any
  width where the column is narrower than a Stellar address.
- **Severity:** P3 (the page scrolled sideways by 19px and the four choices were clipped).
- **Steps:** on a token you hold, choose Send, enter a G-address, press Review.
- **Expected:** the summary wraps inside the card.
- **Actual:** "Transfer token #0 to G…" did not wrap; the card grew to the address's width and the
  page scrolled horizontally.
- **Root cause:** the panel `card` and `review` grids used an implicit `auto` column, whose minimum
  is the widest unbreakable word, and `reviewTitle` didn't allow breaking inside a word.
- **Fix:** `components/ui/panel-styles.ts`: both grids get one `minmax(0, 1fr)` column and
  `reviewTitle` wraps anywhere.
- **Regression test:** W14's "token form reaches the review" @matrix case (no horizontal scroll with
  the review open, at every viewport).

### BUG-W11-3 · "Cancel token approval" said the contract can't show the approval
- **Flow:** W14, a token page's "Your token" form, Cancel token approval.
- **Severity:** P2.
- **Steps:** approve a wallet for one token, then choose Cancel token approval.
- **Expected:** the form shows who is approved now, or that no one is.
- **Actual:** "The current spender isn't shown because the contract doesn't expose it." The token
  has had `get_approved` for some time, so the member couldn't see what they were cancelling, and
  could pay a fee to cancel nothing.
- **Root cause:** the copy (and a code comment in `lib/token-holder/actions.ts`) predates
  `get_approved` in the token bindings.
- **Fix:** `components/token-holder/holder-controls.tsx` reads `get_approved` for the token when
  Cancel token approval is chosen: "Approved now" with the address, or "No one is approved to move
  this token right now" with Review disabled. It reads again after a confirmed action.
- **Regression test:** W14's approve-then-cancel @chain case asserts "Approved now" before the
  cancel and `get_approved` is empty after it.

### BUG-W11-4 · A pool proposal's summary left out the asset and the sales limit
- **Flow:** W11, Market settings, Propose a quick-buy pool: the add-to-proposal check, the composer,
  and the proposal page all use the action summary.
- **Severity:** P2 (members vote on terms the summary didn't state).
- **Steps:** propose a pool of 3 tokens at 1 XLM, 1 per wallet, 1 sale every 24h.
- **Expected:** "Open a quick-buy pool: 3 tokens at 1 XLM each, at most 1 per wallet and 1 sold
  every 24h, closing …".
- **Actual:** "Open a quick-buy pool: 3 tokens at 1, at most 1 per wallet, closing …": no asset, and
  no word of the per-period limit.
- **Root cause:** `getProposalActionSummary` in `lib/proposal-call.ts` printed only some of the
  pool's fields.
- **Fix:** the summary names the asset (its code when known, else its contract id) and the sales
  limit and period.
- **Regression test:** `lib/proposal-call.test.ts` ("summarises a pool with its asset and sales
  limit"); W11's pool proposal case checks the add-to-proposal dialog.

### BUG-W11-5 · A second holder action right after the first failed on chain
- **Flow:** W14, members-only delegation: delegate to a member, then at once "Vote for myself
  again". Any two holder actions (send, delegate, approve, cancel approval) in quick succession.
- **Severity:** P2 (the member pays a network fee for a transaction that can't succeed, and sees
  "Transaction … failed on-chain").
- **Steps:** on a token page, delegate to another member and wait for Confirmed; press Do something
  else, Vote for myself again, Review, Sign and send.
- **Expected:** the second delegation lands.
- **Actual:** the transaction failed with "trying to access contract data key outside of the
  footprint" for the new delegate's `DelegateCheckpoint`.
- **Root cause:** `/api/dao/<id>/tokens/prepare` simulated the second delegation on the ledger that
  held the first one (or an earlier one). The votes library writes one checkpoint per account per
  ledger: simulated in that ledger, the new delegate's checkpoint is updated in place, but the real
  transaction lands in a later ledger and writes a new checkpoint key the footprint doesn't include.
- **Fix:** the holder form remembers the ledger of its last confirmed action and sends it as
  `afterLedger`; `prepareHolderAction` (`lib/token-holder/actions.ts`) simulates again, up to five
  times two seconds apart, until the simulation's `latestLedger` is past it, then asks the member to
  wait a few seconds instead of handing over a transaction bound to fail.
- **Regression test:** `lib/token-holder/actions.test.ts` ("simulates again until RPC has the ledger
  of the last confirmed action"); W14's members-only @chain case.

### BUG-W11-6 · A token the Treasury holds showed a bare contract address as its holder
- **Flow:** W11, the token page of a token the Treasury bought (`/dao/<tribe>/token/<id>`), "Held by".
  Every viewport and theme.
- **Severity:** P3.
- **Steps:** after a Treasury purchase executes, open the bought token's page.
- **Expected:** "Held by" names the Treasury, as the member directory does.
- **Actual:** "CBW6…HND2" with "Read live from the token contract": nothing said it was the tribe's
  own Treasury (the walkthrough's first check only passed because the navigation's "Treasury" link
  matched, which is hidden on phones, so the mobile rotation caught it).
- **Root cause:** only the member directory mapped the tribe's contracts to names, in a local table.
- **Fix:** `lib/member-directory/system-holders.ts` (`systemHolderName`) names the Treasury, Auction,
  and Marketplace; the directory and the token page's "Held by" both use it ("Treasury (tribe
  contract)").
- **Regression test:** `lib/member-directory/system-holders.test.ts`; W11's Treasury purchase case
  checks the "Held by" region.

### BUG-W07-1 · The inline confirmation has no accessible name
- **Flow:** W08, cancel by the proposer (proposal page, Cancel proposal). Every viewport and theme;
  every `ConfirmAction` (artwork, platform factory, proposal cancel).
- **Severity:** P3 (screen readers announce an unnamed "dialog" before a destructive action).
- **Steps:** as the proposer of a pending proposal, press Cancel proposal.
- **Expected:** a dialog named "Cancel this proposal?", described by its consequence.
- **Actual:** `role="dialog"` with no `aria-labelledby` or `aria-describedby`.
- **Root cause:** Ark's popover links the content to its title only when it has seen the title
  mounted. `ConfirmAction` mounts the content lazily inside a portal, so Ark never links them.
- **Fix:** `components/ui/confirm-action.tsx` gives the title and description ids (`useId`) and sets
  `aria-labelledby` and `aria-describedby` on the content itself.
- **Regression test:** W08's cancel case finds the confirmation by role and name
  (`getByRole('dialog', { name: 'Cancel this proposal?' })`). Vitest runs in node with no DOM, so the
  open popover can't be rendered at unit level.

### BUG-W07-2 · On a phone, a suggested proposal title widens the composer past the screen
- **Flow:** W07, composer with a payment action. Mobile (375px), both themes.
- **Severity:** P2 (the page zooms out; the action sheet then opens off to one side and its button
  is covered).
- **Steps:** on a phone, start a proposal, add "Pay someone" to a G… address, then add another action.
- **Expected:** the page stays 375px wide; "Suggested from the actions: Send 1 XLM to G…" wraps.
- **Actual:** the layout viewport grows to about 468px to fit the 56-character address; the next
  "Set up the action" sheet opens shifted left and "Add to proposal" can't be pressed.
- **Root cause:** `FieldHelperText` (and field errors) wrapped long words with the global
  `overflow-wrap: break-word`, which breaks a word only after it has set the min-content width, so the
  grid column grew to the address.
- **Fix:** `components/ui/field.tsx` sets `overflow-wrap: anywhere` on helper and error text.
- **Regression test:** `expectNoHorizontalScroll` (`apps/e2e/src/fixtures.ts`) now also fails when
  the layout viewport is wider than the screen, which a mobile browser does instead of scrolling;
  W07's composer case checks it after three actions at every viewport.

### BUG-W07-3 · At tablet width the floating Reference button covers Submit proposal
- **Flow:** W07, composer review step. Tablet (768×1024), both themes.
- **Severity:** P1 at tablet width (the proposal can't be submitted without scrolling the button away,
  and at the page's end it can't be).
- **Steps:** on a tablet, write a proposal and press Next: review.
- **Expected:** Back and Submit proposal are both pressable.
- **Actual:** the fixed "Reference" button sat over the right end of the action row, on Submit
  proposal.
- **Root cause:** the review step's Reference trigger was `position: fixed` at the bottom right,
  offset by the tab bar's height. Between md and lg there is no tab bar, so it landed on the page's own
  action row.
- **Fix:** `app/dao/[daoId]/proposals/create/page.tsx` puts the trigger in the review step's action
  row, next to Submit proposal, hidden from lg where the rail is always shown.
- **Regression test:** W07's composer case (`w08-proposal-states.spec.ts`, every viewport) presses
  Submit proposal on the review step; Playwright refuses a click on a covered button.

### BUG-W06-1 · An unreachable claim list shows members a gateway status code
- **Flow:** W12, claim from a list whose published file no gateway returns. All viewports and themes.
- **Severity:** P2.
- **Steps:** open a claim list whose `tree_uri` isn't pinned (or while IPFS gateways are down), then
  open Claims.
- **Expected:** "Claim list unavailable" says in words that the published list couldn't be loaded,
  then points to the proof file.
- **Actual:** "Claim list unavailable · 530 You can still claim with a proof file from the
  organizer." The reason was the last gateway's HTTP status (or a raw timeout message).
- **Root cause:** `fetchJson` in `apps/web/src/lib/minter/claim-list.ts` threw `${response.status}`
  for a failed gateway and rethrew the last gateway's error as the member-facing reason.
- **Fix:** every fetch failure (status, timeout, network error, a body that isn't JSON) moves on to
  the next gateway; when none answers, the reason is "The published list couldn't be loaded from
  IPFS." A too-large file keeps its own reason.
- **Regression test:** `apps/web/src/lib/minter/claim-list.test.ts`; W12 asserts the card's text.

### BUG-W06-2 · An unreachable claim list holds the Claims page for up to a minute and a half
- **Flow:** W12, the Claims page of a tribe with a list whose file no gateway returns (found at mobile,
  where the page was still loading when the check ran). All viewports and themes.
- **Severity:** P2.
- **Steps:** open Claims for a tribe with such a list, signed out or in.
- **Expected:** the lists show within seconds, marked "Claim list unavailable", with the proof file
  fallback.
- **Actual:** "Checking what you can claim…" for up to 105 seconds, every minute (the failure is
  remembered for 60s). The proof file fallback only shows once the lists load, so it was out of reach too.
- **Root cause:** `fetchJson` in `apps/web/src/lib/minter/claim-list.ts` tried the seven gateways one
  after another with a 15s timeout each.
- **Fix:** ask every gateway at once, take the first JSON answer, and abort the rest, all within one
  15s budget.
- **Regression test:** `apps/web/src/lib/minter/claim-list.test.ts` (one budget, every gateway asked
  at once); W12's signed-out @matrix check waits one budget, not more.

### BUG-W06-3 · Past claims says "1 tokens"
- **Flow:** W12, Past claims after a one-token claim. All viewports and themes.
- **Severity:** P3.
- **Expected:** "1 token from Claim list 2".
- **Actual:** "1 tokens from Claim list 2".
- **Root cause:** the row in `apps/web/src/components/minter/claims.tsx` always used the plural.
- **Fix:** the singular for one token.
- **Regression test:** `apps/web/src/components/minter/claims.test.tsx` ("Past claims"); W12 asserts the row.

### BUG-W06-4 · A settled auction doesn't reach Past auctions until a reload
- **Flow:** W06, settle from the Auction page. Desktop dark (chain run); the hook is the same at every
  viewport.
- **Severity:** P3.
- **Steps:** after the end, press Settle and start the next auction, then stay on the page.
- **Expected:** the settled token and its winner appear under Past auctions.
- **Actual:** the next auction shows (it polls every 15s) but Past auctions stays at the earlier
  token until the page is reloaded. It refetched once, right after confirmation, which is usually
  before the indexer has the settlement.
- **Root cause:** `useAuctionHistory` in `apps/web/src/lib/auction-history/hooks.ts` had no refresh;
  the page only remounts it after its own transactions.
- **Fix:** the first page refetches every 30s, like the current auction does.
- **Regression test:** `apps/web/src/lib/auction-history/hooks.test.ts`; W06 waits for the token under
  Past auctions without a reload.

### BUG-CAP-1 · "Add a link" is announced as "Links"
- **Flow:** docs capture, Create → Identity (and Manage → Tribe profile) with no links yet. All viewports.
- **Severity:** P3 (accessibility).
- **Expected:** the button reads "Add a link".
- **Actual:** its accessible name was "Links". With no links, the field label pointed at the add button,
  and a label names the control it points at.
- **Root cause:** `htmlFor` in `apps/web/src/components/admin/profile-links-editor.tsx` fell back to the
  add button.
- **Fix:** with no links the label points at nothing; once a link exists it labels the first field.
- **Regression test:** the docs capture spec `apps/e2e/capture/01-create.capture.ts` finds the button by
  its own name.

### BUG-CAP-2 · Creating or launching a tribe toasts "DAO creation envelope accepted"
- **Flow:** docs capture, Create → Create tribe, and Setup → Launch. All viewports.
- **Severity:** P3 (copy).
- **Expected:** plain words, in line with the other transaction toasts ("Proposal sent", "Vote sent").
- **Actual:** "DAO creation envelope accepted" and "DAO launch envelope accepted", with "Saved …" variants
  on a resend. They use jargon ("envelope") and the DAO term the copy avoids.
- **Fix:** "Creating your tribe" and "Launching your tribe" in `apps/web/src/lib/use-dao-deployment.ts`.
- **Regression test:** none; the docs capture shows the toast when a shot keeps toasts.

### BUG-CAP-3 · Opening a claim list can't publish it to IPFS
- **Flow:** docs capture, Claims → Open a claim list (a free list or a launch drive), with uploads on.
- **Severity:** P1. No claim list can be opened in the app where uploads are on.
- **Expected:** "Publish the full list to IPFS" uploads the JSON list.
- **Actual:** Pinata refuses it: "Presigned URL does not grant permissions to upload detected MIME type:
  application/json".
- **Root cause:** `createSignedUploadUrl` in `apps/web/src/lib/pinata-service.ts` gave only the two
  image types their own policy; a claim list fell through to the artwork folder's `directory` policy.
- **Fix:** a claim list gets its own policy (`application/json`, 12 MB) from `UPLOAD_POLICIES`.
- **Regression test:** `apps/web/src/lib/pinata-service.test.ts`.

### BUG-CAP-4 · "1 tokens for you", "1 claims so far", and "1 votes"
- **Flow:** docs capture: Claims, with one token on the list and one claim made; the composer's
  For reference → Members list, for a member with one vote.
- **Severity:** P3 (copy).
- **Fix:** the singular for one, in `apps/web/src/components/minter/claims.tsx` and
  `apps/web/src/components/proposal/proposal-context-rail.tsx`.
- **Regression test:** none yet; the claims shots show it.

### BUG-CAP-5 · Smaller findings from the capture (index)
The screenshot capture and its audit logged these together. Each one now has an entry of its own below,
apart from two that were fixed or closed elsewhere:
- **The top bar** was transparent (commit 0d5f0cd), so page text showed under the tribe switcher and the
  avatar when a page scrolled. Fixed in #103: it is translucent again (88% canvas with a 12px blur,
  `apps/web/src/components/shell/shell-frame.tsx`). It also explains a platform-page shot where the bar
  looked about 70px too low on a phone; checked again after the fix, it sits at the top.
- **Dates follow the reader's locale** ("Dec 3, 2026" for an en-US browser). Closed by design: a global
  audience should read dates in their own format, and British spelling applies to words. Text that every
  voter reads (a proposal's action summaries) uses one fixed UTC form instead (BUG-CAP-9).

### BUG-CAP-6 · The List for sale dialog said "Step 3 of 2", and clipped its step labels
- **Flow:** W10, List for sale, after both steps. Phones (the counter); desktop (the labels).
- **Severity:** P2.
- **Root cause:** `ProgressSteps` (`apps/web/src/components/ui/progress-steps.tsx`) printed "Step
  {current + 1} of {total}" past the last step, and kept every label on one line with an ellipsis.
- **Fix:** past the last step it says "All 2 steps done"; labels wrap to a second line.
- **Regression test:** `apps/web/src/components/ui/progress-steps.test.tsx`.

### BUG-CAP-7 · "In this proposal (2 actions)" showed one row
- **Flow:** the composer with a pool or a Treasury purchase (each is one item of two steps). All viewports.
- **Severity:** P2.
- **Root cause:** a multi-step item started folded, so the heading's count and the rows disagreed.
- **Fix:** a multi-step item starts open, showing its numbered steps; it can still be folded
  (`apps/web/src/lib/proposal-actions/components/proposal-action-queue.tsx`).
- **Regression test:** the capture's marketplace/pools/08 and treasury-purchases/03 show the steps.

### BUG-CAP-8 · The pool buy dialog named the Treasury by its full contract id
- **Flow:** W11, Buy from a quick-buy pool; also Give back to the Treasury and Approve the Treasury.
- **Severity:** P2.
- **Fix:** the summaries name it short, "the tribe Treasury (CCJC…Q6EB)" (`lib/marketplace/actions.ts`,
  `lib/token-holder/actions.ts`). The wallet still shows the full transaction.
- **Regression test:** `apps/web/src/lib/token-holder/actions.test.ts` (summary wording).

### BUG-CAP-9 · A pool's steps showed a contract id and an ISO timestamp
- **Flow:** the composer and proposal pages for a pool. All viewports.
- **Severity:** P2.
- **Actual:** "Raise the mint allowance of CCCIPL… by 3 tokens" and "closing 2026-12-04T12:30:00.000Z".
- **Fix:** the pool's grant names "the market", any other module is shortened ("CCCI…6CNY"), and closing
  times read "4 Dec 2026, 12:30 UTC", one fixed form for every voter (`apps/web/src/lib/proposal-call.ts`).
- **Regression test:** `apps/web/src/lib/proposal-call.test.ts`, `proposal-actions/admin-actions.test.ts`.

### BUG-CAP-10 · "Quorum reached (5 of 1)" read backwards
- **Flow:** any proposal page past quorum. All viewports.
- **Severity:** P2.
- **Fix:** "Quorum reached: 5 votes, 1 needed" (`apps/web/src/components/proposal/proposal-vote-summary.tsx`).
- **Regression test:** `apps/web/src/components/proposal/proposal-vote-summary.test.tsx`; W07 asserts it.

### BUG-CAP-11 · Manage kept "Required" on finished setup steps
- **Flow:** a tribe in setup, after artwork and founder tokens are done. The Manage menu and overview.
- **Severity:** P2.
- **Root cause:** the menu read a fixed list of required sections, never the checklist.
- **Fix:** during setup the menu and the overview read the launch checklist (`useLaunchPlan`); a done step
  shows Done (`components/admin/manage-nav.tsx`, `app/dao/[daoId]/admin/layout.tsx`, and `page.tsx`).
- **Regression test:** none at unit level; the setup shots show it.

### BUG-CAP-12 · Founders were offered Manage during setup
- **Flow:** a tribe in setup, signed in as a founder who isn't the launch admin.
- **Severity:** P2.
- **Root cause:** `canManage` in `apps/web/src/hooks/use-dao-membership.ts` was true for any member.
- **Fix:** in setup only the launch admin is offered Manage (nothing can be voted on yet); after launch,
  members.
- **Regression test:** `apps/web/src/lib/dao-nav.test.ts` covers the nav from `canManage`.

### BUG-CAP-13 · A multi-step flow left its first toast spinning
- **Flow:** Claims, open a free list (two signatures). All viewports.
- **Severity:** P2.
- **Root cause:** each `tx.start` in `apps/web/src/lib/transaction-feedback.ts` made a new toast and
  forgot the previous one.
- **Fix:** a second start moves the same toast on, while it is still on screen.
- **Regression test:** `apps/web/src/lib/transaction-feedback.test.ts`.

### BUG-CAP-14 · The Link field showed the contract id before the link loaded
- **Flow:** Manage, Tribe profile, opened by id. Phones (it also overflowed).
- **Severity:** P2.
- **Fix:** "Loading the link…" until the Manager answers, and long values wrap
  (`apps/web/src/components/admin/community-profile.tsx`).
- **Regression test:** none at unit level.

### BUG-CAP-15 · Action sentences showed full account addresses
- **Flow:** the composer, its review, and the draft bar. Phones especially.
- **Severity:** P2.
- **Fix:** Send, Give, and Mint sentences name accounts short ("GAKU…OAEP"); each action's details keep the
  full address (`apps/web/src/lib/proposal-call.ts`).
- **Regression test:** `apps/web/src/lib/proposal-call.test.ts`; W07 and W08 assert the summaries.

### BUG-CAP-16 · The CSV row cut the file name on phones
- **Fix:** Replace and Remove wrap under the name when there's no room
  (`apps/web/src/components/minter/claim-csv-input.tsx`). **Severity:** P3.

### BUG-CAP-17 · The contract rows' badges didn't line up on phones
- **Fix:** a right-aligned version column and a narrower status column under md
  (`apps/web/src/components/admin/contract-updates.tsx`). **Severity:** P3.

### BUG-CAP-18 · The legal summary preview showed two lines
- **Root cause:** `maxH: '120'` and `borderColor: 'line'` aren't tokens, so the box had no real height or
  border. **Fix:** `min(36rem, 70vh)` and the `rule` colour; the scrollable box takes keyboard focus
  (`apps/web/src/components/admin/legal-export.tsx`). **Severity:** P3.

### BUG-CAP-19 · Empty required fields showed the error border before anyone typed
- **Flow:** any form with a required field (the composer's Title first). All viewports.
- **Severity:** P3.
- **Root cause:** the input recipe's `_invalid` matched the native `:invalid`.
- **Fix:** the error border shows for `aria-invalid`, `data-invalid`, or `:user-invalid` only
  (`packages/design-tokens/src/recipes.ts`).

### BUG-CAP-20 · The Market settings bar covered listings on phones
- **Fix:** a secondary page link stays in the header on phones (`actionsPlacement="inline"` on
  `PageHeader`/`PageSection`); the Market page uses it. **Severity:** P3.

### BUG-CAP-21 · Manage pages showed their button twice on phones
- **Fix:** with the sticky bar showing it, the inline copy hides under md
  (`components/admin/community-profile.tsx`, `auction-settings-builder.tsx`). **Severity:** P3.

### BUG-CAP-22 · An empty Why box said "46 used"
- **Fix:** the line says the title, the reason, and the links share the byte budget
  (`app/dao/[daoId]/proposals/create/page.tsx`). **Severity:** P3.
- **Reopened (rerun, 2026-11-20):** the first fix kept the count, so an empty box still read "(46 used)":
  the budget includes fixed framing. The count now shows only past three quarters of the budget, as
  "(N left)", or as "(N over)" past it.

### BUG-CAP-23 · A pool card showed an empty square
- **Fix:** on its own tribe's pages a pool card shows the tribe's image, marked New
  (`apps/web/src/components/marketplace/listing-card.tsx`). **Severity:** P3.

### BUG-RUN-1 · Adding a payout said "Check the recipient" but showed only "GBHR…6DPJ"
- **Flow:** W13, Treasury → Send funds → Add the payout to proposal; any payment or token gift to an
  account. All viewports. Found by the walkthrough rerun on 2026-11-20.
- **Severity:** P2.
- **Root cause:** BUG-CAP-15 shortened account addresses in action sentences, and the "Add this to your
  proposal?" check shows only those sentences, under a warning to check the recipient.
- **Fix:** the check lists each recipient's full address beneath the sentence, in mono, wrapping
  (`apps/web/src/components/proposal/propose-action-dialog.tsx`).
- **Regression test:** `apps/web/src/components/proposal/propose-action-dialog.test.ts`; W13 asserts the
  full address in the check.

### BUG-RUN-2 · A mint allowance made in the composer named the market by its contract id
- **Flow:** W09, the composer's "Change a mint allowance", picking "Marketplace (quick-buy pools)". The
  suggested title read "Raise the mint allowance of CDT5…C2Y6 by 2 tokens".
- **Severity:** P2.
- **Root cause:** BUG-CAP-9 named the market only for the allowance a pool adds from Manage → Market; the
  composer's own form left `moduleName` empty.
- **Fix:** the allowance step names the tribe's own modules wherever it is made: "the market", "the
  auction", or "the claim lists" (`apps/web/src/lib/proposal-actions/membership-actions.tsx`).
- **Regression test:** `apps/web/src/lib/proposal-actions/membership-actions.test.ts`.

### BUG-RUN-3 · The composer's member reference listed the tribe's contracts as members
- **Flow:** the composer's For reference → Members. Rows read "CBYT…P3EC, 0 votes".
- **Severity:** P3.
- **Fix:** the Treasury, Auction, and Marketplace contracts are named "Treasury (tribe contract)" and so on,
  as on the Members page (`apps/web/src/components/proposal/proposal-context-rail.tsx`, through
  `systemHolderName`).

### BUG-RUN-3a · The composer's member reference showed "1 vote" for every member of an NQG tribe
- **Flow:** the composer's For reference → Members on a tribe that votes with NQG scores. Found on
  2026-12-06 during the NQG UI review.
- **Severity:** P2.
- **Root cause:** the panel showed the index's token votes, which an NQG tribe doesn't use; each member's
  votes are their NQG score, read from the vote source.
- **Fix:** on a tribe with a vote source, each row shows tokens and links to the member's profile, which
  shows their votes (`apps/web/src/components/proposal/proposal-context-rail.tsx`).
- **Regression test:** `apps/web/src/components/proposal/proposal-context-rail.test.tsx`.

### BUG-RUN-4 · Some walkthrough tribes showed "Artwork unavailable"
- **Flow:** dev.tribes.build, tokens of the script-deployed fixture tribes (e2e-w07, e2e-w09, e2e-w11-2, and
  others). Not the app: the starter collection that founders pick renders.
- **Severity:** P3 (test fixtures only).
- **Root cause:** the fixture template `configs/e2e-testnet-dao.json`, copied into each walkthrough
  config, listed a third background, `bg-gray`, that the starter collection on IPFS doesn't have. A token
  that drew it had a layer no gateway could serve, and the renderer fell back.
- **Fix:** `bg-gray` removed from the template and the 12 configs made from it. Fixture tribes already on
  chain keep their art as deployed.

### BUG-NQG-1 · NQG votes showed in the vote source's raw units
- **Flow:** dev.tribes.build, `release-061-nqg`: the proposals list, the home page's proposals, and a
  proposal's tally, quorum line, and votes read "359,200,000,000" for a score total of 359.2. Voting rules
  read "Votes needed to propose: 1000000000". Found by the NQG UI review on 2026-12-06.
- **Severity:** P1.
- **Root cause:** an NQG vote source counts in units with 9 decimal places. The profile, the membership
  card, and the vote panel scaled them; the tallies, the quorum, the vote history, the threshold, and the
  legal export did not.
- **Fix:** `formatVoteCount` (`apps/web/src/lib/vote-format.ts`) shows votes in the tribe's units
  everywhere they are counted, from `useVoteDecimals`.
- **Regression test:** `apps/web/src/lib/vote-format.test.ts`,
  `apps/web/src/components/proposal/proposal-vote-summary.test.tsx`, `lib/legal-export/bundle.test.ts`.

### BUG-NQG-2 · "Votes needed to propose" took raw units after launch on an NQG tribe
- **Flow:** the composer's **Change a setting · Votes needed to propose**, and Voting rules in Setup, on
  a tribe that votes with NQG scores. Typing 2 set a threshold of 0.000000002 votes.
- **Severity:** P1.
- **Root cause:** the create flow scales the threshold by the vote source's decimals; the setting form
  after it did not.
- **Fix:** `ProposalThresholdSettingForm` edits whole votes and keeps the Governor's units in the draft,
  with the decimals so its summary reads "Require 2 votes" (`components/proposal-actions/setting-forms.tsx`).
- **Regression test:** `lib/proposal-actions/catalog.test.ts`, `lib/proposal-call.test.ts`.

### BUG-NQG-3 · Voting rules called an NQG tribe token-weighted while it loaded
- **Flow:** Manage → Voting rules on an NQG tribe: "Token-weighted" for a second, then "an approved vote
  source", then the NQG card. The members list also offered a sort by token votes.
- **Severity:** P2.
- **Fix:** the card waits for the Governor and the adapter (`components/admin/vote-source-card.tsx`); the
  members list has no vote sort on a tribe with a vote source; the home membership card shows the NQG
  round note without a wallet.
- **Regression test:** `components/admin/vote-source-card.test.tsx`,
  `components/dao-home/membership-card.test.tsx`.

### BUG-NQG-4 · After a vote dropped NQG's latest round, Voting rules said "Up to date"
- **Flow:** Manage → Voting rules on a tribe made on contracts 0.7.0, after a proposal dropped a copied
  round (NQG-01). Found by the NQG UI review on 2026-12-06.
- **Severity:** P2.
- **Root cause:** the vote source refuses a dropped round with `RoundNotNewer`, the same error as a round
  that already counts, so the card read "Up to date: NQG's latest round already counts".
- **Fix:** the sync status compares NQG's current round with the round that counts and names a dropped
  round (`droppedRound`, `apps/web/src/lib/nqg-sync-chain.ts`).
- **Regression test:** `lib/nqg-sync-chain.test.ts`, `components/launch/nqg-scores-action.test.tsx`.

### BUG-NQG-5 · A failed read made an NQG tribe in setup look token-weighted and ready to launch
- **Flow:** the launch checklist of an NQG tribe in Setup while the RPC fails `vote_source()`.
- **Severity:** P2.
- **Root cause:** any `vote_source()` failure was read as an old Governor that votes with the token, so
  the "Bring in voting power" step disappeared and Launch turned on; the Manager then refused it.
- **Fix:** only a missing function means an old Governor; any other failure keeps the step blocked
  (`apps/web/src/components/create-dao/launch-readiness.ts`).
- **Regression test:** `components/create-dao/launch-readiness.test.ts`.

### BUG-NQG-6 · The create flow kept an NQG wait the Manager would refuse after a pace change
- **Flow:** `/create`, Voting step, NQG chosen, then a slower voting pace. The wait stayed at the old
  minimum, and the error appeared only at Continue. A failed read of the NQG contract also said it
  wasn't an NQG contract.
- **Severity:** P3.
- **Fix:** a wait at the old minimum, or now too short, moves to the new minimum (`nqgDelayForTimings`,
  `apps/web/src/lib/nqg.ts`); a failed read says so (`components/create-dao/GovernanceStep.tsx`).
- **Regression test:** `lib/nqg-activation-delay.test.ts`, `components/create-dao/GovernanceStep.test.tsx`.

### BUG-080-1 · Bidding closed on every auction from before sale gates
- **Flow:** W06, a member bids on a tribe whose Auction predates sale gates (0.4.0 to 0.6.x).
- **Viewport and theme:** all.
- **Severity:** P1.
- **Steps:** open the auction of a tribe on a pre-0.7.0 Auction and connect a wallet. The page says "We
  couldn't check who can bid" and the bid button does nothing; the server logs "Attempted to call
  isMissingFunction() from the server".
- **Root cause:** the gate route imported `isMissingFunction` from `lib/vote-source.ts`, a `'use client'`
  module. On the server that import is a client reference that throws when called, which happens exactly
  when the Auction has no `gate()`.
- **Fix:** the helper moves to `apps/web/src/lib/missing-function.ts`, a plain module, for the gate route,
  the sale-gate client, `close-list.ts`, and the launch checklist.
- **Regression test:** `lib/server-client-boundary.test.ts` fails if an API route or server module imports
  from a client module; W06 on chain.

### BUG-080-2 · Errors raised inside a proposal's actions showed as raw contract codes
- **Flow:** W23 and W24, executing a veto or vetoer proposal that the fast-track gate refuses; any action
  that fails inside `treasury.execute` or `propose`.
- **Severity:** P2.
- **Steps:** execute a normal veto proposal while the fast track is on. The toast reads
  `Error(Contract, #7529)` with no explanation.
- **Root cause:** `getContractErrorMessage` dropped a code owned by a contract other than the one the app
  called, but a proposal's actions run in other contracts (the Governor's 7529 and 7530 arrive through
  the Treasury).
- **Fix:** codes are unique across contracts, so the code alone picks the message
  (`apps/web/src/lib/contract-errors.ts`). The messages also lose their Rust enum names.
- **Regression test:** `lib/contract-errors.test.ts` (nested-call codes, and no enum name in any message).

### BUG-080-3 · The fast-track summary said every proposal could pass early
- **Flow:** W24, the create flow's Review step, Setup, and Manage → Voting rules with early decision off.
- **Severity:** P2.
- **Steps:** turn the fast track on with early decision off. The summary reads "75% of all votes For
  passes a proposal early", but only urgent proposals use the threshold.
- **Fix:** "Urgent proposals need 75% of all votes For to pass", then either "Normal proposals that
  reach 75% pass early too" or "Normal proposals keep the full timings"
  (`components/proposal-actions/fast-track-fields.tsx`, `lib/proposal-call.ts`).
- **Regression test:** W24.

### BUG-080-4 · A vetoer chosen at creation was lost before Setup could name it
- **Flow:** W23, create a tribe with "Name a vetoer", then open Setup.
- **Severity:** P1.
- **Steps:** choose a vetoer in the create flow and create the tribe. Once the tribe is indexed, the
  creation draft is retired, and the vetoer choice went with it (it isn't part of `create_dao`).
  Setup's Veto row read "No vetoer … Done" instead of offering to name the chosen vetoer.
  A second cause hid it sooner: Setup never loaded the creation store, which skips hydration, so a
  Setup page opened directly (a reload or a link) saw no creation record at all. The private-sale
  choices read from it went missing the same way.
- **Fix:** Setup loads the creation and launch-preference stores (`components/launch/launch-setup.tsx`).
  Retiring the draft keeps the vetoer choice in the saved launch record, and Setup reads it from
  there (`components/drafts/retire-created-draft.ts`, `components/launch/setup-veto.tsx`).
- **Regression test:** `retire-created-draft.test.ts`; W23 chain walk.

### BUG-080-5 · Percentage fields dropped any value out of range without a word
- **Flow:** `/create`, Voting step, fast track on; Manage → Voting rules, **Change the fast track** and
  **Quorum**.
- **Severity:** P2.
- **Steps:** in **For votes needed**, delete the "7" of "75.00". The field refuses "5.00" and keeps 75:
  it can only be changed with the spinner, and the "Choose more than 50%" error can never show.
- **Root cause:** `PercentageInput` returned early for a value outside min and max, and the field is
  controlled, so the typed text was thrown away.
- **Fix:** the field keeps the typed text, passes every number on so the form's own validation refuses
  it, and shows why under the field, with `aria-invalid` and `aria-describedby` so the create flow's
  focus on the first invalid field finds it. The summary says "75% of all votes", not basis points
  (`apps/web/src/components/admin/percentage-input.tsx`, `components/proposal-actions/fast-track-fields.tsx`,
  `components/proposal-actions/setting-forms.tsx`).
- **Regression test:** `components/admin/percentage-input.test.tsx`.

### BUG-080-6 · The vetoer in Setup: proposal rules, a blank current value, and a missing lapse
- **Flow:** W23, Setup, Manage → Voting rules and the launch checklist's Veto row.
- **Severity:** P2.
- **Steps:**
  - In Setup, **Change the vetoer** applied the proposal rule to the end date ("Choose a date after this
    proposal can run…") and said the change was an urgent proposal the vetoer could veto, though the
    launch admin signs it at once. Its current value read "Now: —".
  - With an active vetoer, the checklist didn't mention a nomination that had lapsed.
  - The checklist and the create flow said the vetoer accepts "from the launch checklist", but only the
    launch admin sees that checklist; a vetoer accepts in Manage → Voting rules.
  - The **Can veto until** fields are in local time, while the checklist shows UTC, and didn't say so.
- **Fix:** the setting card passes `direct` to the form and its validation: "Choose a date at least an
  hour from now", with the urgent and veto-this-proposal lines hidden. The card shows the vetoer and
  its end date. The checklist appends "The nomination of … lapsed before it accepted" and says where a
  named vetoer accepts. The date fields say "In your local time." The Vetoer card's copy depends on
  whether the tribe has launched, and it and the Fast track card show a loading line instead of nothing
  (`lib/proposal-actions/vetoer-actions.tsx`, `lib/proposal-actions/types.ts`,
  `components/proposal-actions/setting-action-card.tsx`, `app/dao/[daoId]/admin/governance/page.tsx`,
  `components/admin/vetoer-card.tsx`, `components/admin/fast-track-card.tsx`,
  `components/create-dao/launch-readiness.ts`, `components/create-dao/GovernanceStep.tsx`).
- **Regression test:** `lib/proposal-actions/vetoer-actions.test.ts`,
  `components/create-dao/launch-readiness.test.ts` (the veto row beside an active vetoer).

### BUG-080-7 · Safeguards missing from the launch confirm and the fast-track form
- **Flow:** W23 and W24, Setup → Launch; Manage → Voting rules after launch.
- **Severity:** P2.
- **Steps:** launch a tribe with the fast track on, or with a named vetoer that hasn't accepted. The
  confirm lists neither, though launch clears the nomination and the founders hold every vote. After
  launch, a proposal that turns the fast track on clears a pending vetoer nomination
  (`set_fast_track`), and the form didn't say so.
- **Fix:** the confirm says how fast an urgent proposal can run, that the founders hold all the votes
  until others join, and that launch clears an unaccepted nomination
  (`components/launch/launch-card.tsx`). The fast-track form warns "Turning it on clears the pending
  vetoer nomination" (`lib/proposal-actions/fast-track-actions.tsx`).
- **Regression test:** W23 and W24 walkthroughs.

### BUG-080-8 · Create, launch and Manage copy: overstated veto, jargon, and two names for one role
- **Flow:** W01 create, W23 and W24, Setup, Manage → Voting rules, Platform.
- **Severity:** P3.
- **Steps and fix, by string:**
  - "Members can always veto a proposal by vote … This can't be turned off" overstated the veto by vote,
    which needs the fast-track threshold while the fast track is on. One shared sentence now
    (`VETO_BY_VOTE`, `lib/fast-track.ts`) in the create flow, Review, the checklist and the Vetoer card.
  - "Your setup admin rights pass to the tribe treasury" and "Reconnect the setup admin on the DAO
    network" now say "launch admin" and "this tribe's network" (`components/launch/launch-card.tsx`,
    `app/dao/[daoId]/admin/founders/page.tsx`, `components/create-dao/ArtworkSetup.tsx`).
  - Launch issues no longer say "Pending DAO admin rights could not be verified on this Manager", "Token
    admin no longer belongs to the launch administrator" or "DAO network does not match the configured
    Manager" (`components/create-dao/launch-readiness.ts`).
  - Voting rules: the restricted view says "Only the launch admin can change voting rules" to a
    connected wallet; **Current rules** lists the rules instead of only a Live values badge; "Missing
    governor contract id…" and "—" are gone; the voting period is "Voting period" everywhere.
  - Contract errors: basis points, "Treasury mismatch.", "Arithmetic overflow.", "Invalid bid.",
    "marketplace" and the OpenZeppelin governor codes say what happened (`lib/contract-errors.ts`).
  - Platform upgrades: a tribe's contracts change only by its own vote "after launch".
- **Regression test:** `components/create-dao/GovernanceStep.test.tsx`,
  `components/launch/launch-setup.test.tsx`, `components/create-dao/launch-readiness.test.ts`.

### BUG-080-9 · A fast-track change beside a veto asked to "replace" one with the other
- **Flow:** W23 and W24, the composer: a proposal with **Veto a proposal** or a vetoer nomination, then
  **Change the fast track** (or the other way round). Any other clash too.
- **Severity:** P2.
- **Steps:** add both. The dialog asks "Replace the action already in your proposal?" with **Keep both**
  and **Replace it**. Replace quietly swaps the veto for the fast-track change. Keep both adds it, but
  every clash is an error, so Submit stays off and Review says "Some actions repeat or clash".
- **Fix:** the GOV-01 rule is its own finding kind, `separate`: the dialog says "This needs its own
  proposal", the callout "Can't share a proposal", and only Cancel is offered. **Keep both** is gone
  for every clash, since two values for one setting can never be submitted together. Review says
  "Some actions can't go in this proposal as they are" (`lib/proposal-action-identity.ts`,
  `lib/proposal-actions/review.ts`, `components/proposal/propose-action-dialog.tsx`,
  `app/dao/[daoId]/proposals/create/page.tsx`).
- **Follow-up:** the dialog now offers **Start a separate proposal** beside Cancel. The composer keeps one
  draft per wallet and tribe, so the store gained one set-aside slot (`setAsideByWallet`): the current draft
  moves there as it is, and a new draft holds only the pending action. The composer shows "You have another
  proposal saved" with **Switch to it**. With a draft already set aside, the button is not offered and the
  dialog says to submit or discard one first (`stores/proposal-composer-store.ts`,
  `lib/proposal-actions/propose-action.ts`).
- **Regression test:** `lib/governance-audit-2026-12.test.ts` (the `separate` finding, in either order);
  `stores/proposal-composer-separate.test.ts` (start, the one-slot limit, switching, the dialog's answer).

### BUG-080-10 · Proposal pages hid why an action can't happen
- **Flow:** W02 to W05 and W23, a proposal's page.
- **Severity:** P2.
- **Steps and fix:**
  - A veto or vetoer proposal made as a normal proposal while the fast track is on (or on now) shows
    "Ready to execute", then fails with 7529. The page now warns "This proposal can't run while the fast
    track is on" (`callsFastTrackGate`, `lib/fast-track.ts`; the proposal page).
  - Signed out, Queue and Execute were off with no reason: "Connect a wallet to queue it." / "Connect a
    wallet to run it." (`components/proposal/proposal-queue-panel.tsx`, `proposal-execute-panel.tsx`).
  - The proposer's Cancel was off once someone voted, with no reason: "You can't cancel after someone
    has voted."
  - In an NQG tribe the vote panel said "You have 0 votes" for a score below 0.0001; it now uses the
    tally's format.
  - After voting closed, the fast-track line still said "needed to pass"; it now says "reached" or "not
    reached", and "reached, waiting for the quorum" when For is at the threshold but the quorum isn't
    (`components/proposal/proposal-vote-summary.tsx`).
  - The Review step dropped the High risk mark from rows; it now shows a **High risk** chip
    (`lib/proposal-actions/components/proposal-action-queue.tsx`).
- **Regression test:** `lib/fast-track.test.ts` (callsFastTrackGate),
  `components/proposal/proposal-vote-summary.test.tsx`.

### BUG-080-11 · Proposal copy: idioms, jargon, and "cancel" for a veto
- **Flow:** the composer and the proposal page.
- **Severity:** P3.
- **Fix:** "for good" is "permanently"; "cancelling a proposal" by vote is "vetoing"; the fast-track
  risk notes say "urgent proposals"; "Missing governor contract id", "Missing DAO contract ids in the
  active network config" and "Indexed arguments do not reproduce this proposal ID" say what happened in
  plain words; "Another action in this draft changes the same resource" is "Another action in this
  proposal sets this to a different value"; "Fast track: a supermajority proposal (DAO)" is "Also
  called a supermajority proposal"; "Proposal id" is "Proposal ID"; the vetoer end date in a proposal's
  details uses the shared UTC format (`lib/proposal-action-identity.ts`,
  `lib/proposal-action-inspection.ts`, `lib/proposal-actions/vetoer-actions.tsx`,
  `components/proposal/urgent-choice.tsx`, `components/proposal/proposal-overview.tsx`, the proposal page).
- **Regression test:** existing unit tests.

### BUG-080-12 · A confirmation timeout showed as a failure, with the raw hash and milliseconds
- **Flow:** W06 bid and settle, W08 claims, W10 holder controls, W12 Add funds, and the market.
- **Severity:** P1.
- **Steps:** send a bid, a claim, a token action, or a treasury contribution while the network is slow.
  After 60 seconds the toast says "Bid failed" or "Settlement failed", or the page shows "Transaction
  <64 hex> is not confirmed yet (confirmation timeout after 60000ms)". A member could send Add funds twice.
- **Fix:** `tx.fail` turns a `ConfirmationUnknownError` into the existing "Waiting for confirmation"
  recovery toast (`lib/transaction-feedback.ts`). The error's own message is member copy: "This
  transaction was sent but isn't confirmed yet. Check it before you try again." (the pages that keep the
  hash still show it, with their check-again button). A failed transaction says "The transaction failed
  on the network. None of its changes were made." instead of "Transaction <hash> failed on-chain"
  (`lib/transaction-confirmation.ts`, `lib/use-dao-deployment.ts`, `lib/marketplace/transaction.ts`).
  Bid, settle and refund (auction page and home), claims, holder controls, and Add funds now also show
  the proposals' "Waiting for confirmation…" card with Check the transaction and Check again, through
  `useUnconfirmedTransaction` (`components/unconfirmed-transaction.tsx`), and keep their send buttons
  off until it is checked. A send whose answer never arrives counts as unconfirmed, not as unsent.
- **Regression test:** `lib/transaction-confirmation.test.ts`, `lib/marketplace/transaction.test.ts`.

### BUG-080-13 · Claim and holder checks hid the contract's reason
- **Flow:** W08 claims, W10 holder controls.
- **Severity:** P2.
- **Steps:** claim twice from the same list, or list a token while memberships are locked. The prepare
  route answers "Claim simulation did not pass…" or "Simulation could not complete…", never "You already
  claimed your whole allocation" (7807) or "Memberships in this tribe are locked" (7216).
- **Fix:** both routes describe a contract refusal with `describeContractError` first, and the generic
  line says "check", not "simulation" (`app/api/dao/[daoId]/claims/prepare/route.ts`,
  `app/api/dao/[daoId]/tokens/prepare/route.ts`).
- **Regression test:** the routes' existing tests.

### BUG-080-14 · Membership, market, treasury and auction copy
- **Flow:** W06 to W12, the activity feed, the share cards, and the wallet network banner.
- **Severity:** P3.
- **Fix, by area:**
  - Activity: an upgrade-notice change says "Shortened from 7 days to 1 day, from 8 March 2027." instead
    of ledger numbers; each row's `<time>` has a `dateTime` (`lib/activity-feed.ts`,
    `components/activity/activity-list.tsx`).
  - Auction: "Bids near the end extend the auction" names the tribe's time buffer; "Invalid token id.",
    "Not authorised.", "Arithmetic overflow." and "Invalid bid." say what to do.
  - Market: "marketplace" is "market" in member copy; an ended listing is "ended", the filter "Ended and
    returned"; archived-state and hash jargon is gone; "on-chain" is "on the network"
    (`lib/marketplace/errors.ts`, `lib/marketplace/actions.ts`, `components/marketplace/*`).
  - Treasury purchase: "buy an escrowed secondary listing through governance… authorisation tree" is
    "Members can vote for the treasury to buy a token listed for resale…"
    (`components/marketplace/treasury-purchase.tsx`).
  - The payment asset is "Payment asset" on every screen (auction, history, listing card, sell form, Add
    funds).
  - Holder controls: "voting unit", "single-token approval", "collection-wide operator permissions",
    "Spender address", "not just" and "until you press Sign" are plain
    (`lib/token-holder/actions.ts`, `components/token-holder/*`).
  - NQG tribes: "Votes come from the tribe's vote source" names NQG scores; a token's share card no longer
    says "One membership, one vote" (`lib/og/cards.ts`).
  - Wallet network: "Your wallet is on PUBLIC" names the network ("Mainnet"), and the banner no longer
    says "Switch" twice (`components/shell/wallet-session.tsx`, `components/shell/network-banner.tsx`).
- **Regression test:** `lib/activity-feed.test.ts`; existing unit tests.

### BUG-080-15 · Platform → Tribes: a badge that counted problems, and a future date beside Expired
- **Flow:** W17, Platform → Tribes.
- **Severity:** P3.
- **Steps:** open Platform with tribes that need renewal. The Tribes badge read 3 (kinds of problem)
  while the list read "Needs renewal (79)". A row read "Treasury holdings first expires about
  19 December 2026 · 2 archived" beside an Expired chip.
- **Fix:** the badge adds up the tribes each attention item covers (`lib/platform/attention.ts`,
  `lib/platform/sections.ts`). A row leads with what is archived: "2 archived. Next to expire:
  treasury holdings, about 19 December 2026 …" (`components/platform/platform-tribes.tsx`).
- **Regression test:** `platform-model.test.ts`.
- **Open:** a full pass checks every tribe's storage from the network, about 2 minutes for 79
  tribes on testnet. Rows fill in as they are checked. Faster needs a server-side cache: a design
  decision, not made here. Later in the round the user chose a five-minute server cache with
  **Check again** (`lib/server/platform-tribe-health.ts`).

### BUG-080-16 · A proposal could set a rule to the value it already had, and then never run
- **Flow:** W25, the proposal composer on an NQG tribe.
- **Severity:** P2.
- **Steps:** with members-only delegation already on, add **Members-only delegation** to a proposal
  and switch it on. The composer added it, the proposal passed and was queued, and **Execute now**
  failed every time: "That setting already has this value. (code 7217)". The token refuses an
  unchanged setting (`SettingUnchanged`), so the proposal could only expire.
- **Fix:** saving a switch (lock memberships, members-only delegation, DAO recovery) set to the value
  it will already have when that step runs (the live value, after the draft's earlier steps) shows
  "Members-only delegation is already on. Switch it off to propose a change." and adds nothing
  (`unchangedSwitchMessage` in `lib/proposal-actions/catalog.ts`, used by
  `components/action-form-wrapper.tsx`).
- **Regression test:** `catalog.test.ts`.

### BUG-080-17 · A page that failed on the server showed "Minified React error #441"
- **Flow:** W14, a member profile on a phone, while the server was busy.
- **Severity:** P3.
- **Steps:** open a member profile while the server can't reach its database in time. The error
  screen read "Something went wrong. Minified React error #441; visit https://react.dev/errors/441
  for the full message …" (in production React replaces a server error's message with that text).
- **Fix:** an error with a server digest, or one of React's generic messages, now reads "The server
  couldn't load this page just now. Try again in a moment. (ref …)"; other errors keep their own
  message (`routeErrorCause` in `components/route-error.tsx`). The troubleshooting reference lists it.
- **Regression test:** `route-error.test.ts`.
- **Cause of the failure itself:** the walkthrough server's database pool timed out under parallel
  runs (`timeout exceeded when trying to connect`); not an app fault.

### BUG-080-18 · UTC dates used a second style: "10 Dec 2026, 05:53 UTC"
- **Flow:** W23, the vetoer card, the Setup checklist, and proposal summaries.
- **Severity:** P3.
- **Steps:** a vetoer's end date, a claim list's or pool's close, and a vetoer proposal's summary read
  "10 Dec 2026, 05:53 UTC", while every other date reads "10 December 2026" or "10 December 2026 at
  11:23 GMT+5:30".
- **Fix:** one formatter, `formatUtcDateTime` in `lib/dates.ts` ("10 December 2026 at 05:53 UTC"),
  used by `utcDate` (`lib/fast-track.ts`) and the proposal summaries (`lib/proposal-call.ts`). The
  times stay in UTC, where the contract compares them, so every voter reads the same moment.
- **Regression test:** `dates.test.ts`, `proposal-call.test.ts`, `admin-actions.test.ts`.

### BUG-080-19 · Every pool trade failed to prepare: "The transaction could not be prepared"
- **Flow:** W11, Market → a pool → Stock this pool (and Buy, which reads the pool the same way).
- **Severity:** P1 (on `dev` before this round).
- **Steps:** open a quick-buy pool's details and press Stock this pool. The dialog reads "The
  transaction could not be prepared. Refresh the listing and check your balance, wallet network, and
  ownership." The server log shows Prisma's P2019: "`orderBy` definition must not be empty when
  querying views without unique fields". `marketplaceListing` read the pool with `orderBy: []`.
- **Fix:** single-row reads of the pool and secondary-listing views order by event id
  (`VIEW_ROW_ORDER` in `lib/marketplace/service.ts`).
- **Regression test:** `service.test.ts`, "reads one pool with an explicit order".

### BUG-080-20 · Platform → Tribes checked again on every server instance
- **Flow:** W17, Platform → Tribes, reloaded so the request reaches another instance.
- **Severity:** P3.
- **Steps:** open Platform → Tribes, wait for the checks, and reload on a deployment with more than one
  server instance. The cache from BUG-080-15 was per instance, so another instance read every tribe
  from chain again.
- **Fix:** each check also goes to `appdata.shared_cache` (appdata migration 0004, `lib/shared-cache.ts`),
  which every instance reads before the chain; each instance switches to it once the table is applied
  and granted, and keeps its own until then.
- **Regression test:** `platform-tribe-health.test.ts` (another instance reuses a check for what is left
  of its 5 minutes; Check again replaces it); `shared-cache.db.test.ts` and `db/test-migrations.sh`
  (the table, its grants, and its rollback).

### BUG-080-21 · Claim and launch-drive payments showed amounts without a currency
- **Flow:** W12 and W05, the tribe's and the dashboard's activity.
- **Severity:** P3.
- **Steps:** claim a priced token, or finish a launch drive. The activity row read "Paid 20" and
  "Launch drive payments moved to the treasury · 100 in total": those events don't carry their asset.
  A refund from a failed drive showed the indexer's raw title.
- **Fix:** the feed takes a claims event's asset from its claim list (`feedPaymentAssets` in
  `lib/goldsky.ts`), so the rows read "Paid 20 XLM" and "100 XLM in total"; a refund reads
  "GCLG…U6CO was refunded · 5 XLM back from a launch drive that ended without a launch".
- **Regression test:** `goldsky-feed-assets.test.ts`, `activity-feed.test.ts`.

### BUG-080-22 · The Members range counted the tribe's own contracts
- **Flow:** W14, Members.
- **Severity:** P3.
- **Steps:** open Members for a tribe whose Treasury or Auction holds tokens. The range read "1–5 of 5"
  with two of the five rows being the tribe's contracts, while the share card and the composer said 3
  members.
- **Fix:** the list pages members only, so its range does too; the first page lists the tribe's own
  contracts apart, under **Held by the tribe** (`directoryMembers` in `lib/member-directory/query.ts`).
- **Regression test:** `query.test.ts`, "pages members only".

### BUG-080-23 · Execute gave no warning before a proposal that would fail
- **Flow:** W25, a queued proposal whose action could no longer run (BUG-080-16's 7217).
- **Severity:** P2.
- **Steps:** open a queued proposal whose action would fail on chain, and choose Execute now. The
  wallet signs, the transaction fails, and the member pays the fee to learn it.
- **Fix:** once a proposal can run, the page simulates Treasury.execute and, from the simulation's
  diagnostic events, names the action that failed and why ("Action 2 of 3 would fail if it were
  executed now.", with the contract's plain message), above the button
  (`lib/proposal-execution-check.ts`). Execute stays available, since the cause may change.
- **Regression test:** `proposal-execution-check.test.ts`, `proposal-execute-panel.test.ts`.

