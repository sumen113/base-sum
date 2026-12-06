importScripts("/scram/scramjet.all.js");

const { ScramjetServiceWorker } = $scramjetLoadWorker();
const scramjet = new ScramjetServiceWorker();

// Take over right away on first install and after every update, so an old
// worker never keeps serving a newer deploy's files (that mismatch is what
// causes odd proxy errors after a release).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
	event.waitUntil(self.clients.claim())
);

async function handleRequest(event) {
	try {
		// Cheap after the first call: scramjet keeps the config in memory
		await scramjet.loadConfig();
		if (scramjet.route(event)) {
			return await scramjet.fetch(event);
		}
		return await fetch(event.request);
	} catch (err) {
		// Never leave the page hanging on a rejected promise
		return new Response(
			"SumenSite proxy error: " +
				(err && err.message ? err.message : err) +
				"\nReload the page to try again.",
			{ status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } }
		);
	}
}

self.addEventListener("fetch", (event) => {
	event.respondWith(handleRequest(event));
});
