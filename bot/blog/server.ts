// The blog: a small HTTP server on localhost that Caddy proxies at /blog.
// Runs inside the bot process because sign-in codes are sent as Discord DMs.
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Client } from "discord.js";
import { config } from "../config";
import {
	AuthError, PENDING_COOKIE, SESSION_COOKIE, currentAuthor, pendingExists, sendCode, sessionTtlMs, signOut, verifyCode,
} from "./auth";
import { excerpt, renderMarkdown } from "./markdown";
import { announcePost } from "./notify";
import { type Author, Authors, Media, type PostStatus, Posts, Reactions } from "./store";
import * as V from "./views";

const STATIC_DIR = path.join(import.meta.dir, "..", "templates", "blog");
const STATIC: Record<string, string> = { "blog.css": "text/css; charset=utf-8", "editor.js": "text/javascript; charset=utf-8",
	"post.js": "text/javascript; charset=utf-8" };
const LIMITS = { title: 140, body: 100_000 };
// Words that can't be post slugs because they're routes.
const RESERVED = new Set(["login", "logout", "new", "author", "media", "static", "api", "feed", "drafts", "edit", "faq"]);
const SECURE = config.publicUrl.startsWith("https://");

/** Views and hearts key on this, so the raw IP is never stored. */
const ipHash = (ip: string) =>
	new Bun.CryptoHasher("sha256").update(`${config.guestbook.ipSalt}:blog:${ip}`).digest("hex").slice(0, 16);

// Pages: no inline script, media from anywhere (people embed remote images), forms only to us.
const PAGE_CSP = "default-src 'self'; img-src * data:; media-src *; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
	"frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

type Ctx = { req: Request; url: URL; me: Author | null; ip: string; cookies: Record<string, string>; client: Client };

const cookies = (req: Request) =>
	Object.fromEntries((req.headers.get("cookie") ?? "").split(";").map(c => {
		const i = c.indexOf("=");
		return [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())];
	}).filter(([k]) => k));

const setCookie = (name: string, value: string, maxAgeS: number) =>
	`${name}=${value}; Path=/blog; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax${SECURE ? "; Secure" : ""}`;

function html(body: string, status = 200, extra: Record<string, string> = {}, setCookies: string[] = []) {
	const h = new Headers({
		"content-type": "text/html; charset=utf-8",
		"cache-control": "private, no-store",
		"content-security-policy": PAGE_CSP,
		"x-frame-options": "DENY",
		"referrer-policy": "same-origin",
		...extra,
	});
	for (const c of setCookies) h.append("set-cookie", c);
	return new Response(body, { status, headers: h });
}
const redirect = (to: string, setCookies: string[] = []) => {
	const h = new Headers({ location: to, "cache-control": "no-store" });
	for (const c of setCookies) h.append("set-cookie", c);
	return new Response(null, { status: 303, headers: h });
};
const json = (o: unknown, status = 200) =>
	new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const msg = (me: Author | null, title: string, text: string, status: number) => {
	const m = V.messagePage(me, title, text, status);
	return html(m.html, m.status);
};
const notFound = (me: Author | null) => msg(me, "not found", "nothing here.", 404);

/** Cross-site POSTs are refused: the browser's Origin has to be this host. */
function sameOrigin(req: Request): boolean {
	const origin = req.headers.get("origin");
	if (!origin) return req.headers.get("sec-fetch-site") === "same-origin";
	try { return new URL(origin).host === req.headers.get("host"); } catch { return false; }
}

function slugify(title: string): string {
	const base = title.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "post";
	let s = RESERVED.has(base) ? `${base}-post` : base;
	for (let n = 2; Posts.slugTaken(s); n++) s = `${base}-${n}`;
	return s;
}

const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
async function readDraft(req: Request): Promise<{ title: string; body: string; status: PostStatus; err?: string }> {
	const fd = await req.formData();
	const str = (k: string) => { const v = fd.get(k); return typeof v === "string" ? v : ""; };
	const title = str("title").replace(/\s+/g, " ").trim();
	const body = str("body").replace(/\r\n/g, "\n").replace(/\s+$/, "");
	const status: PostStatus = str("status") === "published" ? "published" : "draft";
	const err = !title ? "give it a title."
		: title.length > LIMITS.title ? `title is too long (max ${LIMITS.title}).`
		: body.length > LIMITS.body ? `post is too long (max ${LIMITS.body.toLocaleString()} characters).`
		: status === "published" && !body.trim() ? "write something before publishing."
		: CONTROL_RE.test(title + body) ? "no control characters, please."
		: undefined;
	return { title, body, status, err };
}

// ---- media -----------------------------------------------------------------

/** Work out what a file is from its first bytes, not its name. null = not allowed. */
function sniff(b: Uint8Array): { mime: string; ext: string } | null {
	const s = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
	if (b[0] === 0x89 && s(1, 4) === "PNG") return { mime: "image/png", ext: "png" };
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
	if (s(0, 4) === "GIF8") return { mime: "image/gif", ext: "gif" };
	if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
	if (s(0, 4) === "RIFF" && s(8, 12) === "WAVE") return { mime: "audio/wav", ext: "wav" };
	if (s(4, 8) === "ftyp") {
		const brand = s(8, 12);
		if (brand === "avif" || brand === "avis") return { mime: "image/avif", ext: "avif" };
		if (brand.startsWith("M4A")) return { mime: "audio/mp4", ext: "m4a" };
		if (brand === "qt  ") return { mime: "video/quicktime", ext: "mov" };
		return { mime: "video/mp4", ext: "mp4" };
	}
	if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "video/webm", ext: "webm" };
	if (s(0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
	if (s(0, 3) === "ID3" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return { mime: "audio/mpeg", ext: "mp3" };
	return null;
}

async function upload(c: Ctx): Promise<Response> {
	if (!c.me) return json({ error: "sign in first." }, 401);
	const fd = await c.req.formData().catch(() => null);
	const file = fd?.get("file");
	if (!(file instanceof File)) return json({ error: "no file." }, 400);
	if (file.size > config.blog.maxUploadBytes)
		return json({ error: `too big (max ${config.blog.maxUploadBytes / 1024 / 1024} MB).` }, 413);
	if (Media.usedBytes(c.me.id) + file.size > config.blog.quotaBytes)
		return json({ error: "you're out of upload space. ask sirro for more." }, 413);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const kind = sniff(bytes);
	if (!kind) return json({ error: "only images (png, jpg, gif, webp, avif), video (mp4, webm, mov) and audio (mp3, ogg, wav, m4a)." }, 415);
	const id = `${randomBytes(12).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x")}.${kind.ext}`;
	await fs.mkdir(config.blog.mediaDir, { recursive: true });
	await Bun.write(path.join(config.blog.mediaDir, id), bytes);
	Media.insert(id, c.me.id, kind.mime, bytes.length);
	const url = `/blog/media/${id}`;
	const alt = file.name.replace(/\.[^.]*$/, "").replace(/[\[\]()]/g, "").slice(0, 80);
	return json({ url, mime: kind.mime, markdown: `![${alt}](${url})`, used: Media.usedBytes(c.me.id) });
}

/** Uploaded files, with Range support so video can seek. */
async function serveMedia(c: Ctx, id: string): Promise<Response> {
	const row = /^[a-z0-9]{16}\.[a-z0-9]{3,4}$/.test(id) ? Media.get(id) : null;
	if (!row) return new Response("not found", { status: 404 });
	const file = Bun.file(path.join(config.blog.mediaDir, id));
	if (!(await file.exists())) return new Response("not found", { status: 404 });
	const headers: Record<string, string> = {
		"content-type": row.mime,
		"cache-control": "public, max-age=31536000, immutable",
		"content-security-policy": "default-src 'none'; sandbox",
		"accept-ranges": "bytes",
	};
	const size = file.size;
	const m = c.req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
	if (m && (m[1] || m[2])) {
		let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
		let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
		if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
		return new Response(file.slice(start, end + 1), {
			status: 206, headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
		});
	}
	return new Response(file, { headers });
}

// ---- routes ----------------------------------------------------------------

async function route(c: Ctx): Promise<Response> {
	const { req, url, me } = c;
	const p = url.pathname.replace(/\/+$/, "") || "/";
	const parts = p.split("/").slice(2).map(decodeURIComponent); // after "/blog"
	const GET = req.method === "GET" || req.method === "HEAD";
	const POST = req.method === "POST";
	if (POST && !sameOrigin(req)) return new Response("cross-site request refused", { status: 403 });

	if (!parts.length && GET) {
		const drafts = me ? Posts.byAuthor(me.id, true).filter(x => x.status === "draft") : [];
		return html(V.indexPage(me, Posts.published(), drafts));
	}

	const [a, b, d] = parts;

	if (a === "static" && b && STATIC[b] && GET && !d)
		return new Response(Bun.file(path.join(STATIC_DIR, b)), {
			headers: { "content-type": STATIC[b]!, "cache-control": "public, max-age=300" },
		});
	if (a === "media" && b && GET && !d) return serveMedia(c, b);
	if (a === "faq" && !b && GET)
		return html(V.faqPage(me, renderMarkdown(await Bun.file(path.join(STATIC_DIR, "faq.md")).text())));

	// sign in / out
	if (a === "login" && !b) {
		if (me && GET) return redirect("/blog");
		if (GET) return html(pendingExists(c.cookies[PENDING_COOKIE] ?? "") && url.searchParams.has("code") ? V.codePage() : V.loginPage());
		if (POST) {
			const username = String((await req.formData()).get("username") ?? "");
			try {
				const t = await sendCode(c.client, username, c.ip);
				return redirect("/blog/login?code", [setCookie(PENDING_COOKIE, t, 600)]);
			} catch (e) {
				if (!(e instanceof AuthError)) console.error("[blog] sendCode", e);
				return html(V.loginPage({ err: e instanceof AuthError ? e.message : "something broke. try again." }, username), 400);
			}
		}
	}
	if (a === "login" && b === "verify" && POST) {
		const code = String((await req.formData()).get("code") ?? "");
		try {
			const s = verifyCode(c.cookies[PENDING_COOKIE] ?? "", code);
			return redirect("/blog", [setCookie(SESSION_COOKIE, s, sessionTtlMs() / 1000), setCookie(PENDING_COOKIE, "", 0)]);
		} catch (e) {
			const m = e instanceof AuthError ? e.message : "something broke. try again.";
			return html(pendingExists(c.cookies[PENDING_COOKIE] ?? "") ? V.codePage({ err: m }) : V.loginPage({ err: m }), 400);
		}
	}
	if (a === "logout" && POST) {
		signOut(c.cookies[SESSION_COOKIE]);
		return redirect("/blog", [setCookie(SESSION_COOKIE, "", 0)]);
	}

	// newest few published posts, for the "latest from the blog" panel on the hub page
	if (a === "api" && b === "latest" && !d && GET) {
		const posts = Posts.published(3).map(p => ({
			slug: p.slug, title: p.title, author: p.display_name || p.username,
			date: p.published_at, excerpt: excerpt(p.body, 140), hearts: p.hearts,
		}));
		return new Response(JSON.stringify({ posts }), {
			headers: { "content-type": "application/json", "cache-control": "public, max-age=60" },
		});
	}

	// writer-only API
	if (a === "api" && POST) {
		if (!me) return json({ error: "sign in first." }, 401);
		if (b === "upload") return upload(c);
		if (b === "preview") {
			const body = String((await req.formData()).get("body") ?? "").slice(0, LIMITS.body);
			return json({ html: renderMarkdown(body) });
		}
	}

	// new post
	if (a === "new" && !b) {
		if (!me) return redirect("/blog/login");
		if (GET) return html(V.editorPage(me, {}, { title: "", body: "" }, Media.usedBytes(me.id)));
		if (POST) {
			const d = await readDraft(req);
			if (d.err) return html(V.editorPage(me, {}, d, Media.usedBytes(me.id), { err: d.err }), 400);
			const slug = slugify(d.title);
			Posts.create(me.id, slug, d.title, d.body, d.status);
			if (d.status === "published") void announcePost(Posts.bySlug(slug)!);
			return redirect(`/blog/${slug}`);
		}
	}

	if (a === "author" && b && !d && GET) {
		const who = Authors.byUsername(b);
		if (!who) return notFound(me);
		return html(V.authorPage(me, who, Posts.byAuthor(who.id, V.canEdit(me, { author_id: who.id }))));
	}

	// /blog/<slug>[/edit|/delete]
	if (a && !d) {
		const post = Posts.bySlug(a);
		// Drafts are only visible to whoever can edit them.
		if (!post || (post.status === "draft" && !V.canEdit(me, post))) return notFound(me);
		if (!b && GET) return html(V.postPage(me, post, c.ip !== "unknown" && Reactions.hearted(post.id, ipHash(c.ip))));

		// Counted from post.js after the page loads, so crawlers that don't run scripts don't count.
		// Writers reading their own post don't count either.
		if (b === "view" && POST) {
			if (post.status === "published" && c.ip !== "unknown" && me?.id !== post.author_id)
				Reactions.view(post.id, ipHash(c.ip));
			return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
		}
		// One heart per IP. The form says which way ("on"/"off") so a double submit can't flip it back.
		if (b === "heart" && POST) {
			if (post.status !== "published" || c.ip === "unknown") return json({ error: "can't heart this." }, 400);
			const want = String((await req.formData().catch(() => null))?.get("heart") ?? "");
			const r = Reactions.toggleHeart(post.id, ipHash(c.ip), want === "on" ? true : want === "off" ? false : undefined);
			if (req.headers.get("accept")?.includes("application/json")) return json(r);
			return redirect(`/blog/${post.slug}#heart`);
		}

		if (!V.canEdit(me, post)) return msg(me, "not yours", "only the writer can change this post.", 403);
		if (b === "edit" && GET)
			return html(V.editorPage(me!, { slug: post.slug, status: post.status }, post, Media.usedBytes(me!.id)));
		if (b === "edit" && POST) {
			const dr = await readDraft(req);
			if (dr.err) return html(V.editorPage(me!, { slug: post.slug, status: post.status }, dr, Media.usedBytes(me!.id), { err: dr.err }), 400);
			Posts.update(post.id, dr.title, dr.body, dr.status);
			// Only the first publish is announced, so edits and re-publishing stay quiet.
			if (dr.status === "published" && !post.published_at) void announcePost(Posts.bySlug(post.slug)!);
			return redirect(`/blog/${post.slug}`);
		}
		if (b === "delete" && POST) {
			Posts.remove(post.id);
			return redirect("/blog");
		}
	}

	return notFound(me);
}

export function startBlog(client: Client) {
	const server = Bun.serve({
		hostname: config.blog.host,
		port: config.blog.port,
		maxRequestBodySize: config.blog.maxUploadBytes + 1024 * 1024,
		async fetch(req, srv) {
			const url = new URL(req.url);
			if (url.pathname !== "/blog" && !url.pathname.startsWith("/blog/")) return new Response("not found", { status: 404 });
			const ck = cookies(req);
			const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || srv.requestIP(req)?.address || "unknown";
			try {
				return await route({ req, url, me: currentAuthor(ck[SESSION_COOKIE]), ip, cookies: ck, client });
			} catch (e) {
				console.error("[blog]", req.method, url.pathname, e);
				return new Response("something broke", { status: 500 });
			}
		},
	});
	console.log(`Blog listening on http://${server.hostname}:${server.port}/blog`);
	return server;
}
