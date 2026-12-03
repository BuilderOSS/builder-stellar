# Flag it

Flag it is how testers report what they find. A tester sees a **Flag it** tab on every page.
From it they send a bug, an idea, something confusing, or praise, with the page, their screen,
optional screenshots, and numbered marks pinned to the parts of the page they mean. The platform
admin reads every report in an inbox, moves each one on (Flagged, Seen, Fixed, Closed), and
leaves a note the tester sees.

Each site has its own: dev.tribes.build and tribes.build store reports in their own Neon branch,
with their own tester list.

## The tab

On every page, a tester sees a tab on the right edge (drag it up or down; arrow keys move it too).
It opens a card that never blocks the page:

- **New flag:** the kind, what happened, **Point at it** (tap parts of the page to pin numbered
  marks, each with a note), **Screenshot** (the screen without the card) or **Image** (up to
  three), and **Send flag**. The card keeps the draft through a reload; screenshots last until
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

Then in the site's Vercel project set `APP_WRITER_DATABASE_URL` to the `app_writer` connection
on the pooled host, with `sslmode=require` (sensitive), and redeploy. A database reset keeps
`appdata`; run `grant-permissions.sh` after it as usual. See
[db/README.md](../db/README.md#app-data-appdata) for the schema, its own migration track, and the
grants, and [key custody](KEY_CUSTODY.md) for the role.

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

## Trying it locally

Set `APP_WRITER_DATABASE_URL` to a local database migrated as above, and set
`DEV_PLATFORM_ADMIN` to the account you sign in with to see the inbox (development only;
production builds ignore it).
