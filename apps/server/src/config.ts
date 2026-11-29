import path from 'node:path';
import { z } from 'zod';
import { normalizeBasePath } from '@recipe-lab/shared';
import { assertDemoIsolation, isDemoMode } from './demo.js';

const environmentSchema = z.object({
  RECIPE_LAB_DEMO: z.enum(['0', '1']).optional(),
  RECIPE_LAB_DATA_DIR: z.string().default('./data'),
  RECIPE_LAB_HOST: z.string().default('127.0.0.1'),
  RECIPE_LAB_PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  RECIPE_LAB_PUBLIC_URL: z.string().url().default('http://localhost:3101'),
  RECIPE_LAB_BASE_PATH: z.string().default(''),
  RECIPE_LAB_COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  RECIPE_LAB_TRUST_PROXY: z.enum(['true', 'false']).default('false'),
  RECIPE_LAB_SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  RECIPE_LAB_MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(100).default(25),
  RECIPE_LAB_THUMBNAIL_SIZE: z.coerce.number().int().min(160).max(1600).default(600),
  RECIPE_LAB_USDA_API_KEY: z.string().trim().optional(),
  RECIPE_LAB_PROVIDER_USER_AGENT: z
    .string()
    .trim()
    .min(5)
    .max(240)
    .default('RecipeLab/0.2 (self-hosted)'),
  RECIPE_LAB_VAPID_PUBLIC_KEY: z.string().trim().optional(),
  RECIPE_LAB_VAPID_PRIVATE_KEY: z.string().trim().optional(),
  RECIPE_LAB_VAPID_SUBJECT: z.string().trim().default('mailto:owner@localhost'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = environmentSchema.parse(environment);
  const demoMode = isDemoMode(environment) || parsed.RECIPE_LAB_DEMO === '1';
  const dataDirectory = path.resolve(parsed.RECIPE_LAB_DATA_DIR);
  const basePath = normalizeBasePath(parsed.RECIPE_LAB_BASE_PATH);
  const databasePath = path.join(dataDirectory, 'recipe-lab.sqlite');

  const config = {
    demoMode,
    dataDirectory,
    databasePath,
    mediaDirectory: path.join(dataDirectory, 'media'),
    host: parsed.RECIPE_LAB_HOST,
    port: parsed.RECIPE_LAB_PORT,
    publicUrl: parsed.RECIPE_LAB_PUBLIC_URL,
    basePath,
    cookiePath: basePath || '/',
    secureCookie: parsed.RECIPE_LAB_COOKIE_SECURE === 'true',
    trustProxy: parsed.RECIPE_LAB_TRUST_PROXY === 'true',
    sessionDays: parsed.RECIPE_LAB_SESSION_DAYS,
    maxUploadBytes: parsed.RECIPE_LAB_MAX_UPLOAD_MB * 1_048_576,
    thumbnailSize: parsed.RECIPE_LAB_THUMBNAIL_SIZE,
    // Demo never uses a live USDA key — even if production .env leaked in.
    usdaApiKey: demoMode ? null : parsed.RECIPE_LAB_USDA_API_KEY || null,
    providerUserAgent: parsed.RECIPE_LAB_PROVIDER_USER_AGENT,
    vapidPublicKey: demoMode ? null : parsed.RECIPE_LAB_VAPID_PUBLIC_KEY || null,
    vapidPrivateKey: demoMode ? null : parsed.RECIPE_LAB_VAPID_PRIVATE_KEY || null,
    vapidSubject: parsed.RECIPE_LAB_VAPID_SUBJECT,
    production: parsed.NODE_ENV === 'production',
  };

  if (config.demoMode) {
    assertDemoIsolation({
      dataDirectory: config.dataDirectory,
      databasePath: config.databasePath,
      host: config.host,
      port: config.port,
    });
  }

  return config;
}
