// Markdown -> HTML for posts. Raw HTML in a post is shown as text, never rendered,
// and links/media only take http(s), mailto and same-site URLs, so a post can't
// carry script. The page CSP (server.ts) is the second line of defence.
import { Marked } from "marked";
import { esc } from "../guestbook";

const VIDEO = /\.(mp4|webm|mov)(?:[?#]|$)/i;
const AUDIO = /\.(mp3|ogg|wav|m4a)(?:[?#]|$)/i;

/** The URL if it's safe to put in href/src, else null. */
export function safeUrl(raw: string): string | null {
	const s = raw.trim().replace(/[\x00-\x20\x7f]/g, "");
	if (!s) return null;
	const scheme = s.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
	if (scheme && !["http", "https", "mailto"].includes(scheme)) return null;
	return s;
}

const isExternal = (href: string) => /^(https?:)?\/\//i.test(href);

const md = new Marked({
	gfm: true,
	renderer: {
		html({ text }) {
			return esc(text);
		},
		// A paragraph that's just one image/video/audio renders bare, so <figure> isn't stuck inside a <p>.
		paragraph({ tokens }) {
			const only = tokens.filter(t => !(t.type === "text" && !t.raw.trim()));
			if (only.length === 1 && only[0]!.type === "image") return this.parser.parseInline(only) + "\n";
			return `<p>${this.parser.parseInline(tokens)}</p>\n`;
		},
		link({ href, title, tokens }) {
			const inner = this.parser.parseInline(tokens);
			const url = safeUrl(href);
			if (!url) return inner;
			const t = title ? ` title="${esc(title)}"` : "";
			const ext = isExternal(url) ? ` rel="nofollow noopener" target="_blank"` : "";
			return `<a href="${esc(url)}"${t}${ext}>${inner}</a>`;
		},
		// ![caption](file.mp4) becomes a video player, .mp3 etc. an audio player.
		image({ href, title, text }) {
			const url = safeUrl(href);
			if (!url) return esc(text);
			const src = esc(url);
			const cap = title ? `<figcaption>${esc(title)}</figcaption>` : "";
			if (VIDEO.test(url)) return `<figure><video src="${src}" controls preload="metadata" playsinline></video>${cap}</figure>`;
			if (AUDIO.test(url)) return `<figure><audio src="${src}" controls preload="metadata"></audio>${cap}</figure>`;
			const img = `<img src="${src}" alt="${esc(text)}" loading="lazy">`;
			return cap ? `<figure>${img}${cap}</figure>` : img;
		},
	},
});

export const renderMarkdown = (src: string) => md.parse(src, { async: false }) as string;

/** Plain-text teaser for the index. */
export function excerpt(src: string, max = 200): string {
	const plain = src
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<[^>]*>/g, " ")
		.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
		.replace(/[*_`~]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return plain.length > max ? plain.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : plain;
}
