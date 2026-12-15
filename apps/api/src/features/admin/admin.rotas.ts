// 🖥️ Apresentação — rotas de administração da plataforma (super-admin).
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { exigirPapel } from '../../core/auth.js'
import { criarTenant, listarTenants, listarUsuariosDoTenant, redefinirSenhaDoTenant } from './admin.caso-uso.js'

const corpoTenant = z.object({
  nome: z.string().min(1),
  adminEmail: z.string().email(),
})
const paramsTenant = z.object({ id: z.string().uuid() })
const corpoRedefinir = z.object({ email: z.string().email().optional() }).default({})

export async function adminRotas(app: FastifyInstance) {
  // trava toda a área /admin para super-admin
  const soSuperAdmin = { preHandler: exigirPapel('super_admin') }

  app.get('/admin/tenants', soSuperAdmin, async () => listarTenants())

  app.post('/admin/tenants', soSuperAdmin, async (req, reply) => {
    const dados = corpoTenant.parse(req.body)
    const t = await criarTenant(dados)
    reply.code(201)
    return t
  })

  app.get('/admin/tenants/:id/usuarios', soSuperAdmin, async (req) => {
    const { id } = paramsTenant.parse(req.params)
    return listarUsuariosDoTenant(id)
  })

  // senha esquecida: gera uma temporária (mostrada uma vez) e obriga a troca no próximo acesso
  app.post('/admin/tenants/:id/redefinir-senha', soSuperAdmin, async (req) => {
    const { id } = paramsTenant.parse(req.params)
    const { email } = corpoRedefinir.parse(req.body ?? {})
    return redefinirSenhaDoTenant(id, email)
  })
}
