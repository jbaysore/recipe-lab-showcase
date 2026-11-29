/**
 * Demo-mode helpers. Active only when RECIPE_LAB_DEMO=1 (set by the demo
 * launcher). Production never sets that flag, so every branch here is inert
 * outside the sandbox process.
 *
 * Keep ports / path / frame-ancestors aligned with demo/config.mjs.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function isDemoMode(environment: NodeJS.ProcessEnv = process.env): boolean {
  return environment.RECIPE_LAB_DEMO === '1';
}

export const DEMO_PATH_PREFIX = process.env.DEMO_PATH_PREFIX?.trim() || '/recipe-demo';

const FUNNEL_HOST =
  process.env.DEMO_FUNNEL_HOST?.trim() || 'demo.example';

/** Origins allowed to iframe the demo (CSP frame-ancestors). */
export function demoFrameAncestors(): string[] {
  return [
    "'self'",
    `https://${FUNNEL_HOST}`,
    'http://127.0.0.1:3850',
    'http://localhost:3850',
  ];
}

export function demoCspFrameAncestorsHeader(): string {
  return `frame-ancestors ${demoFrameAncestors().join(' ')}`;
}

/** Paths the demo must never open. A match aborts startup. */
export function forbiddenDemoDataPaths(projectRoot = PROJECT_ROOT): string[] {
  return [
    path.resolve(projectRoot, 'data'),
    path.resolve(projectRoot, 'data', 'recipe-lab.sqlite'),
  ];
}

export const FORBIDDEN_DEMO_PORTS = [3100, 3101, 3110, 3850];

export function assertDemoIsolation(options: {
  dataDirectory: string;
  databasePath: string;
  host: string;
  port: number;
  projectRoot?: string;
}) {
  const root = options.projectRoot ?? PROJECT_ROOT;
  const dataDirectory = path.resolve(options.dataDirectory);
  const databasePath = path.resolve(options.databasePath);
  const forbidden = forbiddenDemoDataPaths(root);

  for (const candidate of forbidden) {
    if (dataDirectory === candidate || databasePath === candidate) {
      throw new Error(
        `[demo] REFUSING — RECIPE_LAB_DATA_DIR / database resolves to production path (${candidate}).`,
      );
    }
  }

  if (FORBIDDEN_DEMO_PORTS.includes(options.port)) {
    throw new Error(
      `[demo] REFUSING — port ${options.port} belongs to another service. Use 3111 for the Recipe Lab demo.`,
    );
  }

  if (options.host !== '127.0.0.1' && options.host !== 'localhost') {
    throw new Error(
      `[demo] REFUSING — demo must bind 127.0.0.1 (got ${options.host}). Do not expose on 0.0.0.0.`,
    );
  }
}

const RESET_AFTER_HOURS = parseFloat(process.env.DEMO_RESET_HOURS || '6');
const RESET_IDLE_SECONDS = parseInt(process.env.DEMO_RESET_IDLE_SECONDS || '90', 10);
export const RESET_EXIT_CODE = 42;

const startedAt = Date.now();
let lastRequestAt = Date.now();

export function noteDemoRequest() {
  lastRequestAt = Date.now();
}

export function demoRuntimeSnapshot() {
  return {
    startedAt: new Date(startedAt).toISOString(),
    lastRequestAt: new Date(lastRequestAt).toISOString(),
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    idleSeconds: Math.floor((Date.now() - lastRequestAt) / 1000),
    resetAfterHours: RESET_AFTER_HOURS,
    resetIdleSeconds: RESET_IDLE_SECONDS,
  };
}

export function startDemoRuntime() {
  if (!(RESET_AFTER_HOURS > 0)) {
    console.log('[demo] periodic reset disabled (DEMO_RESET_HOURS=0)');
    return;
  }

  console.log(
    `[demo] periodic reset armed: after ${RESET_AFTER_HOURS}h uptime once idle ≥${RESET_IDLE_SECONDS}s`,
  );

  const timer = setInterval(() => {
    const uptimeHours = (Date.now() - startedAt) / 3_600_000;
    const idleSeconds = (Date.now() - lastRequestAt) / 1000;
    if (uptimeHours >= RESET_AFTER_HOURS && idleSeconds >= RESET_IDLE_SECONDS) {
      console.log(
        `[demo] scheduled reset after ${uptimeHours.toFixed(1)}h uptime — exiting ${RESET_EXIT_CODE} for a clean reseed`,
      );
      process.exit(RESET_EXIT_CODE);
    }
  }, 60_000);
  timer.unref();
}
