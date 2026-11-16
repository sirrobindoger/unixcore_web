// Blog editor: write/preview tabs, uploads by button, drag-and-drop or paste,
// a warning before leaving with unsaved changes, and confirm on delete.
(() => {
	for (const f of document.querySelectorAll("form[data-confirm]"))
		f.addEventListener("submit", e => { if (!confirm(f.dataset.confirm)) e.preventDefault(); });

	const form = document.getElementById("editor");
	if (!form) return;
	const body = document.getElementById("body");
	const preview = document.getElementById("preview");
	const status = document.getElementById("status");
	const fileInput = document.getElementById("file");
	const baseHint = status.textContent;

	let dirty = false;
	form.addEventListener("input", () => { dirty = true; });
	form.addEventListener("submit", () => { dirty = false; });
	addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });

	// write / preview
	for (const tab of form.querySelectorAll(".tab")) tab.addEventListener("click", async () => {
		for (const t of form.querySelectorAll(".tab")) t.classList.toggle("on", t === tab);
		const showPreview = tab.dataset.tab === "preview";
		body.hidden = showPreview;
		preview.hidden = !showPreview;
		if (!showPreview) return body.focus();
		preview.innerHTML = "<p class=\"meta\">rendering…</p>";
		const fd = new FormData();
		fd.set("body", body.value);
		try {
			const r = await fetch("/blog/api/preview", { method: "POST", body: fd });
			const j = await r.json();
			preview.innerHTML = j.html || "<p class=\"meta\">nothing to preview.</p>";
		} catch {
			preview.innerHTML = "<p class=\"err\">couldn't render the preview.</p>";
		}
	});

	// insert text at the cursor, on its own line
	function insert(text) {
		const { selectionStart: s, selectionEnd: e, value: v } = body;
		const before = v.slice(0, s), after = v.slice(e);
		const pre = before && !before.endsWith("\n") ? "\n" : "";
		const post = after.startsWith("\n") ? "" : "\n";
		body.value = before + pre + text + post + after;
		body.selectionStart = body.selectionEnd = (before + pre + text + post).length;
		dirty = true;
	}

	let busy = 0;
	async function upload(files) {
		for (const file of files) {
			busy++;
			status.textContent = `uploading ${file.name}…`;
			const fd = new FormData();
			fd.set("file", file);
			try {
				const r = await fetch("/blog/api/upload", { method: "POST", body: fd });
				const j = await r.json().catch(() => ({ error: `upload failed (${r.status}).` }));
				if (!r.ok) throw new Error(j.error || "upload failed.");
				insert(j.markdown);
				status.textContent = `added ${file.name}. ${(j.used / 1024 / 1024).toFixed(1)} MB used.`;
			} catch (err) {
				status.innerHTML = "";
				const s = document.createElement("span");
				s.className = "err";
				s.textContent = `${file.name}: ${err.message}`;
				status.append(s);
			} finally {
				busy--;
			}
		}
		if (!busy) setTimeout(() => { if (!busy) status.textContent = baseHint; }, 6000);
	}

	fileInput.addEventListener("change", () => { upload([...fileInput.files]); fileInput.value = ""; });
	body.addEventListener("dragover", e => { e.preventDefault(); body.classList.add("drop"); });
	body.addEventListener("dragleave", () => body.classList.remove("drop"));
	body.addEventListener("drop", e => {
		body.classList.remove("drop");
		if (!e.dataTransfer?.files.length) return;
		e.preventDefault();
		upload([...e.dataTransfer.files]);
	});
	body.addEventListener("paste", e => {
		const files = [...(e.clipboardData?.files ?? [])];
		if (!files.length) return;
		e.preventDefault();
		upload(files);
	});
})();
