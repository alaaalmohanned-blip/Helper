import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

let appPromise: ReturnType<typeof createApp> | null = null;

function restoreRewrittenPath(req: IncomingMessage) {
  if (!req.url) return;
  const parsed = new URL(req.url, 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__path');
  if (
    rewrittenPath &&
    (rewrittenPath.startsWith('/api/') ||
      rewrittenPath === '/import' ||
      rewrittenPath.startsWith('/import/'))
  ) {
    parsed.searchParams.delete('__path');
    const qs = parsed.searchParams.toString();
    req.url = qs ? `${rewrittenPath}?${qs}` : rewrittenPath;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  restoreRewrittenPath(req);

  if (!appPromise) {
    appPromise = createApp();
  }

  const app = await appPromise;

  await new Promise<void>((resolve, reject) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    try {
      app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
    } catch (err) {
      reject(err);
    }
  });
}
