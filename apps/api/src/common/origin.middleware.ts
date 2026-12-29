import type { NextFunction, Request, Response } from 'express';

/** Refuse les modifications demandées depuis un autre site (protection CSRF). */
export const sameOrigin =
  (allowed: string) => (req: Request, res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.headers.origin === allowed) return next();
    // Notifications des prestataires de paiement : authentifiées par signature.
    if (req.path.startsWith('/api/payments/callback/')) return next();
    res.status(403).json({ statusCode: 403, message: 'Origine refusée.' });
  };
