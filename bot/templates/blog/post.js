// Post page: counts the view once the page has loaded (so crawlers that don't run
// scripts aren't counted), and hearts without reloading the page.
(() => {
	const post = document.querySelector("article[data-slug]");
	if (!post) return;
	const base = `/blog/${encodeURIComponent(post.dataset.slug)}`;
	fetch(`${base}/view`, { method: "POST", keepalive: true }).catch(() => {});

	const form = document.querySelector(".heart-form");
	if (!form) return;
	const btn = form.querySelector(".heart");
	const want = form.querySelector('input[name="heart"]');
	form.addEventListener("submit", async e => {
		e.preventDefault();
		if (btn.disabled) return;
		btn.disabled = true;
		try {
			const res = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { accept: "application/json" } });
			if (!res.ok) throw new Error(String(res.status));
			const r = await res.json();
			btn.classList.toggle("on", r.hearted);
			btn.setAttribute("aria-pressed", String(r.hearted));
			btn.title = r.hearted ? "take your heart back" : "heart this post";
			btn.querySelector(".n").textContent = r.hearts;
			want.value = r.hearted ? "off" : "on";
		} catch {
			form.submit(); // fall back to the plain form post
		} finally {
			btn.disabled = false;
		}
	});
})();
