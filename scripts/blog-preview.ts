// Local blog preview without Discord: runs the real blog server (bot/blog/server.ts)
// with a stand-in Discord client. "DMs" are printed here and the latest code is shown
// at http://localhost:8099. Data lives in data/blog-preview/, apart from the bot's DB.
// Writers: sirro (admin) and milk. Start Caddy too (launch.json "caddy-local") and
// open http://localhost:8000/blog.
//   cd bot && bun ../scripts/blog-preview.ts
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
Object.assign(process.env, {
	TOKEN: "preview", GUILD_ID: "1", SFTPGO_ADMIN_USERNAME: "x", SFTPGO_ADMIN_PASSWORD: "x",
	DB_PATH: path.join(ROOT, "data/blog-preview/blog.db"),
	BLOG_MEDIA_DIR: path.join(ROOT, "data/blog-preview/media"),
});
const { startBlog } = await import("../bot/blog/server");
const { Authors, Posts } = await import("../bot/blog/store");

let lastCode = "(no code sent yet)";
const member = (id: string, username: string, displayName: string) => ({
	id, user: { username }, displayName,
	displayAvatarURL: () => "/_hub/asya.png",
	send: async (text: string) => {
		lastCode = `${username}: ${text.match(/\*\*(\d{6})\*\*/)![1]}`;
		console.log(`[dm -> ${username}] ${text}`);
	},
});
const members = [member("111", "sirro", "sirro"), member("222", "milk", "milk"), member("333", "stranger", "stranger")];
const client = {
	isReady: () => true,
	guilds: { fetch: async () => ({ members: { search: async ({ query }: { query: string }) =>
		members.filter(m => m.user.username.startsWith(query)) } }) },
};

if (!Authors.byUsername("sirro")) {
	const sirro = Authors.allow("sirro");
	Authors.setAdmin(sirro.id, true);
	Authors.refreshProfile(sirro.id, { discordId: "111", username: "sirro", displayName: "sirro", avatarUrl: "/_hub/asya.png" });
	Authors.allow("milk");
	Posts.create(sirro.id, "welcome-to-the-blog", "welcome to the blog",
		"this is a sample post so the list isn't empty.\n\n## a heading\n\nsome **bold**, some `code`, a [link](https://unixcore.sh).\n\n" +
		"> a quote\n\n![asya](/_hub/asya.png \"captions come from the image title\")\n\n```sh\nscripts/blog.sh allow someone\n```\n", "published");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
startBlog(client as any);
Bun.serve({
	port: 8099,
	fetch: () => new Response(`<meta http-equiv="refresh" content="2"><pre style="font:24px monospace">latest sign-in code\n\n${lastCode}</pre>`,
		{ headers: { "content-type": "text/html" } }),
});
console.log("sign-in codes: http://localhost:8099   blog (via caddy-local): http://localhost:8000/blog");
