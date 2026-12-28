# Bot protection

The app runs directly on Vercel, so it uses Vercel's free tools: BotID on the upload routes, and the Firewall for everything else. Don't put Cloudflare's proxy in front of the app: [Vercel's Bot Protection doesn't work behind a reverse proxy](https://vercel.com/docs/bot-management).

## In the code

- **BotID** (the free basic check) runs on the four upload routes, which cost the operator money. `requireUploadAccount` (`apps/web/src/lib/upload-access.ts`) runs it after the session and the per-account limit, so a request those refuse never reaches BotID. A bot gets 403 `BOT_CHECK_FAILED`, and so does a request whose BotID header is missing or malformed.
- **To protect another upload route**, call `requireUploadAccount` in it **and** add it to `BOT_PROTECTED_ROUTES` (`apps/web/src/lib/bot-protection/routes.ts`). A test fails if only one is done. An unlisted route would refuse real people, because the browser sends BotID's headers only to listed ones.
- **Sign-in is not checked**, so a blocked or broken BotID script can't lock anyone out. It keeps its rate limit, origin check, and wallet signature. Transaction preparation isn't checked either; it keeps its rate limit.
- **If BotID fails on the server** or takes over 3 seconds, the request goes through and `[bot-check]` is logged as an error.
- **If BotID's script doesn't load in the browser** within 10 seconds, the request is sent without it. The server then refuses it with a message that says to reload and pause the ad blocker.
- **`BOTID_ENFORCE=false`** logs detections without refusing anyone. Redeploy after changing it.
- **Off Vercel** nothing runs: not in local development, the walkthrough suite, or a self-hosted build. `next.config.mjs` turns the browser half on only in builds made on Vercel.
- **White-label sites** need no setup. Vercel serves BotID's script on every host of the project, before `proxy.ts` runs. The script runs under the page Content-Security-Policy as it is. BotID Deep Analysis, the paid check, is not used; it loads another script, so check it against the policy and `X-Frame-Options` before turning it on.
- **`robots.txt`** (`apps/web/public/robots.txt`) asks AI crawlers to stay out, and all crawlers to skip the sign-in, upload, cron, and Flag it routes. It is the same on every host, white-label sites included. The docs site is a separate project and stays open to them.

## In the Vercel dashboard

Steps 1 to 4 were done on both projects, `builder-stellar-web` (production) and `builder-stellar-dev`, on 28 December 2026. Steps 5 and 6 remain. Keep the two projects the same.

1. **Settings > Security:** check that Secure Backend Access with OIDC Federation is on. Without it BotID can't run, and lets everything through.
2. **Firewall > Rules:** add a custom rule named `Allow public files` with the action **Bypass**, matching any of these request paths (joined with **OR**):
   - starts with `/api/render` (token artwork; this address is stored on chain)
   - starts with `/api/cron/` (the scheduled jobs, which check their own secret)
   - equals `/api/health` or `/api/goldsky/health` (uptime monitors)
   - equals `/api/platform/tribes` (the public tribe index `scripts/nqg-keeper.mjs` reads)
   - starts with `/images/`, `/assets/`, `/site-assets/`, `/pwa-icons/`, or `/apple-icon`, or equals `/icon.svg` (images and the icon wallets show)
   - contains `/opengraph-image` (share images)
3. Add a second rule named `Allow link previews`, also **Bypass**: the **User Agent** contains `Discordbot`, `TelegramBot`, `Slackbot`, or `WhatsApp`, each combined (**AND**) with a request path that does not start with `/api/`. Vercel's verified bot list doesn't include these services. A user agent can be faked, which is why the rule leaves the API out.
4. **Firewall > Rules > Bot Management:** set **Bot Protection** and **AI Bots** to **Log**. Publish.
5. After a few days, look in **Firewall > Traffic** for services the app relies on: wallets and marketplaces that load artwork, uptime monitors, and the walkthrough or keeper scripts. Add any that match to the bypass rules.
6. Change **Bot Protection** to **Challenge** and **AI Bots** to **Deny**. Publish.

Bot Protection lets verified bots through, including Google, X, and Facebook.

During an attack, turn on **Attack Mode** in the Firewall. It challenges every visitor except verified bots. It is not confirmed that the bypass rules still apply in this mode, so check that token artwork loads, and turn it off when the attack ends.

## Checking it

After a deployment, upload an image from a desktop browser and from a mobile wallet's browser. Then search the Vercel logs for `[bot-check]`: `failed` means BotID isn't running (check OIDC Federation), and `bot detected` lists what was refused.
