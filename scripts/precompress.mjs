// Writes .br and .gz copies next to the static files the proxy serves, so
// @fastify/static can send them instead of the raw bytes. The Epoxy transport
// alone is 1.7 MB; compressed it is a few hundred KB.
//
// Run at image build time (see Dockerfile). src/index.js also runs it in the
// background at startup for anything that is still missing.
import { promises as fs } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const COMPRESSIBLE = new Set([
	".js",
	".mjs",
	".cjs",
	".wasm",
	".css",
	".html",
	".json",
	".svg",
	".txt",
	".ico",
]);
const MIN_BYTES = 1024;

async function* walk(dir) {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) yield* walk(full);
		else if (entry.isFile()) yield full;
	}
}

async function isFresh(target, sourceStat) {
	try {
		const stat = await fs.stat(target);
		return stat.mtimeMs >= sourceStat.mtimeMs;
	} catch {
		return false;
	}
}

async function writeIfSmaller(target, data, original) {
	if (data.length >= original) return false;
	await fs.writeFile(target, data);
	return true;
}

export async function precompress(dirs, { quality = 11 } = {}) {
	let written = 0;
	for (const dir of dirs) {
		for await (const file of walk(dir)) {
			if (!COMPRESSIBLE.has(path.extname(file))) continue;
			let stat;
			try {
				stat = await fs.stat(file);
			} catch {
				continue;
			}
			if (stat.size < MIN_BYTES) continue;
			const needBr = !(await isFresh(`${file}.br`, stat));
			const needGz = !(await isFresh(`${file}.gz`, stat));
			if (!needBr && !needGz) continue;
			try {
				const source = await fs.readFile(file);
				if (needBr) {
					const out = await brotli(source, {
						params: {
							[zlib.constants.BROTLI_PARAM_QUALITY]: quality,
							[zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
						},
					});
					if (await writeIfSmaller(`${file}.br`, out, source.length)) written++;
				}
				if (needGz) {
					const out = await gzip(source, { level: 9 });
					if (await writeIfSmaller(`${file}.gz`, out, source.length)) written++;
				}
			} catch {
				// read-only folder or a file that changed under us: serve it raw
			}
		}
	}
	return written;
}

// `node scripts/precompress.mjs` compresses everything the server serves.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { scramjetPath } = await import("@mercuryworkshop/scramjet/path");
	const { controllerPath } = await import(
		"@mercuryworkshop/scramjet-controller/path"
	);
	const folderOf = (name) =>
		path.dirname(fileURLToPath(import.meta.resolve(name)));
	const publicPath = fileURLToPath(new URL("../public/", import.meta.url));
	const started = Date.now();
	const count = await precompress([
		publicPath,
		scramjetPath,
		controllerPath,
		folderOf("@mercuryworkshop/scramjet-utils"),
		folderOf("@mercuryworkshop/epoxy-transport"),
	]);
	console.log(`precompressed ${count} files in ${Date.now() - started} ms`);
}
