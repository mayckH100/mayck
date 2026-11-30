// Inicia em produção: aplica DATABASE_SCHEMA (schema separado no Postgres) à DATABASE_URL,
// roda as migrações e sobe o servidor.
import { spawnSync, spawn } from 'node:child_process';
const env = { ...process.env };
const schema = env.DATABASE_SCHEMA;
if (schema && env.DATABASE_URL) {
  const u = new URL(env.DATABASE_URL);
  u.searchParams.set('schema', schema);
  env.DATABASE_URL = u.toString();
}
const mig = spawnSync('npx', ['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], { stdio: 'inherit', env });
if (mig.status !== 0) process.exit(mig.status ?? 1);
const srv = spawn('node', ['build/server/index.js'], { stdio: 'inherit', env });
srv.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => srv.kill(s));
