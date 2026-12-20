import type { Request, Response } from 'express';
import { createApp } from '../server.ts';

let appPromise: ReturnType<typeof createApp> | undefined;

/** One Express application handles all /api/* routes on Vercel. */
export default async function handler(req: Request, res: Response): Promise<void> {
  appPromise ??= createApp();
  const app = await appPromise;
  app(req, res);
}
