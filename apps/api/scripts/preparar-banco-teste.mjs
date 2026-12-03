// Aplica as migrações no banco de TESTE (DATABASE_URL_TESTE). Nunca toca o banco do .env.
// uso: DATABASE_URL_TESTE=postgresql://.../commagente_test npm run test:preparar
import { spawnSync } from 'node:child_process'

const url = process.env.DATABASE_URL_TESTE
if (!url) {
  console.error('Defina DATABASE_URL_TESTE (um banco cujo nome contenha "test").')
  process.exit(1)
}
const nome = new URL(url).pathname.replace('/', '')
if (!/test/i.test(nome)) {
  console.error(`Recusei: o banco "${nome}" não parece de teste (o nome precisa conter "test").`)
  process.exit(1)
}
const r = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, DATABASE_URL: url },
})
process.exit(r.status ?? 1)
