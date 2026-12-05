import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createAdminRouter, isServiceAccountCredentialConfigured } from './adminRoutes.ts';

function isOriginAllowed(origin: string): boolean {
  const configured = String(process.env.CORS_ORIGIN || '').trim();
  if (!configured || configured === '*') {
    return true;
  }
  const allowedList = configured
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  return allowedList.includes(normalizedOrigin);
}

export function createApiApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (origin && isOriginAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Gmail-Access-Token'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const hasBootstrapSecret = String(process.env.SUPER_ADMIN_BOOTSTRAP_SECRET || '').trim().length >= 8;
    res.json({
      ok: true,
      service: 'scrappay-admin-backend',
      bootstrapSecretConfigured: hasBootstrapSecret,
      serviceAccountConfigured: isServiceAccountCredentialConfigured()
    });
  });

  app.use('/api/admin', createAdminRouter());

  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, code: 'API_NOT_FOUND', error: 'API route not found.' });
  });

  return app;
}
