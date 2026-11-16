# unixcore.sh

Every member of the Discord gets a static site at `unixcore.sh/<name>/`, managed
entirely from a Discord menu and uploaded over SFTP (or a browser file manager).

```
bot/     Bun + discord.js 14 — the menu, mod commands, SFTPGo API client
infra/   SFTPGo config + Caddyfile
scripts/ dev.sh runs the whole stack locally
sites/   one directory per site (served by Caddy, jailed per user by SFTPGo)
```

How the pieces fit:

- **SFTPGo** owns logins and quotas. Users are *virtual* — no Linux accounts —
  each jailed to `sites/<slug>` with a 100 MB byte quota. Its web client doubles
  as a drag-and-drop uploader. Besides the password, users can add up to 5 SSH
  public keys from the menu (🗝️ SSH keys) to log in without one.
- **Caddy** serves `sites/` as static files. Nothing user-uploaded is ever executed.
- **The bot** maps Discord user ID → slug in SQLite and drives SFTPGo's REST
  API. Suspending a site moves its folder to `suspended/` and disables the
  login; deleting moves it to `trash/`.

## Local demo

```bash
brew install sftpgo caddy
cp bot/.env.example bot/.env   # fill in TOKEN + GUILD_ID, set SFTPGO_ADMIN_PASSWORD
./scripts/dev.sh
```

Then in Discord: `/site menu` in the channel where the menu should live.

- Sites: http://localhost:8000/<slug>/ (hub at http://localhost:8000/)
- SFTP: `localhost:2022`, username = slug
- Web file manager: http://localhost:8080/web/client
- SFTPGo admin: http://localhost:8080/web/admin

## Mod commands (`Manage Server`)

`/site menu` · `/site directory` · `/site info @user` · `/site list` · `/site suspend @user <reason>` ·
`/site unsuspend @user` · `/site delete @user` · `/site reserve add|remove|list`

Baseline reserved names live in `bot/reserved.txt`.

## Hub page

`bot/templates/hub.html` is the front page at `/`. Static bits live in
`bot/templates/hub/` and get copied to `sites/_hub/` on every regenerate.
The site list puts sites that have replaced the starter page first (bold) and
untouched ones after (grey). The logo uses the badge's type (bold Verdana) and sits
in a box tiled with `hub/velvet.png`, with `hub/asya.png` beside it. The Discord button's online count is fetched
in the browser from Discord's public invite endpoint (no bot involved). 88x31 buttons dropped into
`bot/templates/hub/buttons/` line up next to the badge in the footer. No restart
needed beyond the next regenerate (any register/rename/suspend, or bot startup).

`bot/templates/hub/terms.html` is the rules page. Caddy rewrites `/terms` to it, and
the hub links to it from the footer.

`bot/templates/hub/404.html` is the not-found page. Caddy's `handle_errors` serves it
(with a 404 status) for any missing path, unless the site has its own `404.html` in
its folder, which wins for paths under that site.

## Directory

`/site directory` posts the phone book into the current channel (or set
`DIRECTORY_CHANNEL` and it posts itself on startup). The shared message shows
the site count and a site of the day, picked at midnight UTC from sites that
aren't still the starter page, skipping anyone featured in the last 14 days.
**Browse** opens a private pager for whoever clicked, 10 sites per page with
prev/next and a go-to-page menu, so people never fight over it. **Random** shows
one site up close (with join date, and its 88x31 if it has one).

Each entry shows the owner's tagline (the **Directory tagline** button in the site
menu) or else the page `<title>`, plus size and last update. A
`88x31.png`/`.gif` (or `button.png`/`.gif`) in the site root shows up as its picture.
Code: `bot/menus/directory.ts`; the pick is stored per day in the `featured` table.

## Guestbook

`/guestbook` is the one dynamic page. `bot/guestbook.ts` runs a small HTTP
server inside the bot process on `127.0.0.1:8090`; Caddy proxies just that path
to it. Entries live in the `guestbook` table of the bot's SQLite DB. Spam
control is a Cloudflare Turnstile widget (verified server-side), a hidden
honeypot field, and a one-post-per-minute cooldown per IP (stored as a salted
hash, never the raw address). Names, messages and links are HTML-escaped and
links are limited to http(s).

Set `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` in `bot/.env` (Cloudflare
dashboard → Turnstile → Add widget, hostname `unixcore.sh`). Unset, the bot
falls back to Cloudflare's always-pass test keys and logs a warning, which is
what you want locally and not what you want in production.

Mods: `/site guestbook list` · `/site guestbook delete <id>` ·
`/site guestbook purge <id>` (drops every entry from that entry's IP).

## Blog

`/blog` is a blog anyone can read and only whitelisted writers can post to. `bot/blog/server.ts` runs inside the bot
process on `127.0.0.1:8091` (Caddy proxies `/blog` and everything under it) because
sign-in goes through Discord:

- **Sign in:** a writer types their Discord username at `/blog/login`, the bot DMs
  them a 6-digit code (10 minutes, 5 tries), and they get a session cookie for 7 days
  (`BLOG_SESSION_DAYS`). Only usernames on the writer list get a code. The first
  sign-in binds the Discord ID, so a username someone later gives up can't be reused
  to get in. Writers need DMs from server members turned on.
- **Writing:** markdown, with write/preview tabs. Images, video and audio upload by
  button, drag-and-drop or paste (25 MB each, 300 MB per writer); files are checked by
  their first bytes, not their names, and saved under `data/blog-media/` with random
  names. `![caption](file.mp4)` becomes a video player, `.mp3` etc. an audio player.
  Raw HTML in a post shows as text, links only take http(s)/mailto/same-site URLs,
  and the pages send a CSP with no inline script.
- **Posts** are drafts until published and live at `/blog/<slug>` (the slug comes from
  the first title and doesn't change). Each shows the writer's Discord name and avatar,
  refreshed every time they sign in. Writers edit and delete their own; admins can edit
  anyone's.
- **Readers** don't sign in. Published posts and author pages are public; drafts,
  the editor and uploads need a writer session. Logged-out visitors see a line on the
  index inviting them to ask to write.

- **FAQ** at `/blog/faq` is `bot/templates/blog/faq.md` (markdown, read on every request,
  so edits show after a deploy without a restart).
- **Announcements:** the first time a post is published, it's posted to the Discord blog
  channel ┃「-blog-」〘¶〙 through a webhook the bot owns (`BLOG_WEBHOOK_URL` in the
  server's `bot/.env`), with the writer, title, excerpt, first image and link buttons.
  Edits and re-publishing stay quiet.

Writer list, from your machine (runs `bot/blog-admin.ts` on the VPS as the bot's user):

```bash
scripts/blog.sh allow <discord username>     # add (or restore) a writer; add "admin" to make them one
scripts/blog.sh revoke <discord username>    # remove access, sign them out everywhere; posts stay up
scripts/blog.sh list
scripts/blog.sh posts [username]
scripts/blog.sh unpublish <slug>             # back to draft
scripts/blog.sh delete-post <slug>
```

Mods can also do `/blog allow @user`, `/blog revoke @user`, `/blog list` in Discord.

## IRC

An Ergo IRC server runs on the VPS at **irc.unixcore.sh:6697**, TLS only, using
Caddy's Let's Encrypt certs (picked by SNI). The `irc` DNS record is DNS-only
(Cloudflare's proxy doesn't carry IRC) and points at the same Reserved IP as
`sftp`, not the droplet's own IP (see VPS below). `unixcore.sh:6697` no longer
works since the apex went behind Cloudflare on 2026-11-14.
Bridged pairs (`IRC_BRIDGES` in the server's `bot/.env`): Discord ┃「-irc-」 <-> `#irc`,
╭「-general-」 <-> `#general`. `#irc` used to be `#unixcore`; Ergo's RENAME kept its
registration and ops. `#unixcore` there is bridged to one
Discord channel by the bot (`bot/irc.ts`, with a small client in
`bot/irc-client.ts`):

- Discord to IRC: each person shows up as `name/d` via Ergo's RELAYMSG. Replies
  become `name: text`; attachments become links; long messages are cut to 5 lines;
  edits within 10 minutes are sent as `(edit) ...`.
- IRC to Discord: posted through a webhook named `unixcore irc`, one "user" per
  nick (`nick (irc)`). Mentions from IRC never ping. Joins and parts are not relayed.
  Each nick gets a character avatar (Bocchi the Rock, Girls' Last Tour, Touhou) from
  `bot/templates/hub/irc/`, picked by a hash of the nick so it never changes. Drop
  more square images in there to grow the set.

Turning it on:

1. Developer Portal > the bot > Bot > enable **Message Content Intent**. Without
   it the bot logs a warning and runs without the bridge (it does not crash).
2. The bot needs **Manage Webhooks** in the bridged channel (otherwise it posts
   IRC messages itself as `**<nick>** text`).
3. In the server's `bot/.env`: `IRC_BRIDGES="<discord channel id>=#channel,..."` and a
   random `IRC_PASSWORD`. On first connect the bridge registers the `unixcore` nick
   with that password and founds each channel, which makes it a chanop. Keep the
   password: changing it later locks the bridge out of its account. Deploy also
   writes `/etc/ergo/ergo.env` with an oper login hashed from it, which exempts the
   bridge from Ergo's flood throttling (otherwise a busy channel queues up).
4. `scripts/deploy.sh`.

**Switching it off:** `/toggle_irc` (Administrators and the role in `IRC_ADMIN_ROLE`,
the unix team) shuts the server down if it's running, or brings it back if it's off. The bot writes `on`/`off` to `data/irc-state`, and the root
`ergo-toggle.path` unit starts or stops Ergo to match. While it says `off`, Ergo
stays off through reboots and deploys (`ExecCondition` in `infra/ergo.service`).

On the box: binary `/usr/local/bin/ergo` (pinned in `scripts/install-ergo.sh`),
config `/etc/ergo/ircd.yaml` (from `infra/ergo.yaml`), data and MOTD in
`/var/lib/ergo`, unit `ergo`. `scripts/ergo-certs.sh` copies Caddy's cert in
before Ergo starts and daily (`ergo-certs.timer`). A deploy rehashes Ergo instead
of restarting it, so nobody gets disconnected. Logs: `journalctl -u ergo -f`.
The only IRC operator is the bridge (see the comment in `infra/ergo.yaml`).

Locally, `scripts/dev.sh` also starts Ergo if `ergo` is on your PATH (plain on
127.0.0.1:6667).

## VPS

DigitalOcean droplet `unixcore` (NYC3), Ubuntu 24.04. ssh alias `unixcore`
(root, port **2222** — SFTPGo owns port 22). Cloned on 2026-11-14 from the old
`vpn-us-nyc` droplet, which is now only a Tailscale exit node. Its public IP is
kept out of DNS and out of this repo: the web hostnames are Cloudflare-proxied,
and `sftp.unixcore.sh` and `irc.unixcore.sh` point at a separate DigitalOcean
Reserved IP attached to the same droplet, so attacking those can't reveal the web
origin.
Don't add a DNS-only record that points at the droplet's own IP.

So scanners can't find that IP either:

- SFTPGo (:22) and Ergo (:6697) listen only on the Reserved IP's anchor address
  (deploy.sh reads it from droplet metadata and writes it into their configs), so
  on the droplet's own IP those ports are closed.
- DigitalOcean Cloud Firewall `unixcore-origin` allows 80/443/2096 only from
  Cloudflare's ranges, and 22, 6697, 2222 (admin ssh) and ICMP from anywhere.
  If Cloudflare publishes new ranges, update both this firewall and
  `trusted_proxies` in `infra/Caddyfile`.
- Caddy on the server is the apt package swapped for a build with the
  `caddy-dns/cloudflare` plugin (`caddy add-package`, package held), because
  Let's Encrypt can no longer reach port 80 directly for `irc.unixcore.sh`.
  Its token lives only on the server in `/etc/caddy/cloudflare.env`
  (`CF_API_TOKEN`; see `infra/caddy-cloudflare.conf`); deploy refuses to run
  without it.

- `scripts/vps-setup.sh` — one-time provisioning (swap, sshd → 2222, Caddy,
  SFTPGo, Bun). Already applied.
- `scripts/deploy.sh` — rsync the repo to `/srv/unixcore`, install the configs
  from `infra/`, restart services. Run after every change.
- Secrets live only on the server: `/srv/unixcore/bot/.env` and
  `/etc/sftpgo/sftpgo.env` (same SFTPGo admin password in both).

On the box: repo at `/srv/unixcore` (owned by `sftpgo`, the bot runs as that
user), SFTPGo DB at `/var/lib/sftpgo/sftpgo.db`, units `sftpgo`, `caddy`,
`unixcore-bot`. Logs: `journalctl -u unixcore-bot -f`.

Caddy serves `sites/` on 80/443 with Let's Encrypt and proxies only the SFTPGo
web client (`/web/client`, `/api/v2/user`, `/static`). The admin UI is not
exposed: `ssh -L 8080:127.0.0.1:8080 unixcore` then http://localhost:8080/web/admin.

**DNS / Cloudflare:** since 2026-11-14 (after a DDoS got the droplet's IP
blackholed by DigitalOcean) `unixcore.sh`, `www` and `beta` are proxied (orange
cloud), so web traffic, and the heart-rate port 2096, goes through Cloudflare.
`sftp.unixcore.sh` (SFTP on 22) and `irc.unixcore.sh` (6697) can't go through the
proxy and stay DNS-only, which means they still publish the droplet's IP. Zone
settings this relies on:

- SSL/TLS mode **Full (strict)**. Flexible makes Cloudflare talk plain HTTP to
  Caddy, which redirects to HTTPS, and the site loops.
- **Always Use HTTPS off**. Caddy renews its Let's Encrypt certs with the HTTP-01
  challenge on port 80, which arrives through Cloudflare; Caddy does the HTTPS
  redirect itself.
- Browser Cache TTL **Respect existing headers**. Caddy sends
  `Cache-Control: public, max-age=60` on site files so re-uploads show up fast.

Caddy trusts Cloudflare's ranges (`trusted_proxies` at the top of
`infra/Caddyfile`) and hands the visitor's IP (`CF-Connecting-IP`) to the
guestbook and SFTPGo. If Cloudflare publishes new ranges, update that list.

**Domain:** live on unixcore.sh (plus www and the beta alias) since 2026-09-11.
To change it, edit the hostname block at the bottom of `infra/Caddyfile`,
update `PUBLIC_URL`, `SFTP_HOST` (`sftp.<domain>`), `WEBCLIENT_URL` in the server's `bot/.env`,
run `scripts/deploy.sh`.

**Heart-rate API:** milk's pages call `/api/heartbeat`, which Caddy proxies to
the Express server still running on box.sprojects.org:2096. Caddy also listens
on `unixcore.sh:2096` and passes it through, so the Android app that uploads
readings to that port keeps working unchanged.
