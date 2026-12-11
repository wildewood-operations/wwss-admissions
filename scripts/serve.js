#!/usr/bin/env node
// Tiny static dev server for the web app (no build step, no native binaries).
// Serves web/ at http://localhost:5173 and maps /js/shared/* to functions/shared/*
// so the browser and Cloud Functions use the exact same business logic.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const HERE = resolve(import.meta.dirname, '..');
const ROOT = resolve(HERE, 'web');
const SHARED = resolve(HERE, 'functions/shared');
const PORT = Number(process.env.PORT || 5173);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json',
};

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const [base, rel] = path.startsWith('/js/shared/') ? [SHARED, path.slice('/js/shared/'.length)] : [ROOT, path];
    const file = normalize(join(base, rel));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    await stat(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Staff tracker:  http://localhost:${PORT}/`);
  console.log(`Family portal:  http://localhost:${PORT}/portal.html`);
});
