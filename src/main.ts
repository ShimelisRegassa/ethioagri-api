import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { DbService } from './database/db.service';
import { seedSyntheticData } from './database/seed';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new AllExceptionsFilter());
  app.use(cookieParser());
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  app.enableCors({
    origin: (process.env.CORS_ORIGIN || 'http://localhost:3000').split(','),
    credentials: true,
  });

  // CSRF origin guard for cookie-authenticated mutations when browser Origin header is present
  const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.use((req: { method: string; headers: Record<string, string | undefined>; cookies?: Record<string, string> }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: () => void) => {
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const origin = req.headers.origin;
    const hasCookieAuth = Boolean(req.cookies?.access_token || req.cookies?.refresh_token);
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const isTunnelOrigin =
      process.env.NODE_ENV !== 'production' &&
      Boolean(origin && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin));
    if (isMutation && origin && hasCookieAuth && !hasBearer && !allowedOrigins.includes(origin) && !isTunnelOrigin) {
      return res.status(403).json({
        success: false,
        error: { code: 'CSRF_ORIGIN_FORBIDDEN', message: 'Untrusted request origin' },
      });
    }
    return next();
  });

  app.use(
    '/api/v1/auth',
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  app.use(
    '/api/v1/ai',
    rateLimit({
      windowMs: 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  app.use(
    '/api/v1/support',
    rateLimit({
      windowMs: 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  app.use(
    ['/api/v1/orders', '/api/v1/deliveries', '/api/v1/complaints', '/api/v1/careers'],
    rateLimit({
      windowMs: 60 * 1000,
      max: 90,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  app.use(
    '/api/v1/uploads',
    rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      skip: (req) => req.method === 'GET',
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );

  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Ethiopian Agriculture Management & Farmer Support Platform API')
      .setDescription('REST API v1 specification covering auth, farms, marketplace, offers, orders, market prices, services, and admin governance.')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const doc = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, doc);
  }

  const db = app.get(DbService);
  await db.init();
  if (process.env.NODE_ENV !== 'production' || process.env.SEED_SYNTHETIC_DATA === 'true') {
    await seedSyntheticData(db);
  }

  const port = Number(process.env.PORT || 4000);
  await app.listen(port);
  console.log(`[API] Listening on http://localhost:${port}/api/v1 (Swagger: http://localhost:${port}/api/docs, db=${db.mode})`);
}

bootstrap();
