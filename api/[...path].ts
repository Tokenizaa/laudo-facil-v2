import type { Request, Response } from 'express';

let appPromise: Promise<import('express').Express> | undefined;

/** One Express application handles all /api/* requests on Vercel. */
export default async function handler(req: Request, res: Response): Promise<void> {
  try {
    appPromise ??= import('../server.ts').then(({ createApp }) => createApp());
    const app = await appPromise;
    app(req, res);
  } catch (error) {
    console.error('Vercel Express application bootstrap failed:', error);
    if (!res.headersSent) {
      res.status(500).json({
        error: 'Falha ao inicializar o serviço da API.',
        diagnostic: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
