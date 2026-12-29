import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { setup } from './setup.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
setup(app);
await app.listen(process.env.PORT ?? 4100, '127.0.0.1');
