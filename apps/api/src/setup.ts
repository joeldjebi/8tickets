import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { sameOrigin } from './common/origin.middleware.js';

/** Réglages partagés par le serveur et les tests. */
export function setup(app: NestExpressApplication) {
  const config = app.get(ConfigService);
  app.setGlobalPrefix('api');
  // Seul le site, sur la même machine, transmet l'adresse IP du visiteur.
  app.set('trust proxy', 'loopback');
  app.use(helmet(), cookieParser());
  app.use(sameOrigin(config.getOrThrow<string>('WEB_ORIGIN')));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();
}
