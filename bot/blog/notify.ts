// Announce newly published posts in the Discord blog channel through a webhook
// (BLOG_WEBHOOK_URL). The webhook is created by the bot, so it can send link buttons.
import { config } from "../config";
import { excerpt } from "./markdown";
import type { PostView } from "./store";

const abs = (u: string) => (u.startsWith("/") ? config.publicUrl + u : u);

/** First image in the post (not video/audio), as an absolute URL. */
function firstImage(body: string): string | undefined {
	for (const m of body.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)/g)) {
		const u = m[1]!;
		if (/^(https?:\/\/|\/)/i.test(u) && !/\.(mp4|webm|mov|mp3|ogg|wav|m4a)(?:[?#]|$)/i.test(u)) return abs(u);
	}
}

/** The webhook payload for a post. Exported so the channel preview can show it. */
export function postAnnouncement(p: PostView) {
	const postUrl = `${config.publicUrl}/blog/${p.slug}`;
	const image = firstImage(p.body);
	return {
		username: "unixcore blog",
		avatar_url: `${config.publicUrl}/_hub/asya.png`,
		allowed_mentions: { parse: [] },
		embeds: [{
			color: 0x6a2a6a,
			author: {
				name: p.display_name || p.username,
				url: `${config.publicUrl}/blog/author/${encodeURIComponent(p.username)}`,
				...(p.avatar_url?.startsWith("http") ? { icon_url: p.avatar_url } : {}),
			},
			title: p.title.slice(0, 256),
			url: postUrl,
			description: excerpt(p.body, 300) || undefined,
			...(image ? { image: { url: image } } : {}),
			footer: { text: "unixcore.sh/blog  ·  new here? unixcore.sh/blog/faq" },
			timestamp: new Date(p.published_at ?? Date.now()).toISOString(),
		}],
		components: [{
			type: 1,
			components: [
				{ type: 2, style: 5, label: "read the post", url: postUrl },
				{ type: 2, style: 5, label: "blog faq", url: `${config.publicUrl}/blog/faq` },
			],
		}],
	};
}

export async function announcePost(p: PostView) {
	if (!config.blog.webhookUrl) return;
	const url = `${config.blog.webhookUrl}${config.blog.webhookUrl.includes("?") ? "&" : "?"}with_components=true`;
	try {
		const r = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(postAnnouncement(p)),
		});
		if (!r.ok) console.error(`[blog] announcing /blog/${p.slug}: ${r.status} ${await r.text()}`);
	} catch (e) {
		console.error(`[blog] announcing /blog/${p.slug}:`, e);
	}
}
