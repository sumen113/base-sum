import { createServer } from "node:http";
import { fileURLToPath } from "url";
import { hostname } from "node:os";
import dns from "node:dns/promises";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";

import { dirname } from "node:path";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { controllerPath as scramjetControllerPath } from "@mercuryworkshop/scramjet-controller/path";
import { precompress } from "../scripts/precompress.mjs";

const publicPath = fileURLToPath(new URL("../public/", import.meta.url));

// These two packages don't export a path helper, so find the folder their
// browser build lives in (import.meta.resolve doesn't run the package).
const folderOf = (name) => dirname(fileURLToPath(import.meta.resolve(name)));
const utilsPath = folderOf("@mercuryworkshop/scramjet-utils");
const epoxyPath = folderOf("@mercuryworkshop/epoxy-transport");

// ---------------------------------------------------------------------------
// Keep the process alive. A reset socket or a failed lookup deep inside the
// proxy must never take the whole server (and every open game) down.
// ---------------------------------------------------------------------------
process.on("uncaughtException", (err) => {
	console.error("uncaughtException:", err?.message || err);
});
process.on("unhandledRejection", (err) => {
	console.error("unhandledRejection:", err?.message || err);
});

// ---------------------------------------------------------------------------
// Wisp (the websocket the browser tunnels its requests through)
// Refer to the documentation at https://www.npmjs.com/package/@mercuryworkshop/wisp-js
// ---------------------------------------------------------------------------
// Set WISP_LOG to debug, warn or error to see why connections get closed
// (in the Koyeb logs). Quiet by default.
logging.set_level(logging[(process.env.WISP_LOG || "none").toUpperCase()] ?? logging.NONE);

// DNS: ask Cloudflare's plain resolvers (1.1.1.1 / 1.0.0.1) over c-ares.
// Set DNS_SERVERS (comma separated) to use others, e.g. "1.1.1.3,1.0.0.3" for
// Cloudflare's family filter. A filtering resolver blocks some sites (the movie
// players, for one) by answering 0.0.0.0, and those show up as "tls handshake
// eof" errors in the browser, which is why the default is unfiltered.
// - c-ares is asynchronous, so a slow lookup can't use up libuv's 4 worker
//   threads and stall every other connection (what dns.lookup does).
// - IPv4 only: Koyeb has no IPv6 route out, and an AAAA answer means a
//   connection that hangs until it times out.
// - If the resolver fails, fall back to the system resolver (still IPv4) before
//   giving up.
const resolver = new dns.Resolver({ timeout: 2500, tries: 2 });
const dnsServers = (process.env.DNS_SERVERS || "1.1.1.1,1.0.0.1")
	.split(",")
	.map((s) => s.trim())
	.filter(Boolean);
resolver.setServers(dnsServers);

const warnedBlocked = new Set();

async function resolveHost(host) {
	let addresses = [];
	try {
		addresses = await resolver.resolve4(host);
	} catch {
		// fall through to the system resolver
	}
	// 0.0.0.0 is how a filtering resolver says "blocked". Connecting to it
	// would just reach this server itself, and the system resolver must not be
	// used to get around the filter, so stop here.
	if (addresses[0] === "0.0.0.0") {
		if (!warnedBlocked.has(host)) {
			warnedBlocked.add(host);
			console.warn("DNS server " + dnsServers.join(",") + " blocked " + host + " (answered 0.0.0.0). Set DNS_SERVERS=1.1.1.1,1.0.0.1 to allow it.");
		}
		throw new Error("blocked by the DNS filter: " + host);
	}
	if (addresses.length) return addresses[0];
	const { address } = await dns.lookup(host, { family: 4 });
	return address;
}

Object.assign(wisp.options, {
	allow_udp_streams: false,
	dns_method: resolveHost,
	// wisp caches failed lookups for this long too, so keep it short
	dns_ttl: 60,
});

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const fastify = Fastify({
	serverFactory: (handler) => {
		const server = createServer()
			.on("request", (req, res) => {
				// (no COOP/COEP here: with them on, the page can't be embedded
				// in another site, which is how SumenSite uses it)
				handler(req, res);
			})
			.on("upgrade", (req, socket, head) => {
				socket.on("error", () => {});
				socket.setNoDelay(true);
				const path = (req.url || "").split("?")[0];
				if (path.endsWith("/wisp/") || path.endsWith("/wisp")) {
					try {
						wisp.routeRequest(req, socket, head);
					} catch {
						socket.destroy();
					}
				} else socket.end();
			});

		// Koyeb's load balancer keeps idle connections open for about 60 s. Node
		// closes them after 5 s by default, which races with the balancer and shows
		// up as random 502s. Stay open longer than the balancer does.
		server.keepAliveTimeout = 65_000;
		server.headersTimeout = 66_000;
		return server;
	},
});

// Cache rules per file. The shell pages and the service worker are always
// revalidated (so a deploy takes effect at once); the proxy libraries and
// images may be reused for an hour and served stale for a day while they
// refresh in the background.
function setCacheHeaders(res, filePath) {
	const name = filePath.replace(/\.(br|gz)$/, "");
	if (name.endsWith("/sw.js") || name.endsWith(".html")) {
		res.setHeader("Cache-Control", "no-cache");
	} else {
		res.setHeader(
			"Cache-Control",
			"public, max-age=3600, stale-while-revalidate=86400"
		);
	}
}

const staticOptions = {
	preCompressed: true,
	cacheControl: false,
	setHeaders: setCacheHeaders,
};

fastify.register(fastifyStatic, {
	root: publicPath,
	decorateReply: true,
	...staticOptions,
});

fastify.register(fastifyStatic, {
	root: scramjetPath,
	prefix: "/scram/",
	decorateReply: false,
	...staticOptions,
});

fastify.register(fastifyStatic, {
	root: epoxyPath,
	prefix: "/epoxy/",
	decorateReply: false,
	...staticOptions,
});

fastify.register(fastifyStatic, {
	root: scramjetControllerPath,
	prefix: "/controller/",
	decorateReply: false,
	...staticOptions,
});

fastify.register(fastifyStatic, {
	root: utilsPath,
	prefix: "/utils/",
	decorateReply: false,
	...staticOptions,
});

// Used by Koyeb's health check and by SumenSite to wake the instance up.
fastify.get("/healthz", (request, reply) => {
	reply
		.header("Cache-Control", "no-store")
		.header("Access-Control-Allow-Origin", "*")
		.header("Cross-Origin-Resource-Policy", "cross-origin")
		.type("text/plain")
		.send("ok v3");
});

fastify.setNotFoundHandler((res, reply) => {
	return reply
		.code(404)
		.header("Cache-Control", "no-store")
		.type("text/html")
		.sendFile("404.html");
});

fastify.server.on("listening", () => {
	const address = fastify.server.address();

	// by default we are listening on 0.0.0.0 (every interface)
	// we just need to list a few
	console.log("Listening on:");
	console.log(`\thttp://localhost:${address.port}`);
	console.log(`\thttp://${hostname()}:${address.port}`);
	console.log(
		`\thttp://${
			address.family === "IPv6" ? `[${address.address}]` : address.address
		}:${address.port}`
	);

	// Make compressed copies of anything the image build didn't (quality 9 is
	// quick enough to run next to live traffic). Safe to fail.
	precompress([publicPath, scramjetPath, scramjetControllerPath, utilsPath, epoxyPath], {
		quality: 9,
	})
		.then((count) => count && console.log(`precompressed ${count} files`))
		.catch(() => {});
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function shutdown() {
	console.log("SIGTERM signal received: closing HTTP server");
	// Don't wait forever for open websockets
	setTimeout(() => process.exit(0), 3000).unref();
	fastify
		.close()
		.catch(() => {})
		.finally(() => process.exit(0));
}

let port = parseInt(process.env.PORT || "");

if (isNaN(port)) port = 8080;

fastify.listen({
	port: port,
	host: "0.0.0.0",
});
