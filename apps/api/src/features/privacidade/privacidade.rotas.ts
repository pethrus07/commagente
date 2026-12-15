// 🖥️ Apresentação — privacidade (LGPD): cópia e apagamento dos dados de um contato + aviso.
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { exigirPapel } from '../../core/auth.js'
import { apagarContato, exportarDadosDoContato, politicaDePrivacidade } from './privacidade.caso-uso.js'

const paramsId = z.object({ id: z.string().uuid() })

export async function privacidadeRotas(app: FastifyInstance) {
  // por quanto tempo as mensagens ficam guardadas (o painel mostra no aviso)
  app.get('/privacidade', async () => politicaDePrivacidade())

  // cópia de tudo o que há sobre o contato (pedido de acesso do titular), em um arquivo JSON
  app.get('/contatos/:id/dados', async (req, reply) => {
    const { id } = paramsId.parse(req.params)
    const dados = await exportarDadosDoContato(id)
    reply.header('content-disposition', `attachment; filename="contato-${id}.json"`)
    return dados
  })

  // apaga o contato e as conversas dele (pedido de eliminação). Só o administrador.
  app.delete('/contatos/:id', { preHandler: exigirPapel('admin_tenant', 'super_admin') }, async (req) => {
    const { id } = paramsId.parse(req.params)
    return apagarContato(id)
  })
}
