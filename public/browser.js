"use strict";
/**
 * A small browser around the proxy: tabs, address bar, back, forward, reload
 * and full screen. Turned on with ?ui=browser (SumenSite's home search does
 * this); game links skip it and stay full screen.
 *
 * Uses these from index.js: search, notify (and the scramjet globals).
 * ready() resolves to the scramjet Controller once the proxy is up.
 */

const BROWSER_ICONS = {
	back: '<path d="m15 5-7 7 7 7"/>',
	forward: '<path d="m9 5 7 7-7 7"/>',
	reload: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
	stop: '<path d="M18 6 6 18M6 6l12 12"/>',
	full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
	exit: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
	plus: '<path d="M12 5v14M5 12h14"/>',
	home: '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1v-8Z"/>',
	globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
	search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
};

function browserIcon(name) {
	return (
		'<svg class="bi" viewBox="0 0 24 24" aria-hidden="true">' +
		BROWSER_ICONS[name] +
		"</svg>"
	);
}

function startBrowser({ target, ready }) {
	const SEARCH = "https://duckduckgo.com/?q=%s";
	const QUICK = [
		["duckduckgo", "https://duckduckgo.com/"],
		["wikipedia", "https://www.wikipedia.org/"],
		["youtube", "https://www.youtube.com/"],
		["github", "https://github.com/"],
	];
	const embedded = window.parent !== window;

	document.body.classList.add("browser");

	const root = document.createElement("div");
	root.id = "br";
	root.innerHTML =
		'<div class="br-hot"></div>' +
		'<div class="br-chrome">' +
		'<div class="br-tabs" role="tablist" aria-label="Tabs"></div>' +
		'<div class="br-bar">' +
		'<button type="button" class="br-btn" data-act="back" aria-label="Back" title="Back">' + browserIcon("back") + "</button>" +
		'<button type="button" class="br-btn" data-act="forward" aria-label="Forward" title="Forward">' + browserIcon("forward") + "</button>" +
		'<button type="button" class="br-btn" data-act="reload" aria-label="Reload" title="Reload">' + browserIcon("reload") + "</button>" +
		'<form class="br-url" autocomplete="off">' + browserIcon("search") +
		'<input type="text" spellcheck="false" aria-label="Address" placeholder="search or type a link" /></form>' +
		'<button type="button" class="br-btn" data-act="full" aria-label="Full screen" title="Full screen">' + browserIcon("full") + "</button>" +
		"</div>" +
		'<div class="br-load"></div>' +
		"</div>" +
		'<div class="br-views"></div>';
	document.body.appendChild(root);

	const tabsEl = root.querySelector(".br-tabs");
	const viewsEl = root.querySelector(".br-views");
	const chrome = root.querySelector(".br-chrome");
	const input = root.querySelector(".br-url input");
	const reloadBtn = root.querySelector('[data-act="reload"]');
	const fullBtn = root.querySelector('[data-act="full"]');

	const tabs = [];
	let active = null;
	let seq = 0;
	let announced = false;
	let typing = false; // true while someone is editing the address

	// ----- top of the window: home, tabs, new tab -----
	const homeBtn = document.createElement("button");
	homeBtn.type = "button";
	homeBtn.className = "br-btn br-home";
	homeBtn.title = "Back to SumenSite";
	homeBtn.setAttribute("aria-label", "Back to SumenSite");
	homeBtn.innerHTML = browserIcon("home");
	homeBtn.hidden = !embedded;
	homeBtn.addEventListener("click", () => notify("close"));

	const newBtn = document.createElement("button");
	newBtn.type = "button";
	newBtn.className = "br-btn br-new";
	newBtn.title = "New tab";
	newBtn.setAttribute("aria-label", "New tab");
	newBtn.innerHTML = browserIcon("plus");
	newBtn.addEventListener("click", () => addTab());

	const tabList = document.createElement("div");
	tabList.className = "br-tablist";
	tabsEl.append(homeBtn, tabList, newBtn);

	function hostOf(url) {
		try {
			return new URL(url).hostname.replace(/^www\./, "");
		} catch {
			return "";
		}
	}

	function titleOf(tab) {
		let t = "";
		try {
			t = (tab.frame.contentDocument.title || "").trim();
		} catch {
			// not readable yet
		}
		return t || hostOf(tab.url) || "new tab";
	}

	function paintTab(tab) {
		const label = titleOf(tab);
		tab.label.textContent = label;
		tab.el.title = label;
		tab.el.classList.toggle("loading", tab.loading);
	}

	function paintBar() {
		if (!active) return;
		chrome.classList.toggle("loading", active.loading);
		reloadBtn.innerHTML = browserIcon(active.loading ? "stop" : "reload");
		reloadBtn.title = active.loading ? "Stop" : "Reload";
		reloadBtn.setAttribute("aria-label", reloadBtn.title);
		if (!typing) input.value = active.url || "";
	}

	// ----- tabs -----
	function addTab(url) {
		// The iframe exists right away; the scramjet frame is attached to it
		// when the first page is opened (go), once the proxy is ready.
		const frame = document.createElement("iframe");
		frame.className = "br-frame";
		frame.title = "page";
		frame.allow =
			"autoplay; fullscreen; gamepad; clipboard-read; clipboard-write; pointer-lock; keyboard-map";
		frame.setAttribute("allowfullscreen", "");
		frame.hidden = true;
		viewsEl.appendChild(frame);

		const tab = { id: ++seq, sf: null, frame, url: "", loading: false, started: false };

		const el = document.createElement("div");
		el.className = "br-tab";
		el.setAttribute("role", "tab");
		const label = document.createElement("span");
		label.className = "br-tab-label";
		const spin = document.createElement("i");
		spin.className = "br-spin";
		const close = document.createElement("button");
		close.type = "button";
		close.className = "br-tab-x";
		close.setAttribute("aria-label", "Close tab");
		close.innerHTML = browserIcon("stop");
		el.append(spin, label, close);
		tab.el = el;
		tab.label = label;

		el.addEventListener("click", (e) => {
			if (!close.contains(e.target)) select(tab);
		});
		close.addEventListener("click", () => closeTab(tab));

		const start = document.createElement("div");
		start.className = "br-start";
		start.innerHTML =
			'<h1>new tab</h1><form class="br-start-form">' + browserIcon("search") +
			'<input type="text" spellcheck="false" placeholder="search or type a link" aria-label="Search or type a link" /></form>' +
			'<div class="br-quick"></div><p class="br-msg" role="alert"></p>';
		const quick = start.querySelector(".br-quick");
		for (const [name, href] of QUICK) {
			const b = document.createElement("button");
			b.type = "button";
			b.textContent = name;
			b.addEventListener("click", () => go(tab, href));
			quick.appendChild(b);
		}
		start.querySelector("form").addEventListener("submit", (e) => {
			e.preventDefault();
			const v = start.querySelector("input").value.trim();
			if (v) go(tab, v);
		});
		start.hidden = true;
		viewsEl.appendChild(start);
		tab.start = start;

		frame.addEventListener("load", () => {
			try {
				if (frame.contentWindow.location.href === "about:blank") return;
			} catch {
				// cross-origin: that is a real page
			}
			tab.loading = false;
			paintTab(tab);
			if (tab === active) paintBar();
			if (!announced) {
				announced = true;
				notify("loaded");
			}
		});

		tabs.push(tab);
		tabList.appendChild(el);
		paintTab(tab);
		select(tab, !url);
		if (url) go(tab, url);
		return tab;
	}

	function select(tab, focus = true) {
		active = tab;
		typing = false;
		for (const t of tabs) {
			const on = t === tab;
			t.el.classList.toggle("on", on);
			t.el.setAttribute("aria-selected", String(on));
			t.frame.hidden = !on || !t.started;
			t.start.hidden = !on || t.started;
		}
		tab.el.scrollIntoView({ block: "nearest", inline: "nearest" });
		paintBar();
		if (!tab.started && focus) input.focus();
	}

	function closeTab(tab) {
		const i = tabs.indexOf(tab);
		if (i < 0) return;
		tabs.splice(i, 1);
		tab.el.remove();
		tab.start.remove();
		tab.frame.remove();
		if (!tabs.length) return addTab();
		if (active === tab) select(tabs[Math.min(i, tabs.length - 1)]);
	}

	// A page that opens a new window or tab (target=_blank, window.open) gets
	// a tab here instead of a real browser window.
	class NewTabPlugin extends $scramjetUtils.ManagedPlugin {
		constructor() {
			super("sumen-new-tab", []);
		}
		install(frame) {
			this.tap(
				frame.hooks.fetch.intercept,
				(context, props) => {
					if (context.parsed.destination !== "document") return;
					addTab(context.parsed.url.href);
					props.response = {
						body: "<!doctype html><title>opened</title><p>opened in a tab.</p><script>window.close()</script>",
						status: 200,
						statusText: "OK",
						headers: $scramjet.ScramjetHeaders.fromRawHeaders([
							["Content-Type", "text/html; charset=utf-8"],
						]),
					};
				},
				{ after: ["scramjet-http-cache"] }
			);
		}
	}

	function attach(controller, tab) {
		return controller.createFrame(tab.frame, {
			plugins: [
				new $scramjetUtils.HttpCachePlugin(),
				new $scramjetUtils.UrlWatcherPlugin((url) => {
					tab.url = String(url);
					paintTab(tab);
					if (tab === active) paintBar();
				}),
				new NewTabPlugin(),
			],
		});
	}

	async function go(tab, text) {
		const url = search(text, SEARCH);
		tab.started = true;
		tab.url = url;
		tab.loading = true;
		tab.start.querySelector(".br-msg").textContent = "";
		if (tab === active) select(tab);
		paintTab(tab);
		paintBar();
		try {
			const controller = await ready();
			if (!tab.sf) tab.sf = attach(controller, tab);
			tab.sf.go(url);
		} catch (err) {
			tab.started = false;
			tab.loading = false;
			tab.start.querySelector(".br-msg").textContent =
				"couldnt start the proxy (" + (err && err.message ? err.message : err) + "). press enter to try again.";
			if (tab === active) select(tab);
			paintTab(tab);
			paintBar();
			notify("error", String(err));
		}
	}

	// ----- toolbar -----
	root.querySelector(".br-bar").addEventListener("click", (e) => {
		const btn = e.target.closest("[data-act]");
		if (!btn || !active) return;
		const act = btn.dataset.act;
		if (act === "back" && active.sf) active.sf.back();
		else if (act === "forward" && active.sf) active.sf.forward();
		else if (act === "reload" && active.sf) {
			if (active.loading) {
				try {
					active.frame.contentWindow.stop();
				} catch {
					// cross-origin
				}
				active.loading = false;
				paintTab(active);
				paintBar();
			} else {
					active.loading = true;
					paintTab(active);
					paintBar();
					active.sf.reload();
				}
		} else if (act === "full") {
			if (document.fullscreenElement) document.exitFullscreen();
			else document.documentElement.requestFullscreen().catch(() => {});
		}
	});

	root.querySelector(".br-url").addEventListener("submit", (e) => {
		e.preventDefault();
		const v = input.value.trim();
		if (!v || !active) return;
		input.blur();
		typing = false;
		go(active, v);
	});
	input.addEventListener("focus", () => input.select());
	input.addEventListener("input", () => (typing = true));
	input.addEventListener("blur", () => {
		typing = false;
		paintBar();
	});

	document.addEventListener("fullscreenchange", () => {
		const full = !!document.fullscreenElement;
		root.classList.toggle("full", full);
		fullBtn.innerHTML = browserIcon(full ? "exit" : "full");
		fullBtn.title = full ? "Exit full screen" : "Full screen";
		fullBtn.setAttribute("aria-label", fullBtn.title);
	});

	// page titles change without telling us, so look now and then
	setInterval(() => {
		if (document.hidden) return;
		for (const t of tabs) if (t.started) paintTab(t);
	}, 1500);

	notify("ui");
	addTab(target);
	return { addTab };
}
