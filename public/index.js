"use strict";
/**
 * @type {HTMLFormElement}
 */
const form = document.getElementById("sj-form");
/**
 * @type {HTMLInputElement}
 */
const address = document.getElementById("sj-address");
/**
 * @type {HTMLInputElement}
 */
const searchEngine = document.getElementById("sj-search-engine");
/**
 * @type {HTMLParagraphElement}
 */
const error = document.getElementById("sj-error");
/**
 * @type {HTMLPreElement}
 */
const errorCode = document.getElementById("sj-error-code");

const { ScramjetController } = $scramjetLoadController();

const scramjet = new ScramjetController({
	files: {
		wasm: "/scram/scramjet.wasm.wasm",
		all: "/scram/scramjet.all.js",
		sync: "/scram/scramjet.sync.js",
	},
});

scramjet.init();

const connection = new BareMux.BareMuxConnection("/baremux/worker.js");

/**
 * Tell the page that embeds us (SumenSite) how loading is going, so it can keep
 * its loading screen up until the game is really there, and retry if it fails.
 * status: "booting" | "warm" | "loaded" | "error"
 */
function notify(status, detail) {
	try {
		if (window.parent !== window) {
			window.parent.postMessage({ source: "sumen-proxy", status, detail }, "*");
		}
	} catch {
		// not embedded, or the parent went away
	}
}

function showError(message, err) {
	error.textContent = message;
	errorCode.textContent = err ? String(err) : "";
	notify("error", message + (err ? ": " + err : ""));
}

function withTimeout(promise, ms, label) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(label + " timed out")), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const wispUrl =
	(location.protocol === "https:" ? "wss" : "ws") +
	"://" +
	location.host +
	"/wisp/";

async function setupTransport() {
	if ((await connection.getTransport()) !== "/epoxy/index.mjs") {
		await connection.setTransport("/epoxy/index.mjs", [{ wisp: wispUrl }]);
	}
}

// Register the service worker and set up the transport at the same time (they
// don't depend on each other), once per page. A failed attempt is retried once
// since the first request after a cold start is the one most likely to drop.
let preparing = null;
function prepare() {
	if (!preparing) {
		const attempt = () =>
			withTimeout(
				Promise.all([registerSW(), setupTransport()]),
				20000,
				"Starting the proxy"
			);
		preparing = attempt().catch(() => attempt());
		preparing.catch(() => {
			preparing = null;
		});
	}
	return preparing;
}

function openFrame(target) {
	const frame = scramjet.createFrame();
	frame.frame.id = "sj-frame";
	document.body.appendChild(frame.frame);

	// The empty frame fires a load of its own; only the real page counts.
	let announced = false;
	frame.frame.addEventListener("load", () => {
		try {
			if (frame.frame.contentWindow.location.href === "about:blank") return;
		} catch {
			// cross-origin: that means a real page
		}
		if (!announced) {
			announced = true;
			notify("loaded");
		}
	});

	frame.go(target);
	return frame;
}

async function autoLoadFromHash() {
	const hash = location.hash.slice(1); // remove "#"
	if (!hash) return;

	try {
		await prepare();
	} catch (err) {
		showError("Failed to start the proxy.", err);
		return;
	}

	// "#warm" only gets everything ready (worker installed, scripts and
	// transport cached) so the first real game opens fast.
	if (hash === "warm") {
		notify("warm");
		return;
	}

	// If user typed just a domain, fix it
	let target = hash.startsWith("http") ? hash : "https://" + hash;

	try {
		openFrame(target);
	} catch (err) {
		showError("Failed to open the page.", err);
		return;
	}

	// Optional: hide the search form
	if (form) form.style.display = "none";
}

form.addEventListener("submit", async (event) => {
	event.preventDefault();

	try {
		await prepare();
	} catch (err) {
		showError("Failed to start the proxy.", err);
		throw err;
	}

	const url = search(address.value, searchEngine.value);
	openFrame(url);
});

notify("booting");
autoLoadFromHash();
