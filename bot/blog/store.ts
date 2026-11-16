// Blog tables: the writer whitelist, sign-in sessions, posts and uploaded media.
// Lives in the bot's SQLite DB next to sites/guestbook.
import { db } from "../db";

db.exec(`
	CREATE TABLE IF NOT EXISTS blog_authors (
		id           INTEGER PRIMARY KEY AUTOINCREMENT,
		username     TEXT UNIQUE NOT NULL,   -- Discord username, lowercase (kept current on each sign-in)
		discord_id   TEXT UNIQUE,            -- bound on first sign-in
		display_name TEXT,
		avatar_url   TEXT,
		is_admin     INTEGER NOT NULL DEFAULT 0,
		added_at     INTEGER NOT NULL,
		revoked_at   INTEGER
	);
	CREATE TABLE IF NOT EXISTS blog_sessions (
		token_hash TEXT PRIMARY KEY,
		author_id  INTEGER NOT NULL,
		created_at INTEGER NOT NULL,
		expires_at INTEGER NOT NULL
	);
	CREATE TABLE IF NOT EXISTS blog_posts (
		id           INTEGER PRIMARY KEY AUTOINCREMENT,
		author_id    INTEGER NOT NULL,
		slug         TEXT UNIQUE NOT NULL,
		title        TEXT NOT NULL,
		body         TEXT NOT NULL,
		status       TEXT NOT NULL DEFAULT 'draft',   -- 'draft' | 'published'
		created_at   INTEGER NOT NULL,
		updated_at   INTEGER NOT NULL,
		published_at INTEGER
	);
	CREATE TABLE IF NOT EXISTS blog_media (
		id         TEXT PRIMARY KEY,   -- file name in BLOG_MEDIA_DIR, e.g. k3j...x9.png
		author_id  INTEGER NOT NULL,
		mime       TEXT NOT NULL,
		bytes      INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS blog_posts_author ON blog_posts(author_id);
	CREATE INDEX IF NOT EXISTS blog_sessions_author ON blog_sessions(author_id);
`);

export type Author = {
	id: number;
	username: string;
	discord_id: string | null;
	display_name: string | null;
	avatar_url: string | null;
	is_admin: number;
	added_at: number;
	revoked_at: number | null;
};

export type PostStatus = "draft" | "published";
export type Post = {
	id: number;
	author_id: number;
	slug: string;
	title: string;
	body: string;
	status: PostStatus;
	created_at: number;
	updated_at: number;
	published_at: number | null;
};
/** A post joined with who wrote it, for rendering. */
export type PostView = Post & Pick<Author, "username" | "display_name" | "avatar_url">;

export const normUsername = (s: string) => s.trim().replace(/^@/, "").toLowerCase();

/**
 * The display name, or null when it's only blank-looking characters (people use Hangul
 * fillers, braille blanks, unassigned code points...), so pages fall back to the username.
 */
const BLANK = /[\s\p{Cf}\p{Cn}\p{Cc}ᅟᅠㅤﾠ⠀]/gu;
export const visibleName = (s: string) => (s.replace(BLANK, "") ? s.trim() : null);

export const Authors = {
	all: () => db.query<Author, []>("SELECT * FROM blog_authors ORDER BY added_at").all(),
	get: (id: number) => db.query<Author, [number]>("SELECT * FROM blog_authors WHERE id = ?").get(id),
	byUsername: (u: string) =>
		db.query<Author, [string]>("SELECT * FROM blog_authors WHERE username = ?").get(normUsername(u)),
	byDiscordId: (id: string) =>
		db.query<Author, [string]>("SELECT * FROM blog_authors WHERE discord_id = ?").get(id),

	/** Whitelist someone (or un-revoke them). Returns the row. */
	allow(username: string, discordId: string | null = null): Author {
		const u = normUsername(username);
		const existing = (discordId && Authors.byDiscordId(discordId)) || Authors.byUsername(u);
		if (existing) {
			db.query("UPDATE blog_authors SET revoked_at = NULL, username = ?, discord_id = COALESCE(?, discord_id) WHERE id = ?")
				.run(u, discordId, existing.id);
			return Authors.get(existing.id)!;
		}
		db.query("INSERT INTO blog_authors (username, discord_id, added_at) VALUES (?, ?, ?)").run(u, discordId, Date.now());
		return Authors.byUsername(u)!;
	},
	/** Take away writing access and sign them out everywhere. Their posts stay up. */
	revoke(id: number) {
		db.query("UPDATE blog_authors SET revoked_at = ? WHERE id = ?").run(Date.now(), id);
		Sessions.removeForAuthor(id);
	},
	setAdmin: (id: number, on: boolean) =>
		db.query("UPDATE blog_authors SET is_admin = ? WHERE id = ?").run(on ? 1 : 0, id),
	/** After a successful sign-in: bind the Discord ID and refresh name/avatar. */
	refreshProfile: (id: number, p: { discordId: string; username: string; displayName: string; avatarUrl: string }) =>
		db.query("UPDATE blog_authors SET discord_id = ?, username = ?, display_name = ?, avatar_url = ? WHERE id = ?")
			.run(p.discordId, normUsername(p.username), visibleName(p.displayName), p.avatarUrl, id),
};

export const Sessions = {
	create: (tokenHash: string, authorId: number, ttlMs: number) =>
		db.query("INSERT INTO blog_sessions (token_hash, author_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
			.run(tokenHash, authorId, Date.now(), Date.now() + ttlMs),
	/** The signed-in author for a session, or null if expired/revoked. */
	author: (tokenHash: string) =>
		db.query<Author, [string, number]>(`
			SELECT a.* FROM blog_sessions s JOIN blog_authors a ON a.id = s.author_id
			WHERE s.token_hash = ? AND s.expires_at > ? AND a.revoked_at IS NULL`).get(tokenHash, Date.now()),
	remove: (tokenHash: string) => db.query("DELETE FROM blog_sessions WHERE token_hash = ?").run(tokenHash),
	removeForAuthor: (authorId: number) =>
		db.query("DELETE FROM blog_sessions WHERE author_id = ?").run(authorId).changes,
	prune: () => db.query("DELETE FROM blog_sessions WHERE expires_at <= ?").run(Date.now()),
};

const POST_VIEW = `
	SELECT p.*, a.username, a.display_name, a.avatar_url
	FROM blog_posts p JOIN blog_authors a ON a.id = p.author_id`;

export const Posts = {
	bySlug: (slug: string) => db.query<PostView, [string]>(`${POST_VIEW} WHERE p.slug = ?`).get(slug),
	published: (limit = 100) =>
		db.query<PostView, [number]>(`${POST_VIEW} WHERE p.status = 'published' ORDER BY p.published_at DESC LIMIT ?`).all(limit),
	byAuthor: (authorId: number, includeDrafts: boolean) =>
		db.query<PostView, [number]>(`${POST_VIEW} WHERE p.author_id = ? ${includeDrafts ? "" : "AND p.status = 'published'"}
			ORDER BY COALESCE(p.published_at, p.updated_at) DESC`).all(authorId),
	slugTaken: (slug: string) => !!db.query("SELECT 1 FROM blog_posts WHERE slug = ?").get(slug),
	create(authorId: number, slug: string, title: string, body: string, status: PostStatus) {
		const now = Date.now();
		db.query(`INSERT INTO blog_posts (author_id, slug, title, body, status, created_at, updated_at, published_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(authorId, slug, title, body, status, now, now, status === "published" ? now : null);
	},
	update(id: number, title: string, body: string, status: PostStatus) {
		// published_at is set the first time a post goes out and kept after that, so edits don't bump it.
		db.query(`UPDATE blog_posts SET title = ?, body = ?, status = ?, updated_at = ?,
			published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END
			WHERE id = ?`).run(title, body, status, Date.now(), status, Date.now(), id);
	},
	setStatus: (id: number, status: PostStatus) =>
		db.query("UPDATE blog_posts SET status = ? WHERE id = ?").run(status, id),
	remove: (id: number) => db.query("DELETE FROM blog_posts WHERE id = ?").run(id).changes > 0,
	all: () => db.query<PostView, []>(`${POST_VIEW} ORDER BY p.id DESC`).all(),
};

export const Media = {
	get: (id: string) =>
		db.query<{ id: string; author_id: number; mime: string; bytes: number }, [string]>("SELECT * FROM blog_media WHERE id = ?").get(id),
	insert: (id: string, authorId: number, mime: string, bytes: number) =>
		db.query("INSERT INTO blog_media (id, author_id, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?)")
			.run(id, authorId, mime, bytes, Date.now()),
	usedBytes: (authorId: number) =>
		db.query<{ n: number | null }, [number]>("SELECT SUM(bytes) AS n FROM blog_media WHERE author_id = ?").get(authorId)!.n ?? 0,
};
