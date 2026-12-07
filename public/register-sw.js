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
	const registration = await navigator.serviceWorker.register(stockSW, {
		scope: "/",
		type: "classic",
		updateViaCache: "none",
	});
	// Wait until the worker is active so the first proxied request is intercepted
	await navigator.serviceWorker.ready;

	if (registration.active) return registration.active;
	const pending = registration.installing || registration.waiting;
	if (pending && pending.state !== "activated") {
		await new Promise((resolve) => {
			pending.addEventListener("statechange", function onChange() {
				if (pending.state === "activated") {
					pending.removeEventListener("statechange", onChange);
					resolve();
				}
			});
		});
	}
	return registration.active || navigator.serviceWorker.controller;
}
