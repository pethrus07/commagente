// Apoio dos testes de INTEGRAÇÃO (*.integ.ts): app de verdade via `inject`, banco de teste,
// IA e WhatsApp no dublê. Rodam em série (um banco só) com `npm run test:integ`.
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { criarApp, type OpcoesApp } from '../app.js'
import { db } from '../core/db.js'
import { ritmo } from '../core/espera.js'
import { controleDuble } from '../core/evolution/provedor-duble.js'
import { senha } from '../core/senha.js'

export const temBanco = Boolean(process.env.DATABASE_URL_TESTE)
export const pular = temBanco ? false : 'sem DATABASE_URL_TESTE (banco de teste) — integração pulada'

// Trava: estes testes APAGAM tabelas. Só rodam em banco cujo nome diga que é de teste.
function conferirBancoDeTeste() {
  const nome = new URL(process.env.DATABASE_URL ?? '').pathname.replace('/', '')
  if (!/test/i.test(nome)) throw new Error(`Recusei rodar: o banco "${nome}" não parece de teste (o nome precisa conter "test").`)
}

export async function abrirApp(opcoes: OpcoesApp = {}): Promise<FastifyInstance> {
  conferirBancoDeTeste()
  ritmo.fator = 0 // sem "digitando…" nos testes
  controleDuble.limpar()
  const app = await criarApp({ logger: false, ...opcoes })
  await app.ready()
  return app
}

export async function fecharApp(app: FastifyInstance) {
  await app.close()
  await db.$disconnect()
}

export async function limparBanco() {
  conferirBancoDeTeste()
  const tabelas = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  if (tabelas.length === 0) throw new Error('Banco de teste sem tabelas. Rode: npm run test:preparar')
  const lista = tabelas.map((t) => `"public"."${t.tablename}"`).join(', ')
  await db.$executeRawUnsafe(`TRUNCATE TABLE ${lista} RESTART IDENTITY CASCADE`)
}

export interface Sessao {
  tenantId: string
  usuarioId: string
  email: string
  senha: string
  token: string
}

// Cria um tenant com um admin e devolve o token já assinado (sem passar pelo /auth/login).
export async function criarSessao(app: FastifyInstance, nome: string, papel: 'admin_tenant' | 'operador' = 'admin_tenant'): Promise<Sessao> {
  const tenant = await db.tenant.create({ data: { nome } })
  const email = `${nome.toLowerCase().replace(/[^a-z0-9]/g, '')}-${randomUUID().slice(0, 8)}@teste.local`
  const senhaTexto = `Senha-${randomUUID()}`
  const u = await db.usuario.create({
    data: { tenantId: tenant.id, email, senhaHash: await senha.hash(senhaTexto), papel, aceitouTermosEm: new Date() },
  })
  const token = app.jwt.sign({ sub: u.id, tenantId: tenant.id, papel, email, v: 0 })
  return { tenantId: tenant.id, usuarioId: u.id, email, senha: senhaTexto, token }
}

export async function criarSuperAdmin(app: FastifyInstance) {
  const email = `super-${randomUUID().slice(0, 8)}@teste.local`
  const senhaTexto = `Senha-${randomUUID()}`
  const u = await db.usuario.create({ data: { email, senhaHash: await senha.hash(senhaTexto), papel: 'super_admin', tenantId: null } })
  const token = app.jwt.sign({ sub: u.id, tenantId: null, papel: 'super_admin', email, v: 0 })
  return { usuarioId: u.id, email, senha: senhaTexto, token }
}

type Metodo = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export async function chamar(
  app: FastifyInstance,
  token: string | null,
  metodo: Metodo,
  url: string,
  corpo?: unknown,
  cabecalhos: Record<string, string> = {},
) {
  const r = await app.inject({
    method: metodo,
    url,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabecalhos },
    ...(corpo !== undefined ? { payload: corpo as object } : {}),
  })
  let json: unknown = null
  try {
    json = r.body ? JSON.parse(r.body) : null
  } catch {
    json = r.body
  }
  return { status: r.statusCode, json: json as any, texto: r.body, headers: r.headers }
}

// Um número de WhatsApp já "conectado" para o tenant (direto no banco, sem ponte).
export async function criarNumero(tenantId: string, extra: Record<string, unknown> = {}) {
  const telefone = `55839${Math.floor(10000000 + Math.random() * 89999999)}`
  return db.numeroWhatsapp.create({
    data: { tenantId, telefone, instanciaEvolution: `teste-${randomUUID().slice(0, 12)}`, statusConexao: 'conectado', semLimite: true, ...extra },
  })
}

export async function criarContato(tenantId: string, extra: Record<string, unknown> = {}) {
  const telefone = `55839${Math.floor(10000000 + Math.random() * 89999999)}`
  return db.contato.create({ data: { tenantId, telefone, nome: 'Contato de Teste', ...extra } })
}

export async function criarMissao(tenantId: string, numeroId: string, contatoId: string, extra: Record<string, unknown> = {}) {
  return db.missao.create({
    data: { tenantId, numeroId, contatoId, objetivo: 'Objetivo de teste', estado: 'em_conversa', ...extra },
  })
}

// Evento de mensagem recebida no formato da Evolution (para POST /webhook).
export function eventoMensagem(instancia: string, telefone: string, texto: string, id = `IN-${randomUUID()}`) {
  return {
    event: 'messages.upsert',
    instance: instancia,
    data: { key: { remoteJid: `${telefone}@s.whatsapp.net`, fromMe: false, id }, pushName: 'Cliente Teste', message: { conversation: texto } },
  }
}
