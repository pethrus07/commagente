/**
 * 🖥️ A FÁBRICA do app HTTP. Monta o Fastify inteiro (segurança → autenticação → erros →
 * saúde → features) e devolve SEM escutar porta e SEM ligar worker: é isso que deixa os
 * testes de integração chamarem as rotas de verdade com `app.inject()`.
 * Quem escuta a porta, roda o seed e liga os workers é o `server.ts`.
 * A ORDEM importa: helmet/CORS → limite de requisições → autenticação → rotas.
 */
import fastifyCors from '@fastify/cors'
import fastifyHelmet from '@fastify/helmet'
import fastifyJwt from '@fastify/jwt'
import fastifyRateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { ZodError } from 'zod'
import { autenticar } from './core/auth.js'
import { config } from './core/config.js'
import { db } from './core/db.js'
import { ErroHttp } from './core/erros.js'
import { comPrazo, saudeDosWorkers } from './core/saude.js'
import { adminRotas } from './features/admin/admin.rotas.js'
import { agendamentosRotas } from './features/agendamentos/agendamentos.rotas.js'
import { authRotas } from './features/auth/auth.rotas.js'
import { privacidadeRotas } from './features/privacidade/privacidade.rotas.js'
import { campanhasRotas } from './features/campanhas/campanhas.rotas.js'
import { conhecimentoRotas } from './features/conhecimento/conhecimento.rotas.js'
import { contatosRotas } from './features/contatos/contatos.rotas.js'
import { envioRotas } from './features/envio/envio.rotas.js'
import { inteligenciaRotas } from './features/inteligencia/inteligencia.rotas.js'
import { midiaRotas } from './features/midia/midia.rotas.js'
import { missoesRotas } from './features/missoes/missoes.rotas.js'
import { numerosRotas } from './features/numeros/numeros.rotas.js'
import { statsRotas } from './features/stats/stats.rotas.js'
import { tagsRotas } from './features/tags/tags.rotas.js'
import { tenantRotas } from './features/tenant/tenant.rotas.js'
import { webhookRotas } from './features/webhook/webhook.rotas.js'

// O segredo do webhook mora no caminho da URL; sem isto ele iria inteiro para o log de acesso.
export function urlSemSegredo(url: string): string {
  return url.replace(/^(\/webhook\/)[^/?]+/, '$1***')
}

// Mensagem legível para erro de validação (o painel mostra `erro` direto para a pessoa).
function mensagemDeValidacao(err: ZodError): string {
  const i = err.issues[0]
  if (!i) return 'Dados inválidos.'
  const campo = i.path.join('.')
  return campo ? `Dados inválidos no campo "${campo}": ${i.message}` : `Dados inválidos: ${i.message}`
}

export interface OpcoesApp {
  logger?: boolean
  /** chamado a cada rota registrada (o teste de isolamento usa para não esquecer rota nova) */
  aoRota?: (rota: { metodo: string; url: string }) => void
}

export async function criarApp(opcoes: OpcoesApp = {}): Promise<FastifyInstance> {
  // opções tipadas à parte: assim o Fastify escolhe a assinatura de HTTP/1 (a do nosso servidor)
  const opcoesDoFastify: FastifyServerOptions = {
    logger:
      opcoes.logger === false
        ? false
        : {
            level: config.logLevel,
            serializers: {
              req: (req) => ({ method: req.method, url: urlSemSegredo(req.url ?? ''), ip: req.ip }),
            },
          },
    // atrás do Caddy o IP real vem no X-Forwarded-For; só vale se TRUST_PROXY disser em quem confiar
    trustProxy: config.trustProxy,
  }
  const app = Fastify(opcoesDoFastify)

  if (opcoes.aoRota) {
    const avisar = opcoes.aoRota
    app.addHook('onRoute', (r) => {
      for (const metodo of [r.method].flat()) if (metodo !== 'HEAD') avisar({ metodo, url: r.url })
    })
  }

  // segurança HTTP: cabeçalhos seguros (API JSON — sem CSP de página; a CSP do painel é do Caddy).
  await app.register(fastifyHelmet, { contentSecurityPolicy: false })
  // CORS: em prod libera só a(s) origem(ns) do painel (CORS_ORIGIN); vazio = libera geral
  // (dev usa o proxy do Vite, mesma origem, então não precisa).
  await app.register(fastifyCors, {
    origin: config.corsOrigin ? config.corsOrigin.split(',').map((o) => o.trim()) : true,
  })
  // resposta da API nunca vai para cache de navegador/proxy (dados de cliente)
  app.addHook('onSend', async (_req, reply) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
  })

  // Limite de requisições por IP. Registrado como hook ANTES da autenticação de propósito:
  // assim a requisição barrada por falta de token também conta (senão dava para martelar a
  // API sem token à vontade). Rotas de saúde ficam de fora (monitor externo bate direto).
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: (_req, ctx) => {
      const e = new ErroHttp(429, `Muitas requisições. Tente de novo em ${Math.ceil(ctx.ttl / 1000)} s.`, 'muitas_requisicoes')
      return e
    },
  })
  app.addHook(
    'onRequest',
    app.rateLimit({
      max: 300,
      timeWindow: '1 minute',
      allowList: (req) => req.url === '/health' || req.url === '/ready',
    }),
  )

  // autenticação: JWT + hook global que exige token (menos rotas públicas)
  await app.register(fastifyJwt, { secret: config.jwtSecret })
  app.addHook('onRequest', autenticar)

  // Tratamento de erro UNIFORME: toda resposta de erro é { ok:false, erro, codigo?, detalhes? }.
  //  - validação (zod) → 400 com frase legível + detalhes;
  //  - ErroHttp (intencional, inclusive 502 de provedor fora) → a mensagem escrita por nós;
  //  - 4xx do próprio Fastify (corpo grande, JSON inválido…) → frase em português;
  //  - qualquer outra coisa → 500 "erro interno" (Prisma/URL/SQL só no log, nunca na resposta).
  app.setErrorHandler((err: FastifyError | ErroHttp | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ ok: false, erro: mensagemDeValidacao(err), codigo: 'validacao', detalhes: err.issues })
    }
    if (err instanceof ErroHttp) {
      if (err.statusCode >= 500) req.log.error({ err }, 'erro de aplicação')
      if (err.esperarSeg) reply.header('retry-after', String(err.esperarSeg))
      return reply.code(err.statusCode).send({ ok: false, erro: err.message, ...(err.codigo ? { codigo: err.codigo } : {}) })
    }
    const status = (err as FastifyError).statusCode ?? 500
    if (status >= 500) {
      req.log.error({ err }, 'erro não tratado')
      return reply.code(500).send({ ok: false, erro: 'Erro interno. Tente de novo em instantes.', codigo: 'erro_interno' })
    }
    const frases: Record<number, string> = {
      400: 'Requisição inválida.',
      404: 'Não encontrado.',
      413: 'Arquivo ou conteúdo grande demais.',
      415: 'Formato de conteúdo não aceito.',
      429: 'Muitas requisições. Tente de novo em instantes.',
    }
    return reply.code(status).send({ ok: false, erro: frases[status] ?? 'Requisição não aceita.', codigo: (err as FastifyError).code })
  })
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ ok: false, erro: 'Não encontrado.', codigo: 'nao_encontrado' }))

  // liveness — a API está de pé (não depende de nada externo). Diz qual versão está no ar.
  app.get('/health', async () => ({
    ok: true,
    servico: 'commagente-api',
    versao: config.versao,
    ambiente: config.ambiente,
    noArHaSeg: Math.round(process.uptime()),
  }))

  // readiness — banco responde e os workers estão batendo (fila, agendador, vigia de turnos).
  // O banco tem 3 s para responder: banco sumido vira 503 rápido, não uma requisição pendurada.
  app.get('/ready', async (_req, reply) => {
    let banco = false
    try {
      await comPrazo(db.$queryRaw`SELECT 1`, 3000)
      banco = true
    } catch {
      /* banco fora */
    }
    const workers = saudeDosWorkers()
    const ok = banco && workers.ok
    if (!ok) reply.code(503)
    return { ok, db: banco ? 'up' : 'down', workers: workers.detalhe }
  })

  // features
  await app.register(authRotas)
  await app.register(adminRotas)
  await app.register(numerosRotas)
  await app.register(webhookRotas)
  await app.register(envioRotas)
  await app.register(missoesRotas)
  await app.register(statsRotas)
  await app.register(contatosRotas)
  await app.register(conhecimentoRotas)
  await app.register(campanhasRotas)
  await app.register(agendamentosRotas)
  await app.register(tagsRotas)
  await app.register(tenantRotas)
  await app.register(midiaRotas)
  await app.register(inteligenciaRotas)
  await app.register(privacidadeRotas)

  return app
}
