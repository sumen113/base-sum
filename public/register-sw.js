"use strict";
const stockSW = "/sw.js";

/**
 * List of hostnames that are allowed to run serviceworkers on http://
 */
const swAllowedHostnames = ["localhost", "127.0.0.1"];

/**
 * Global util
 * Used in 404.html and index.html
 */
async function registerSW() {
	if (!navigator.serviceWorker) {
		if (
			location.protocol !== "https:" &&
			!swAllowedHostnames.includes(location.hostname)
		)
			throw new Error("Service workers cannot be registered without https.");

		throw new Error("Your browser doesn't support service workers.");
	}

	// updateViaCache "none": always check the network for sw.js and the scripts
	// it imports, so a new deploy is picked up on the next visit.
	await navigator.serviceWorker.register(stockSW, {
		scope: "/",
		updateViaCache: "none",
	});
	// Wait until the worker is active so the first /scramjet/ request is intercepted
	await navigator.serviceWorker.ready;
}
