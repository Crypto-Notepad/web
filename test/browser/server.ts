import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
export const dist = new URL('../../dist/', import.meta.url);

/** Serves dist from a subfolder, as GitHub Pages does. The changes replace the content of the files */
export async function startServer(changes: Map<string, string> = new Map()) {
    const requests: string[] = [];
    const server = createServer(async (request, response) => {
        const name = new URL(request.url!, 'http://localhost').pathname.replace(/^\/web\//, '') || 'index.html';
        requests.push(name);
        try {
            const content = changes.get(name) ?? await readFile(new URL(name, dist));
            response.writeHead(200, { 'Content-Type': types[extname(name)] ?? 'application/octet-stream' }).end(content);
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { url: `http://localhost:${(server.address() as AddressInfo).port}/web/`, requests, close: () => { server.closeAllConnections(); server.close(); } };
}
