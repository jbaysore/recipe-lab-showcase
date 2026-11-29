import 'dotenv/config';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { startDemoRuntime } from './demo.js';
import { reconcileTimers } from './sessions/service.js';

const config = loadConfig();
const database = await openDatabase(config.databasePath);
const app = await createApp({ config, database });
const expired = reconcileTimers(app);
if (expired.length) {
  app.log.info({ timers: expired }, 'Reconciled timers that expired while the server was stopped');
}

if (config.demoMode) {
  startDemoRuntime();
  app.log.info(
    { host: config.host, port: config.port, basePath: config.basePath, dataDirectory: config.dataDirectory },
    'Recipe Lab sandbox demo starting',
  );
}

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}
