// Cloudflare entry. Static files in public/ are served as Workers assets; /api/* comes here and goes to one
// Durable Object, which runs server.js's Node HTTP server on its built-in SQLite (one instance, like numReplicas: 1).
import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import { useStorage } from './sqlite.js';
import { createApp } from '../server.js';

const PORT = 8080; // in-isolate only; nothing listens on a real port
// One server per isolate. Cloudflare rebuilds an idle Durable Object inside the same isolate, where the
// previous server still holds the port; listening again threw EADDRINUSE and failed every request.
let handler = null;

export class FoundryApp extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    useStorage(ctx.storage); // the server reads storage through the shim, so a rebuilt object re-points it here
    if (!handler) {
      // Environment variables and secrets reach server.js through process.env.
      const { server } = createApp({ seed: env.SEED_DEMO === '1', ipHeader: 'cf-connecting-ip' });
      server.listen(PORT);
      handler = httpServerHandler({ port: PORT });
    }
  }
  fetch(request) { return handler.fetch(request, this.env, this.ctx); }
}

export default {
  fetch(request, env) {
    if (!env.APP_URL?.startsWith('https://') && !new URL(request.url).hostname.match(/^(localhost|127\.0\.0\.1)$/))
      return new Response('Set APP_URL to this site\'s https:// address before using Foundry here.', { status: 503 });
    return env.APP.get(env.APP.idFromName('main')).fetch(request);
  },
};
