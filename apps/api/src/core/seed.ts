// 🌱 Seed inicial — garante o tenant padrão e o super-admin (login do painel).
import { config } from './config.js'
import { db } from './db.js'
import { senha } from './senha.js'
import { garantirTenantPadrao } from './tenant.js'

/** Login de demonstração: senha pública, só existe com SEED_DEMO=1 e nunca em produção. */
export const EMAIL_DEMO = 'demo@zapagente.local'

export async function seedInicial() {
  await garantirTenantPadrao() // tenant padrão "PEDRO" (fallback dos casos-de-uso)

  const email = config.superAdmin.email.toLowerCase()
  const existe = await db.usuario.findUnique({ where: { email } })
  if (!existe) {
    await db.usuario.create({
      data: {
        email,
        senhaHash: await senha.hash(config.superAdmin.senha),
        papel: 'super_admin',
        tenantId: null,
      },
    })
    console.log(`[seed] super-admin criado: ${email}`)
  }

  // Tenant de exemplo (demo/E2E) + admin próprio. A senha dele é PÚBLICA (está no repo), então só
  // nasce quando pedido de forma explícita com SEED_DEMO=1, e nunca em produção. Antes bastava
  // esquecer o NODE_ENV=production no servidor para existir um login válido de senha conhecida.
  if (!config.seedDemo) return
  const demoEmail = EMAIL_DEMO
  const demoExiste = await db.usuario.findUnique({ where: { email: demoEmail } })
  if (!demoExiste) {
    const t = await db.tenant.create({ data: { nome: 'Cliente Demo' } })
    await db.usuario.create({
      data: {
        tenantId: t.id,
        email: demoEmail,
        senhaHash: await senha.hash('demo123'),
        papel: 'admin_tenant',
      },
    })
    console.log(`[seed] tenant "Cliente Demo" criado (login ${demoEmail} / demo123)`)
  }
}
