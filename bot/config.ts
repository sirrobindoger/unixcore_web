import assert from "node:assert";
import path from "node:path";

// Repo root (bot/ lives one level down)
export const ROOT = path.resolve(import.meta.dir, "..");

const req = (name: string): string => {
	const v = process.env[name];
	assert(v, `${name} not set — see bot/.env.example`);
	return v;
};
const opt = (name: string, def: string): string => process.env[name] || def;
const abs = (p: string) => path.resolve(ROOT, p);

export const config = {
	token: req("TOKEN"),
	guildId: req("GUILD_ID"),
	// Optional: channel to auto-post the site menu into on startup (same as running /site menu there).
	siteChannel: opt("SITE_CHANNEL", ""),
	// Optional: same, for the site directory (or run /site directory there).
	directoryChannel: opt("DIRECTORY_CHANNEL", ""),
	// Optional: channel for the new year's posts (newyear.ts). Blank = off.
	newYearChannel: opt("NEWYEAR_CHANNEL", ""),

	sftpgo: {
		url: opt("SFTPGO_URL", "http://127.0.0.1:8080").replace(/\/$/, ""),
		admin: req("SFTPGO_ADMIN_USERNAME"),
		password: req("SFTPGO_ADMIN_PASSWORD"),
	},

	publicUrl: opt("PUBLIC_URL", "http://localhost:8000").replace(/\/$/, ""),
	sftpHost: opt("SFTP_HOST", "localhost"),
	sftpPort: Number(opt("SFTP_PORT", "2022")),
	webClientUrl: opt("WEBCLIENT_URL", "http://localhost:8080/web/client"),

	quotaBytes: Number(opt("QUOTA_MB", "25")) * 1024 * 1024,

	sitesDir: abs(opt("SITES_DIR", "sites")),
	suspendedDir: abs(opt("SUSPENDED_DIR", "suspended")),
	trashDir: abs(opt("TRASH_DIR", "trash")),
	dbPath: abs(opt("DB_PATH", "data/unixcore.db")),

	// Guestbook HTTP server (Caddy proxies /guestbook to it). Without real
	// Turnstile keys we fall back to Cloudflare's documented always-pass test
	// pair so local dev works; guestbook.ts logs a warning in that case.
	guestbook: {
		host: opt("GUESTBOOK_HOST", "127.0.0.1"),
		port: Number(opt("GUESTBOOK_PORT", "8090")),
		turnstileSiteKey: opt("TURNSTILE_SITE_KEY", "1x00000000000000000000AA"),
		turnstileSecret: opt("TURNSTILE_SECRET", "1x0000000000000000000000000000000AA"),
		usingTestKeys: !process.env.TURNSTILE_SITE_KEY || !process.env.TURNSTILE_SECRET,
		// Salts the stored IP hash. Change it and old hashes stop matching new posts.
		ipSalt: opt("GUESTBOOK_IP_SALT", "unixcore"),
	},

	// Blog (bot/blog/): Caddy proxies /blog to this server. Writers sign in with a
	// code the bot DMs them; who may sign in is the blog_authors table.
	blog: {
		host: opt("BLOG_HOST", "127.0.0.1"),
		port: Number(opt("BLOG_PORT", "8091")),
		mediaDir: abs(opt("BLOG_MEDIA_DIR", "data/blog-media")),
		maxUploadBytes: Number(opt("BLOG_MAX_UPLOAD_MB", "25")) * 1024 * 1024,
		quotaBytes: Number(opt("BLOG_QUOTA_MB", "300")) * 1024 * 1024,
		sessionDays: Number(opt("BLOG_SESSION_DAYS", "7")),
		// Discord webhook in the blog channel; each post is announced there when first published.
		webhookUrl: opt("BLOG_WEBHOOK_URL", ""),
	},

	// Discord <-> IRC bridge (bot/irc.ts). Off unless IRC_BRIDGES (or the older
	// IRC_DISCORD_CHANNEL + IRC_CHANNEL pair) is set.
	// Needs the Message Content intent turned on for the bot in the Developer Portal.
	irc: {
		links: parseIrcBridges(),
		host: opt("IRC_HOST", "127.0.0.1"),
		port: Number(opt("IRC_PORT", "6667")),
		tls: opt("IRC_TLS", "false") === "true",
		nick: opt("IRC_NICK", "unixcore"),
		// The bridge registers this nick as an account on first connect and founds
		// the channels with it, which gives it ops (needed for RELAYMSG).
		password: opt("IRC_PASSWORD", ""),
		// /toggle_irc writes "on"/"off" here; on the VPS a root systemd path unit
		// (infra/ergo-toggle.path) starts/stops Ergo to match.
		stateFile: abs(opt("IRC_STATE_FILE", "data/irc-state")),
		// Discord role allowed to use /toggle_irc (Administrators always can).
		adminRole: opt("IRC_ADMIN_ROLE", ""),
	},
};

/**
 * IRC_BRIDGES="<discord channel id>=#irc-channel,<id>=#other" (quote it: # starts
 * a comment in .env). Falls back to IRC_DISCORD_CHANNEL + IRC_CHANNEL for one pair.
 */
function parseIrcBridges(): { discordId: string; ircChannel: string }[] {
	const raw = process.env.IRC_BRIDGES
		|| (process.env.IRC_DISCORD_CHANNEL ? `${process.env.IRC_DISCORD_CHANNEL}=${process.env.IRC_CHANNEL || "#unixcore"}` : "");
	return raw.split(",").map(s => s.trim()).filter(Boolean).map(pair => {
		const [id = "", chan = ""] = pair.split("=").map(x => x.trim());
		assert(/^\d+$/.test(id) && chan, `IRC_BRIDGES entry "${pair}" should look like 123456789=#channel`);
		return { discordId: id, ircChannel: chan.replace(/^(?![#&])/, "#") };
	});
}
