import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Versão do app + commit (RENDER_GIT_COMMIT no Render; git local em dev; "desconhecido" sem nenhum dos dois). */
let cached: { app: string; versao: string; commit: string } | null = null;
export function versaoInfo() {
  if (cached) return cached;
  let versao = '2.10.0';
  try { versao = JSON.parse(readFileSync('package.json', 'utf8')).version ?? versao; } catch { /* mantém */ }
  let commit = process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '';
  if (!commit) { try { commit = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { commit = 'desconhecido'; } }
  cached = { app: 'Minha Caixa Kofre', versao, commit: commit.slice(0, 7) };
  return cached;
}
