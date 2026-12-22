import { createMenviloServer } from './server-core.js';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const app = createMenviloServer({ env: process.env, serveStaticFiles: true });

const info = await app.listen(port, host);
console.log(`Menvilo server listening on http://${host}:${info.port}`);
console.log(`Database: ${process.env.MENVILO_DB_PATH || 'data/menvilo.sqlite'}`);

function shutdown() {
  app.close().then(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
