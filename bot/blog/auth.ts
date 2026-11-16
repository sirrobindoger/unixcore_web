// Sign-in: the writer types their Discord username, the bot DMs them a 6-digit
// code, they type it back and get a session cookie good for BLOG_SESSION_DAYS.
// Only usernames in blog_authors (and not revoked) get a code.
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Client, GuildMember } from "discord.js";
import { config } from "../config";
import { type Author, Authors, Sessions, normUsername } from "./store";

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const RESEND_MS = 60_000;          // per writer
const IP_WINDOW_MS = 10 * 60_000;  // per IP: this many code requests per window
const IP_MAX = 6;

export const SESSION_COOKIE = "blog_session";
export const PENDING_COOKIE = "blog_pending";
export const sessionTtlMs = () => config.blog.sessionDays * 24 * 3600_000;

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("base64url");

type Pending = { authorId: number; member: GuildMember; codeHash: string; expires: number; attempts: number };
const pending = new Map<string, Pending>();       // pending token -> state
const lastSent = new Map<number, number>();        // author id -> time of last code
const ipHits = new Map<string, number[]>();        // ip -> request times

function prune() {
	const now = Date.now();
	for (const [k, p] of pending) if (p.expires < now) pending.delete(k);
	for (const [k, t] of lastSent) if (now - t > RESEND_MS) lastSent.delete(k);
	for (const [k, ts] of ipHits) if (ts.every(t => now - t > IP_WINDOW_MS)) ipHits.delete(k);
}
setInterval(() => { prune(); Sessions.prune(); }, 10 * 60_000).unref();

export class AuthError extends Error {}

/** Find the guild member with exactly this username. */
async function findMember(client: Client, username: string): Promise<GuildMember | null> {
	const guild = await client.guilds.fetch(config.guildId);
	const hits = await guild.members.search({ query: username, limit: 25 });
	return hits.find(m => m.user.username.toLowerCase() === username) ?? null;
}

/** Step 1: DM a code. Returns the pending token to keep in a short-lived cookie. */
export async function sendCode(client: Client, rawUsername: string, ip: string): Promise<string> {
	const username = normUsername(rawUsername);
	if (!/^[a-z0-9_.]{2,32}$/.test(username)) throw new AuthError("that doesn't look like a discord username.");

	const hits = (ipHits.get(ip) ?? []).filter(t => Date.now() - t < IP_WINDOW_MS);
	if (hits.length >= IP_MAX) throw new AuthError("too many tries. wait a few minutes.");
	ipHits.set(ip, [...hits, Date.now()]);

	if (!client.isReady()) throw new AuthError("sign-in is down for a moment (the bot is reconnecting). try again soon.");

	const member = await findMember(client, username).catch(e => { console.error("[blog] member search", e); return null; });
	// A bound writer is matched by Discord ID, so a username someone gives up can't be picked up by the next owner.
	const author = member && (Authors.byDiscordId(member.id)
		?? (a => (a && !a.discord_id ? a : undefined))(Authors.byUsername(username)));
	if (!member || !author || author.revoked_at)
		throw new AuthError("that username isn't on the writer list. ask sirro if you'd like to write.");

	const last = lastSent.get(author.id) ?? 0;
	if (Date.now() - last < RESEND_MS) throw new AuthError("a code was just sent. check your DMs, or wait a minute for a new one.");

	const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
	try {
		await member.send(
			`Your unixcore.sh blog sign-in code is **${code}**. It expires in 10 minutes.\n` +
			`If you didn't try to sign in, ignore this.`);
	} catch {
		throw new AuthError("couldn't DM you. turn on DMs from server members for the unixcore server, then try again.");
	}
	lastSent.set(author.id, Date.now());

	const t = token();
	pending.set(t, { authorId: author.id, member, codeHash: sha256(code), expires: Date.now() + CODE_TTL_MS, attempts: 0 });
	return t;
}

/** Step 2: check the code. Returns a new session token on success. */
export function verifyCode(pendingToken: string, rawCode: string): string {
	const p = pending.get(pendingToken);
	if (!p || p.expires < Date.now()) {
		pending.delete(pendingToken);
		throw new AuthError("that code expired. ask for a new one.");
	}
	const code = rawCode.replace(/\D/g, "");
	const ok = code.length === 6 && timingSafeEqual(Buffer.from(sha256(code)), Buffer.from(p.codeHash));
	if (!ok) {
		if (++p.attempts >= MAX_ATTEMPTS) {
			pending.delete(pendingToken);
			throw new AuthError("too many wrong codes. ask for a new one.");
		}
		throw new AuthError("wrong code. check the DM and try again.");
	}
	pending.delete(pendingToken);

	const author = Authors.get(p.authorId);
	if (!author || author.revoked_at) throw new AuthError("your writer access was removed.");
	const m = p.member;
	Authors.refreshProfile(author.id, {
		discordId: m.id,
		username: m.user.username,
		displayName: m.displayName,
		avatarUrl: m.displayAvatarURL({ size: 128, extension: "png" }),
	});

	const s = token();
	Sessions.create(sha256(s), author.id, sessionTtlMs());
	return s;
}

export const pendingExists = (t: string) => !!t && (pending.get(t)?.expires ?? 0) > Date.now();

/** Who's signed in, from the session cookie. */
export function currentAuthor(sessionToken: string | undefined): Author | null {
	if (!sessionToken) return null;
	return Sessions.author(sha256(sessionToken)) ?? null;
}

export function signOut(sessionToken: string | undefined) {
	if (sessionToken) Sessions.remove(sha256(sessionToken));
}
