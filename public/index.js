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

const { Controller, config: controllerConfig } = $scramjetController;
Object.assign(controllerConfig, {
	scramjetPath: "/scram/scramjet.js",
	wasmPath: "/scram/scramjet.wasm",
	injectPath: "/controller/controller.inject.js",
});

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

// Register the service worker and set up the controller (with the transport)
// at once, once per page. A failed attempt is retried once since the first
// request after a cold start is the one most likely to drop.
let preparing = null;
async function setup() {
	const serviceworker = await registerSW();
	const transport = new EpoxyTransport.default({ wisp: wispUrl });
	const controller = new Controller({ serviceworker, transport });
	await controller.wait();
	return controller;
}

function prepare() {
	if (!preparing) {
		const attempt = () => withTimeout(setup(), 20000, "Starting the proxy");
		preparing = attempt().catch(() => attempt());
		preparing.catch(() => {
			preparing = null;
		});
	}
	return preparing;
}

function openFrame(controller, target) {
	const element = document.createElement("iframe");
	element.id = "sj-frame";
	document.body.appendChild(element);

	// Pages that try to open a new window come back here, in the browser view.
	const frame = controller.createFrame(element, {
		plugins: [
			new $scramjetUtils.HttpCachePlugin(),
			new $scramjetUtils.CatchEscapedLinksPlugin(
				(url) => location.origin + "/?ui=browser#" + url.href
			),
		],
	});

	// The empty frame fires a load of its own; only the real page counts.
	let announced = false;
	element.addEventListener("load", () => {
		try {
			if (element.contentWindow.location.href === "about:blank") return;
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

// ?ui=browser turns the page into a small browser (tabs, address bar...).
const browserMode = new URLSearchParams(location.search).get("ui") === "browser";

async function autoLoadFromHash() {
	const hash = location.hash.slice(1); // remove "#"

	if (browserMode && hash !== "warm") {
		// Draw the browser straight away; the first page opens as soon as the
		// proxy is ready (the tab shows an error and a retry if it isn't).
		startBrowser({
			target: hash ? (hash.startsWith("http") ? hash : "https://" + hash) : "",
			ready: prepare,
		});
		return;
	}

	if (!hash) return;

	let controller;
	try {
		controller = await prepare();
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
		openFrame(controller, target);
	} catch (err) {
		showError("Failed to open the page.", err);
		return;
	}

	// Optional: hide the search form
	if (form) form.style.display = "none";
}

form.addEventListener("submit", async (event) => {
	event.preventDefault();

	let controller;
	try {
		controller = await prepare();
	} catch (err) {
		showError("Failed to start the proxy.", err);
		throw err;
	}

	const url = search(address.value, searchEngine.value);
	openFrame(controller, url);
});

notify("booting");
autoLoadFromHash();
