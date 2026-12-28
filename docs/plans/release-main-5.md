# Release plan: promote `dev` to `main` (release 5)

Status: **planned (28 December 2026).** A web-only release: tribes.build gets the bot protection, the tribe image
upload fix, and the December dependency updates. The contracts, database, indexer, and Vercel variables don't
change. Every step marked **(approval)** waits for an explicit go-ahead at the time it runs.

## What ships

| Piece | `main` today (www.tribes.build) | After the release |
|---|---|---|
| Web app | `builder-stellar-web`, `main` @ release 4 (#277, `097b9e91`) | `dev` @ the release commit |
| Contracts | As release 4 left them: Manager, Governor, and NqgVotes 0.8.0; Token, Metadata, Auction, Treasury, Marketplace, and ClaimMinter 0.7.0 | unchanged |
| Database (Neon `production`) | migrations to 0021, appdata to 0004 | unchanged |
| Goldsky `builder-stellar-testnet` | release 4's pipeline | unchanged |
| Vercel `builder-stellar-web` | release 4's variables | unchanged. `BOTID_ENFORCE` is optional and stays unset |
| Vercel Firewall | Rules live since 28 December 2026, Bot Protection and AI Bots on Log | unchanged |

- **Bot protection** (#287): Vercel BotID on the four upload routes, and `robots.txt` ([bot protection](../BOT_PROTECTION.md)).
- **The tribe image upload** (#289): **Upload image** on the create page was blocked by the page's own
  Content-Security-Policy.
- **Dependencies** (#290): Next 16.5.3, with the security fixes of 16.5.2, `axios` 1.23.0, and the weekly updates
  ([dependencies](../DEPENDENCIES.md)).
- CI: each commit is built once (#279). The rest is documentation.

## Phase 1: ready on `dev`

| Check | 28 December 2026 |
|---|---|
| Fake uploads on dev.tribes.build: no BotID header, a malformed one, and forged ones | All five refused with `BOT_CHECK_FAILED`; before #287 all five passed this point |
| A person's upload from a desktop browser (a proposal description) | Works, with no `[bot-check] failed` in the logs |
| A person's upload from a mobile wallet's browser | Not checked yet |
| The create page on dev runs the upload fix | Yes. In a browser under the live policy, the old method is blocked and the new one gives a valid image |
| OIDC Federation on `builder-stellar-web`, which BotID needs | On |
| The Firewall's rules on both projects | The same, nothing unpublished, and all four matching traffic |
| The placeholder check (`docs/AGENT_WORKFLOW.md`) | No unresolved placeholders. Every `example.com` match is an intended example |
| #290 merged, and dev.tribes.build smoke-tested on Next 16.5.3 | Before phase 2 |

## Phase 2: promote the web app

1. Open the `dev` → `main` pull request (a release promotion) **(approval to merge)**. `main` needs one review, so it
   is merged by the user or a reviewer. #293 went into `dev` first, because release 4's squash merge made this one
   conflict. CI must be green on `dev`'s latest commit; then merge with **Create a merge commit**, not a squash.
2. The production build's log must say "Web deployment set to manager:CCLBJAC5… (builder-testnet-manager.json)".
3. Smoke test on www.tribes.build:
   - Home, Discover, a tribe page, a proposal page, Market, and Create;
   - `/api/health`, `/api/platform/tribes`, token artwork from `/api/render`, a share image, and `/robots.txt`;
   - market, auctions, club, and nqg.showcase.tribes.build;
   - the fake uploads of phase 1, all refused, and no `[bot-check] failed` in the logs;
   - an image upload by a person, on the create page and in a proposal description.
4. Record: this plan, and the changelog's "On dev.tribes.build" section as release 5, in one pull request into `dev`.

## Rollback

| Failure | Response |
|---|---|
| People's uploads are refused as bots | Set `BOTID_ENFORCE=false` on `builder-stellar-web` and redeploy: detections are logged, and nobody is refused |
| Web build or app broken | Promote release 4's deployment again in Vercel (`dpl_H88agHYmyL7j1V2gkcY7KZA6z4Ki`), then revert the merge on `main` |

## Not in this release

- Turning Bot Protection to Challenge and AI Bots to Deny, which waits for a few days of logged traffic
  ([bot protection](../BOT_PROTECTION.md#in-the-vercel-dashboard)).
- `serde_json` (#284), which changes every contract hash and waits for the next contract release.
