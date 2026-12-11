// HTML for every blog page. Styles live in templates/blog/blog.css (same look as
// the hub and guestbook: velvet box, silver buttons, black panels).
import { config } from "../config";
import { esc } from "../guestbook";
import { excerpt, renderMarkdown } from "./markdown";
import type { Author, PostView } from "./store";

// Bumped on each restart so Cloudflare's cached copy of the css/js is skipped after a deploy.
const V = Date.now().toString(36);

const fmtDate = (ms: number) =>
	new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });

const nameOf = (a: { display_name: string | null; username: string }) => a.display_name || a.username;

const avatar = (a: { avatar_url: string | null; username: string }, size: number) =>
	a.avatar_url
		? `<img class="avatar" src="${esc(a.avatar_url)}" width="${size}" height="${size}" alt="">`
		: `<span class="avatar avatar-none" style="width:${size}px;height:${size}px">${esc(a.username[0]?.toUpperCase() ?? "?")}</span>`;

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
// U+FE0E asks for the plain text heart, not the emoji one.
const HEART = "&#x2665;&#xFE0E;";

const byline = (p: PostView, size = 24, counts = false) => `
	<div class="byline">
		<a href="/blog/author/${esc(p.username)}">${avatar(p, size)}<b>${esc(nameOf(p))}</b></a>
		<span class="meta">${fmtDate(p.published_at ?? p.updated_at)}${
			p.status === "draft" ? ` <span class="tag">draft</span>` : ""}${
			p.published_at && p.updated_at - p.published_at > 3600_000 ? ` &middot; edited ${fmtDate(p.updated_at)}` : ""}${
			counts && p.status === "published" ? ` &middot; ${plural(p.views, "view")} &middot; ${HEART} ${p.hearts}` : ""}</span>
	</div>`;

export const canEdit = (me: Author | null, p: { author_id: number }) => !!me && (me.id === p.author_id || !!me.is_admin);

export function layout(title: string, body: string, me: Author | null, opts: { script?: string } = {}) {
	const nav = me
		? `<a class="btn" href="/blog/new">new post</a>
			<a class="me" href="/blog/author/${esc(me.username)}" title="your posts">${avatar(me, 28)}<span>${esc(nameOf(me))}</span></a>
			<form method="post" action="/blog/logout"><button class="btn" type="submit">sign out</button></form>`
		: `<a class="btn" href="/blog/login">sign in</a>`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" href="/_hub/favicon.ico" sizes="any">
<link rel="icon" href="/_hub/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/_hub/apple-touch-icon.png">
<link rel="stylesheet" href="/blog/static/blog.css?v=${V}">
${opts.script ? `<script src="/blog/static/${opts.script}?v=${V}" defer></script>` : ""}
</head>
<body>
<main>
<div class="box">
	<header>
		<h1><a href="/blog">blog</a></h1>
		<nav>${nav}<a class="btn" href="/blog/faq">faq</a><a class="btn" href="/">&larr; unixcore.sh</a></nav>
	</header>
${body}
</div>
</main>
<footer>
	<a href="/"><img src="/_hub/badge-88x31.png" width="88" height="31" alt="unixcore.sh"></a>
	<a href="/terms">rules</a>
</footer>
</body>
</html>`;
}

export function faqPage(me: Author | null, bodyHtml: string) {
	return layout("faq - unixcore.sh blog", `
	<div class="panel">
		<h2 class="title">faq</h2>
		<div class="prose faq">${bodyHtml}</div>
	</div>`, me);
}

const notice = (n?: { err?: string; ok?: string }) =>
	n?.err ? `<p class="err">${esc(n.err)}</p>` : n?.ok ? `<p class="ok">${esc(n.ok)}</p>` : "";

const postList = (posts: PostView[], empty: string) =>
	posts.length
		? posts.map(p => `
	<article class="item">
		<h2><a href="/blog/${esc(p.slug)}">${esc(p.title)}</a></h2>
		${byline(p, 20, true)}
		<p class="excerpt">${esc(excerpt(p.body))}</p>
	</article>`).join("")
		: `<p class="empty"><i>${empty}</i></p>`;

export function indexPage(me: Author | null, posts: PostView[], drafts: PostView[]) {
	// Logged-out visitors get a line inviting them to write.
	const invite = me ? "" : `<p class="invite">want to write here? ask sirro to add you as a writer, then <a href="/blog/login">sign in</a> with your discord username. <a href="/blog/faq">how it works</a>.</p>`;
	const mine = drafts.length ? `<div class="panel"><h3>your drafts</h3>${postList(drafts, "")}</div>` : "";
	return layout("blog - unixcore.sh", `
	${invite}${mine}
	<div class="panel">${postList(posts, "nothing published yet.")}</div>`, me);
}

export function postPage(me: Author | null, p: PostView, hearted: boolean) {
	const tools = canEdit(me, p) ? `<div class="tools"><a class="btn" href="/blog/${esc(p.slug)}/edit">edit</a></div>` : "";
	// Works as a plain form; post.js swaps in the new count without a reload.
	const reactions = p.status === "published" ? `
		<div class="reactions" id="heart">
			<form method="post" action="/blog/${esc(p.slug)}/heart" class="heart-form">
				<input type="hidden" name="heart" value="${hearted ? "off" : "on"}">
				<button class="btn btn-small heart${hearted ? " on" : ""}" type="submit" aria-pressed="${hearted}"
					title="${hearted ? "take your heart back" : "heart this post"}"><span class="h">${HEART}</span><span class="n">${p.hearts}</span></button>
			</form>
			<span class="meta">${plural(p.views, "view")}</span>
		</div>` : "";
	return layout(`${p.title} - unixcore.sh blog`, `
	<article class="panel" data-slug="${esc(p.slug)}">
		<h2 class="title">${esc(p.title)}</h2>
		${byline(p, 32)}
		${tools}
		<div class="prose">${renderMarkdown(p.body)}</div>
		${reactions}
	</article>`, me, { script: p.status === "published" ? "post.js" : undefined });
}

export function authorPage(me: Author | null, a: Author, posts: PostView[]) {
	return layout(`${nameOf(a)} - unixcore.sh blog`, `
	<div class="panel author">
		${avatar(a, 64)}
		<div><h2>${esc(nameOf(a))}</h2><p class="meta">@${esc(a.username)} &middot; ${posts.filter(p => p.status === "published").length} posts</p></div>
	</div>
	<div class="panel">${postList(posts, "no posts yet.")}</div>`, me);
}

export function loginPage(n?: { err?: string; ok?: string }, username = "") {
	return layout("sign in - unixcore.sh blog", `
	<form class="panel" method="post" action="/blog/login">
		<h3>writer sign in</h3>
		${notice(n)}
		<p class="hint">type your discord username. the unixcore bot will DM you a 6-digit code.</p>
		<label>discord username
			<input type="text" name="username" value="${esc(username)}" autocomplete="username" autocapitalize="off" spellcheck="false" required autofocus>
		</label>
		<div class="actions"><span></span><button class="btn" type="submit">send code</button></div>
	</form>`, null);
}

export function codePage(n?: { err?: string; ok?: string }) {
	return layout("sign in - unixcore.sh blog", `
	<form class="panel" method="post" action="/blog/login/verify">
		<h3>check your DMs</h3>
		${notice(n)}
		<p class="hint">the unixcore bot sent you a code. it works for 10 minutes. you'll stay signed in for ${config.blog.sessionDays} days.</p>
		<label>code
			<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required autofocus class="code">
		</label>
		<div class="actions"><a href="/blog/login">send a new code</a><button class="btn" type="submit">sign in</button></div>
	</form>`, null);
}

export type Draft = { title: string; body: string };

export function editorPage(me: Author, mode: { slug?: string; status?: string }, d: Draft, used: number, n?: { err?: string }) {
	const action = mode.slug ? `/blog/${esc(mode.slug)}/edit` : "/blog/new";
	const isLive = mode.status === "published";
	const mb = (b: number) => (b / 1024 / 1024).toFixed(1);
	const del = mode.slug ? `
	<form method="post" action="/blog/${esc(mode.slug)}/delete" class="danger" data-confirm="delete this post for good?">
		<button class="btn btn-small" type="submit">delete post</button>
	</form>` : "";
	return layout(mode.slug ? "edit post - unixcore.sh blog" : "new post - unixcore.sh blog", `
	<form class="panel editor" method="post" action="${action}" id="editor">
		${notice(n)}
		<input type="text" name="title" class="title-input" value="${esc(d.title)}" placeholder="title" maxlength="140" required>
		<div class="tabs" role="tablist">
			<button type="button" class="tab on" data-tab="write">write</button>
			<button type="button" class="tab" data-tab="preview">preview</button>
			<span class="spacer"></span>
			<label class="btn btn-small upload">add media<input type="file" id="file" accept="image/*,video/*,audio/*" multiple hidden></label>
		</div>
		<textarea name="body" id="body" rows="22" spellcheck="true" placeholder="write in markdown. drag, paste or pick files to add images, video or audio.">${esc(d.body)}</textarea>
		<div class="prose preview" id="preview" hidden></div>
		<p class="hint" id="status">markdown. files up to ${mb(config.blog.maxUploadBytes)} MB each, ${mb(used)} of ${mb(config.blog.quotaBytes)} MB used.</p>
		<div class="actions">
			${mode.slug ? `<a href="/blog/${esc(mode.slug)}">view post</a>` : "<span></span>"}
			<span class="buttons">
				<button class="btn" type="submit" name="status" value="draft">${isLive ? "unpublish" : "save draft"}</button>
				<button class="btn" type="submit" name="status" value="published">${isLive ? "update" : "publish"}</button>
			</span>
		</div>
	</form>
	${del}`, me, { script: "editor.js" });
}

export function messagePage(me: Author | null, title: string, text: string, status = 200) {
	return { status, html: layout(`${title} - unixcore.sh blog`, `<div class="panel"><h3>${esc(title)}</h3><p>${esc(text)}</p><p><a href="/blog">back to the blog</a></p></div>`, me) };
}
