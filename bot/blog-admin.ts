// Blog writer admin. On the server, run it through scripts/blog.sh (it runs this as
// the sftpgo user over ssh). Locally: cd bot && bun blog-admin.ts <command>.
//
//   list                       writers, their status and post counts
//   allow <username> [admin]   whitelist a Discord username (or restore a revoked one)
//   revoke <username>          remove access and sign them out everywhere (posts stay up)
//   admin <username> on|off    admins can edit/delete anyone's posts
//   posts [username]           list posts
//   unpublish <slug>           turn a post back into a draft
//   delete-post <slug>         delete a post
import { Authors, Posts, normUsername } from "./blog/store";

const [cmd, arg, arg2] = process.argv.slice(2);
const die = (m: string): never => { console.error(m); process.exit(1); };
const date = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : "-");
const author = (u?: string) => Authors.byUsername(u ?? die("which username?")) ?? die(`no writer called ${u}`);

switch (cmd) {
	case "list": {
		const posts = Posts.all();
		const rows = Authors.all();
		if (!rows.length) console.log("no writers yet");
		for (const a of rows) {
			const n = posts.filter(p => p.author_id === a.id).length;
			const state = a.revoked_at ? `revoked ${date(a.revoked_at)}` : a.discord_id ? "active" : "never signed in";
			console.log(`${a.username.padEnd(24)} ${state.padEnd(20)} ${String(n).padStart(3)} posts${a.is_admin ? "  admin" : ""}  added ${date(a.added_at)}`);
		}
		break;
	}
	case "allow": {
		const u = normUsername(arg ?? die("which username?"));
		if (!/^[a-z0-9_.]{2,32}$/.test(u)) die(`"${u}" isn't a valid Discord username`);
		const a = Authors.allow(u);
		if (arg2 === "admin") Authors.setAdmin(a.id, true);
		console.log(`${u} can sign in at /blog/login${arg2 === "admin" ? " (admin)" : ""}`);
		break;
	}
	case "revoke": {
		const a = author(arg);
		Authors.revoke(a.id);
		console.log(`revoked ${a.username}; signed out everywhere. their posts are still up (unpublish/delete-post to take them down).`);
		break;
	}
	case "admin": {
		const a = author(arg);
		if (arg2 !== "on" && arg2 !== "off") die("admin <username> on|off");
		Authors.setAdmin(a.id, arg2 === "on");
		console.log(`${a.username} admin ${arg2}`);
		break;
	}
	case "posts": {
		const a = arg ? author(arg) : null;
		const rows = Posts.all().filter(p => !a || p.author_id === a.id);
		if (!rows.length) console.log("no posts");
		for (const p of rows)
			console.log(`${p.status.padEnd(10)} ${date(p.published_at ?? p.updated_at)}  ${p.username.padEnd(20)} /blog/${p.slug}  "${p.title}"`);
		break;
	}
	case "unpublish": {
		const p = Posts.bySlug(arg ?? die("which slug?")) ?? die(`no post /blog/${arg}`);
		Posts.setStatus(p.id, "draft");
		console.log(`/blog/${p.slug} is a draft again`);
		break;
	}
	case "delete-post": {
		const p = Posts.bySlug(arg ?? die("which slug?")) ?? die(`no post /blog/${arg}`);
		Posts.remove(p.id);
		console.log(`deleted /blog/${p.slug} ("${p.title}" by ${p.username})`);
		break;
	}
	default:
		die("usage: list | allow <username> [admin] | revoke <username> | admin <username> on|off | posts [username] | unpublish <slug> | delete-post <slug>");
}
