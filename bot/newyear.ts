// New year's posts: as midnight reaches each big region, one line in NEWYEAR_CHANNEL. Goes with the countdown on the hub
// (templates/hub.html), but only the major stops, so it stays around one post an hour at most. Off while NEWYEAR_CHANNEL is blank.
import { type Client, Events, MessageFlags } from "discord.js";
import { config } from "./config";
import { NewYearPosts } from "./db";

// [minutes ahead of UTC on jan 1, ...[flag, ...places]]. US states and cities share one US flag.
type Stop = [offset: number, ...groups: [flag: string, ...places: string[]][]];
const STOPS: Stop[] = [
	[780, ["🇳🇿", "New Zealand"]],
	[660, ["🇦🇺", "Sydney", "Melbourne"]],
	[540, ["🇯🇵", "Japan"], ["🇰🇷", "South Korea"]],
	[480, ["🇨🇳", "China"], ["🇵🇭", "the Philippines"], ["🇹🇼", "Taiwan"], ["🇸🇬", "Singapore"]],
	[420, ["🇻🇳", "Vietnam"], ["🇹🇭", "Thailand"], ["🇮🇩", "Jakarta"]],
	[330, ["🇮🇳", "India"], ["🇱🇰", "Sri Lanka"]],
	[180, ["🇹🇷", "Turkey"], ["🇸🇦", "Saudi Arabia"], ["🇷🇺", "Moscow"], ["🇰🇪", "Kenya"]],
	[120, ["🇺🇦", "Ukraine"], ["🇫🇮", "Finland"], ["🇬🇷", "Greece"], ["🇪🇬", "Egypt"], ["🇿🇦", "South Africa"]],
	[60, ["🇩🇪", "Germany"], ["🇫🇷", "France"], ["🇵🇱", "Poland"], ["🇮🇹", "Italy"], ["🇪🇸", "Spain"]],
	[0, ["🇬🇧", "the UK"], ["🇮🇪", "Ireland"], ["🇵🇹", "Portugal"]],
	[-180, ["🇧🇷", "Brazil"], ["🇦🇷", "Argentina"], ["🇨🇱", "Chile"]],
	[-300, ["🇺🇸", "New York", "Florida"], ["🇨🇦", "Toronto"], ["🇨🇴", "Colombia"]],
	[-360, ["🇺🇸", "Texas", "Chicago"], ["🇲🇽", "Mexico City"]],
	[-420, ["🇺🇸", "Denver", "Arizona", "Utah"]],
	[-480, ["🇺🇸", "Los Angeles", "Washington State", "Las Vegas"]],
	[-600, ["🇺🇸", "Hawaii"]],
	[-780, ["", "THE WORLD AND EVERYONE IN IT"]], // when the hub says so: an hour after the last midnight on earth
];

const MIN = 60_000;
const LATE = 10 * MIN; // if the bot was down at midnight, still post up to this late; after that skip it

const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);

/** Every post for the new year `year`, in order. */
export function newYearPosts(year: number) {
	return STOPS.map(([offset, ...groups]) => ({
		key: `${year}:${offset}`,
		at: Date.UTC(year, 0, 1) - offset * MIN,
		// the flag goes before the first place it covers
		content: `🎊 Happy New Year's for ${list(groups.flatMap(([flag, ...places]) => places.map((p, i) => (i || !flag ? p : `${flag} ${p}`))))}`,
	}));
}

/** The new year `now` is closest to: the next one in december, this one otherwise. */
const yearFor = (now: number) => {
	const d = new Date(now);
	return d.getUTCFullYear() + (d.getUTCMonth() === 11 ? 1 : 0);
};

/** Send whatever is due. Each post is claimed in the database first, so a restart can never send it twice. */
export async function sendDue(now: number, send: (content: string) => Promise<unknown>) {
	for (const p of newYearPosts(yearFor(now))) {
		if (now < p.at || now >= p.at + LATE || !NewYearPosts.claim(p.key)) continue;
		try {
			await send(p.content);
			console.log(`[newyear] posted: ${p.content}`);
		} catch (e) {
			NewYearPosts.release(p.key); // the next tick tries again
			console.error(`[newyear] couldn't post "${p.content}":`, e);
		}
	}
}

export function startNewYear(client: Client) {
	const id = config.newYearChannel;
	if (!id) return;
	client.once(Events.ClientReady, async () => {
		const ch = await client.channels.fetch(id).catch(() => null);
		if (!ch?.isSendable()) return console.error(`[newyear] NEWYEAR_CHANNEL ${id} isn't a channel the bot can post in`);
		// no pings, and silent so it doesn't light up everyone's phone all day
		const send = (content: string) => ch.send({ content, allowedMentions: { parse: [] }, flags: MessageFlags.SuppressNotifications });
		let busy = false;
		const tick = async () => {
			if (busy) return;
			busy = true;
			try { await sendDue(Date.now(), send); } catch (e) { console.error("[newyear]", e); } finally { busy = false; }
		};
		console.log(`[newyear] on, posting in ${id}`);
		await tick();
		setInterval(tick, 5000);
	});
}
