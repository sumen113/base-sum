importScripts("/controller/controller.sw.js");

// controller.sw.js already takes over on install/activate, so a new deploy
// replaces an old worker right away.
self.addEventListener("fetch", (event) => {
	// Only the proxy's own requests go through the controller, everything else
	// goes straight to the network.
	if ($scramjetController.shouldRoute(event)) {
		event.respondWith($scramjetController.route(event));
	}
});
