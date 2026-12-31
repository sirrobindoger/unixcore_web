// New year's posts: one line in NEWYEAR_CHANNEL each time midnight reaches a new time zone. Same zones and places as the
// countdown on the hub (ZONES in templates/hub.html), so change both together. Off while NEWYEAR_CHANNEL is blank.
import { type Client, Events, MessageFlags } from "discord.js";
import { config } from "./config";
import { NewYearPosts } from "./db";

// [minutes ahead of UTC on jan 1, ...[flag, ...places]]. US states and cities share one US flag.
type Stop = [offset: number, ...groups: [flag: string, ...places: string[]][]];
const STOPS: Stop[] = [
	[840, ["🇰🇮", "Kiritimati"]],
	[825, ["🇳🇿", "the Chatham Islands"]],
	[780, ["🇳🇿", "New Zealand"], ["🇼🇸", "Samoa"], ["🇹🇴", "Tonga"]],
	[720, ["🇫🇯", "Fiji"], ["🇹🇻", "Tuvalu"], ["🇲🇭", "the Marshall Islands"]],
	[660, ["🇦🇺", "Sydney", "Melbourne"], ["🇸🇧", "the Solomon Islands"], ["🇳🇨", "New Caledonia"]],
	[630, ["🇦🇺", "Adelaide"]],
	[600, ["🇦🇺", "Brisbane"], ["🇵🇬", "Papua New Guinea"], ["🇬🇺", "Guam"], ["🇷🇺", "Vladivostok"]],
	[570, ["🇦🇺", "Darwin"]],
	[540, ["🇯🇵", "Japan"], ["🇰🇷", "South Korea"], ["🇰🇵", "North Korea"], ["🇵🇼", "Palau"]],
	[525, ["🇦🇺", "Eucla, Australia"]],
	[480, ["🇨🇳", "China"], ["🇵🇭", "the Philippines"], ["🇹🇼", "Taiwan"], ["🇸🇬", "Singapore"], ["🇲🇾", "Malaysia"], ["🇦🇺", "Perth"]],
	[420, ["🇻🇳", "Vietnam"], ["🇹🇭", "Thailand"], ["🇰🇭", "Cambodia"], ["🇱🇦", "Laos"], ["🇮🇩", "Jakarta"]],
	[390, ["🇲🇲", "Myanmar"]],
	[360, ["🇧🇩", "Bangladesh"], ["🇧🇹", "Bhutan"], ["🇰🇬", "Kyrgyzstan"]],
	[345, ["🇳🇵", "Nepal"]],
	[330, ["🇮🇳", "India"], ["🇱🇰", "Sri Lanka"]],
	[300, ["🇵🇰", "Pakistan"], ["🇰🇿", "Kazakhstan"], ["🇺🇿", "Uzbekistan"], ["🇲🇻", "the Maldives"]],
	[270, ["🇦🇫", "Afghanistan"]],
	[240, ["🇦🇪", "Dubai"], ["🇬🇪", "Georgia"], ["🇦🇲", "Armenia"], ["🇦🇿", "Azerbaijan"]],
	[210, ["🇮🇷", "Iran"]],
	[180, ["🇹🇷", "Turkey"], ["🇸🇦", "Saudi Arabia"], ["🇷🇺", "Moscow"], ["🇰🇪", "Kenya"], ["🇮🇶", "Iraq"], ["🇪🇹", "Ethiopia"]],
	[120, ["🇺🇦", "Ukraine"], ["🇫🇮", "Finland"], ["🇬🇷", "Greece"], ["🇪🇬", "Egypt"], ["🇷🇴", "Romania"], ["🇿🇦", "South Africa"]],
	[60, ["🇩🇪", "Germany"], ["🇫🇷", "France"], ["🇵🇱", "Poland"], ["🇮🇹", "Italy"], ["🇪🇸", "Spain"], ["🇸🇪", "Sweden"], ["🇳🇬", "Nigeria"]],
	[0, ["🇬🇧", "the UK"], ["🇮🇪", "Ireland"], ["🇵🇹", "Portugal"], ["🇮🇸", "Iceland"], ["🇬🇭", "Ghana"]],
	[-60, ["🇨🇻", "Cape Verde"], ["🇵🇹", "the Azores"]],
	[-120, ["🇬🇱", "Nuuk, Greenland"]],
	[-180, ["🇧🇷", "Brazil"], ["🇦🇷", "Argentina"], ["🇨🇱", "Chile"], ["🇺🇾", "Uruguay"]],
	[-210, ["🇨🇦", "Newfoundland"]],
	[-240, ["🇵🇷", "Puerto Rico"], ["🇨🇦", "Nova Scotia"], ["🇻🇪", "Venezuela"], ["🇧🇴", "Bolivia"]],
	[-300, ["🇺🇸", "New York", "Florida"], ["🇨🇦", "Toronto"], ["🇨🇴", "Colombia"], ["🇵🇪", "Peru"], ["🇯🇲", "Jamaica"]],
	[-360, ["🇺🇸", "Texas", "Chicago", "New Orleans"], ["🇲🇽", "Mexico City"], ["🇬🇹", "Guatemala"]],
	[-420, ["🇺🇸", "Denver", "Arizona", "Utah", "New Mexico"]],
	[-480, ["🇺🇸", "Los Angeles", "Washington State", "Las Vegas"], ["🇲🇽", "Tijuana"]],
	[-540, ["🇺🇸", "Alaska"]],
	[-570, ["🇵🇫", "the Marquesas Islands"]],
	[-600, ["🇺🇸", "Hawaii"], ["🇵🇫", "Tahiti"]],
	[-660, ["🇦🇸", "American Samoa"], ["🇳🇺", "Niue"]],
	[-720, ["🇺🇸", "Baker Island"]],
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
