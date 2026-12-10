import { app } from './app.js';
import { initDb, pool } from './db.js';

await initDb();
const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => console.log(`Task Nest listening on http://localhost:${port}`));

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
