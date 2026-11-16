// /blog: manage who can write on unixcore.sh/blog. Needs Manage Server.
// The same things (and more) are in blog-admin.ts / scripts/blog.sh.
import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import type { DiscordCommand } from "../bot";
import { Authors, Posts } from "../blog/store";

const eph = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as const;

const Blog: DiscordCommand = {
	data: new SlashCommandBuilder()
		.setName("blog")
		.setDescription("unixcore.sh/blog writers")
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand(s => s.setName("allow").setDescription("Let someone sign in and write")
			.addUserOption(o => o.setName("user").setDescription("Member").setRequired(true)))
		.addSubcommand(s => s.setName("revoke").setDescription("Take away writing access and sign them out (posts stay up)")
			.addUserOption(o => o.setName("user").setDescription("Member").setRequired(true)))
		.addSubcommand(s => s.setName("list").setDescription("Show the writer list")),

	execute: async i => {
		const sub = i.options.getSubcommand();
		if (sub === "list") {
			const posts = Posts.all();
			const lines = Authors.all().map(a => {
				const n = posts.filter(p => p.author_id === a.id).length;
				const who = a.discord_id ? `<@${a.discord_id}>` : `\`${a.username}\``;
				return `${who} ${a.revoked_at ? "(revoked)" : a.discord_id ? "" : "(hasn't signed in)"} ${n} posts${a.is_admin ? ", admin" : ""}`;
			});
			return void i.reply({ content: lines.length ? lines.join("\n") : "No writers yet.", ...eph });
		}
		const user = i.options.getUser("user", true);
		if (sub === "allow") {
			Authors.allow(user.username, user.id);
			return void i.reply({ content: `<@${user.id}> can now sign in at /blog/login with \`${user.username}\`.`, ...eph });
		}
		const a = Authors.byDiscordId(user.id) ?? Authors.byUsername(user.username);
		if (!a) return void i.reply({ content: `<@${user.id}> isn't a writer.`, ...eph });
		Authors.revoke(a.id);
		return void i.reply({ content: `Revoked <@${user.id}> and signed them out. Their posts are still up.`, ...eph });
	},
};

export default Blog;
