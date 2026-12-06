# Flag it

Flag it is how testers report what they find. A tester sees a **Flag it** tab on every page.
From it they send a bug, an idea, something confusing, or praise, with the page, their screen,
optional screenshots, and numbered marks pinned to the parts of the page they mean. The platform
admin reads every report in an inbox, moves each one on (Flagged, Seen, Fixed, Closed), and
leaves a note the tester sees.

Each deployment has its own: dev.tribes.build and tribes.build store reports in their own Neon
branch, with their own tester list.

## The tab

On every page, a tester sees a tab on the right edge (drag it up or down; arrow keys move it too).
It opens a card that never blocks the page:

- **New flag:** the kind, what happened, **Point at it** (tap parts of the page to pin numbered
  marks, each with a note), **Screenshot** (the screen without the card) or **Image** (up to
  three), and **Send flag**. The card keeps the draft through a reload. An empty draft follows the page you are on; its first words, mark or screenshot fix it to that page, and opened elsewhere the card says so and offers to move it (dropping its marks and screenshots); screenshots last until
  the page reloads.
- **Your flags:** the tester's own reports with their status and the admin's note. A dot on the
  tab means a status changed since the card was last opened.
- **Hide:** hides the tab on this device; the You sheet's **Flag it tab** row shows it again.

It works over open sheets and dialogs (`apps/web/src/components/ui/over-modals.tsx`). The tester
guide is on the docs site: [Flag it](https://docs.tribes.build/guides/platform/flag-it).

## Who sees what

| Who | Sees |
| --- | --- |
| A visitor, or a signed-in account that is not a tester | Nothing: the tab's code is never downloaded |
| A tester | The tab on every page; their own reports, each one's status and the admin's note |
| The platform admin (the Manager's admin, read from chain) | The tab, the inbox with every report and its screenshots, the fixed-in link, and the tester list |

Being a tester grants nothing else. The admin is always a tester and is never on the list.

## Setting it up on a site

Flag it is off until `APP_WRITER_DATABASE_URL` is set. For each Neon branch, as the owner, with
the owner's direct (not pooled) URL in `DATABASE_URL`:

```bash
./db/setup-roles.sh            # creates app_writer and asks for its password
./db/appdata/migrate.sh        # creates the appdata schema and its tables
./db/grant-permissions.sh      # grants app_writer the appdata tables, and nothing else
```

On Neon, `setup-roles.sh` creates the role but cannot set its password: psql's `\password` sends
a hash, and Neon accepts only a plain password, which it passes to its control plane. Set it as
the owner with `ALTER ROLE app_writer LOGIN PASSWORD '<password>'`, or reset it in the Neon
console (which shows the new one once).

Then in the site's Vercel project set `APP_WRITER_DATABASE_URL` to the `app_writer` connection
on the pooled host, with `sslmode=verify-full` (sensitive), and redeploy. The `pg` driver treats
`require` as `verify-full` already, and warns on every cold start when it is not spelled out. A database reset keeps
`appdata`; run `grant-permissions.sh` after it as usual. See
[db/README.md](../db/README.md#app-data-appdata) for the schema, its own migration track, and the
grants, and [key custody](KEY_CUSTODY.md) for the role.

## The inbox

The platform admin reads every flag at `/platform/feedback`, linked from the Platform overview's
**Flag it** section, the Platform pages' list, and the You sheet's **Flag it inbox** row (the
section and the row show how many are new). On a tribe's own site the row opens the inbox on
tribes.build, because a site has no platform pages (see [White-label sites](WHITE_LABEL_SITES.md#how-a-request-is-served)). The
server checks the signed-in account against the Manager's admin and shows anyone else a 404.

- Filter by status (Flagged, Seen, Fixed, Closed, or all) and kind. A link with `?open=<id>`, such
  as the webhook's, opens that flag.
- A flag shows the message, the page, the sender, the screenshots (served only to the admin), the
  marks with the elements and React components they point at, and what was sent with it.
- **Mark seen** when you pick it up. Then choose **Fixed** or **Closed**, with a note the tester
  sees under Your flags and the fixed-in link only admins see. Every change is in
  `appdata.audit`.
- **Copy for Claude** copies the flag as markdown, ready to paste into an agent session.
- **Testers**, below the list: add an account address (and an optional name), or remove one.

## From the command line

`pnpm feedback` reads and changes flags with `APP_WRITER_DATABASE_URL` (from the environment, or
`apps/web/.env.local`):

```bash
pnpm feedback list --status new
pnpm feedback show <id>            # markdown, with the screenshots saved to a temp folder
pnpm feedback resolve <id> --status fixed --note "Thanks, fixed on dev" --fixed-in https://github.com/…/pull/…
pnpm feedback testers
pnpm feedback tester add G… --label "Name"
pnpm feedback tester remove G…
```

Writes to a database that is not on this machine ask you to type the first label of its host name
(as the db scripts do; an IP address is typed in full), or take it as `--confirm-host <label>`.
They are audited with no actor, by `pnpm feedback`. Adding the first tester this way needs no
admin wallet.

## Webhook

To hear about each new flag in a channel, set `FLAG_WEBHOOK_URL` (sensitive) and
`FLAG_WEBHOOK_FORMAT`:

| Format | Sends |
| --- | --- |
| `discord` | One embed to a Discord channel webhook: the kind, the first line of the message, the page, a short reporter address, the site, and a link to the report in the inbox. Mentions are switched off |
| `json` (the default) | `{ event: "flag.created", title, text, link, flag: { id, kind, reporter, path, environment } }` to any endpoint |

Screenshots and the rest of the message never leave the site. The webhook is sent after the
tester's request has been answered, with a 3-second limit; a failure is logged as
`[feedback] webhook` and nothing else happens. A new destination, such as Telegram, is one more
entry in `NOTIFIERS` (`apps/web/src/lib/feedback/notify.ts`).

## Limits

- 30 reports an hour per tester. The 31st is refused with a time to try again.
- A message of up to 4000 characters, up to 30 marks, and up to 3 screenshots of 600 KB each
  (PNG, JPEG or WebP, checked by decoding them).
- Five recent uncaught errors from the page, with emails and secret seeds masked.

## Data and privacy

What is stored with each report, who can read it, and how screenshots are served are in
[SECURITY_MODEL.md](SECURITY_MODEL.md#flag-it-tester-reports). Reports are never deleted by the
app; rolling back `appdata`'s first migration deletes them all.

## Local development

Flag it is also how to review a local build: it replaces the dev-only Agentation toolbar the app
used to have. Point it at a database on your machine:

```bash
docker run -d --name tribes-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:16
DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres ./db/appdata/local-setup.sh
```

`local-setup.sh` refuses any host but this machine. It applies both migration tracks, creates the
roles (`app_writer` logs in with the password `app_writer`), grants, and prints the line for
`apps/web/.env.local`. Add `DEV_PLATFORM_ADMIN` set to the wallet you sign in with: in
development that account is the platform admin, so it sees the tab and the inbox (production
builds ignore it). The read model can stay wherever `APP_DATABASE_URL` points.

Then flag what you see, and hand it to an agent with **Copy for Claude** in the inbox or
`pnpm feedback show <id>`.
