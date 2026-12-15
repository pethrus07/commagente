// 🔐 Autenticação — payload do JWT + hook global que protege as rotas.
import type { Papel } from '@prisma/client'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { contexto, type CtxRequisicao } from './contexto.js'
import { db } from './db.js'

export interface TokenUsuario {
  sub: string // id do usuário
  tenantId: string | null // null = super-admin (sem tenant)
  papel: Papel
  email: string
  /** versão da sessão: muda quando a senha muda, e o token antigo deixa de valer */
  v?: number
}

// tipa req.user (populado por req.jwtVerify)
declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenUsuario
    user: TokenUsuario
  }
}

// rotas liberadas (sem token). O webhook tem proteção PRÓPRIA (segredo no caminho).
const PUBLICAS = new Set(['/health', '/ready', '/auth/login'])
// o que dá para fazer enquanto a troca de senha é obrigatória: ver quem sou e trocar a senha
const LIVRES_NA_TROCA = new Set(['/auth/eu', '/auth/trocar-senha'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type Recusa = { status: number; erro: string; codigo: string }
const SESSAO_EXPIRADA: Recusa = { status: 401, erro: 'Sessão expirada. Entre de novo.', codigo: 'nao_autenticado' }

// Confere a sessão contra o BANCO (o token sozinho não basta): o usuário ainda existe, a senha
// não mudou depois que o token saiu (tokenVersao) e a troca obrigatória de senha foi feita.
// Papel e tenant também vêm do banco, então uma mudança vale na hora, sem esperar o token vencer.
async function conferirSessao(req: FastifyRequest, rota: string): Promise<Recusa | CtxRequisicao> {
  const u = await db.usuario.findUnique({
    where: { id: req.user.sub },
    select: { tenantId: true, papel: true, tokenVersao: true, precisaTrocarSenha: true },
  })
  if (!u || u.tokenVersao !== (req.user.v ?? 0)) return SESSAO_EXPIRADA
  req.user.papel = u.papel
  req.user.tenantId = u.tenantId
  if (u.precisaTrocarSenha && !LIVRES_NA_TROCA.has(rota)) {
    return { status: 403, erro: 'Crie uma senha nova para continuar.', codigo: 'troca_de_senha_obrigatoria' }
  }
  // super-admin pode "operar como" um tenant via header x-tenant-id (seletor do painel);
  // o valor precisa ser de um tenant que existe (antes, qualquer texto virava tenant da requisição)
  let tenantId = u.tenantId
  if (u.papel === 'super_admin') {
    const sel = req.headers['x-tenant-id']
    if (typeof sel === 'string' && sel) {
      if (!UUID.test(sel)) return { status: 400, erro: 'Cliente selecionado inválido.', codigo: 'tenant_invalido' }
      const existe = await db.tenant.findUnique({ where: { id: sel }, select: { id: true } })
      if (!existe) return { status: 404, erro: 'Cliente selecionado não existe mais.', codigo: 'tenant_nao_encontrado' }
      tenantId = sel
    }
  }
  return { usuarioId: req.user.sub, tenantId, papel: u.papel }
}

// onRequest global (callback-style): valida o JWT e envolve o resto do ciclo da
// requisição no contexto de tenant (als.run(store, done)) — só assim o AsyncLocalStorage
// propaga do hook até o handler. Rotas públicas passam direto.
export function autenticar(
  req: FastifyRequest,
  reply: FastifyReply,
  done: () => void,
) {
  const rota = req.routeOptions?.url ?? req.url.split('?')[0]
  // /webhook e /webhook/:segredo passam sem token (a validação do segredo é na própria rota)
  if (PUBLICAS.has(rota) || rota.startsWith('/webhook')) return done()

  const recusar = (r: Recusa) => reply.code(r.status).send({ ok: false, erro: r.erro, codigo: r.codigo })
  req.jwtVerify().then(
    () =>
      conferirSessao(req, rota).then(
        (r) => ('status' in r ? recusar(r) : contexto.run(r, done)),
        (e) => {
          // banco fora NÃO é sessão expirada: se devolvesse 401, o painel deslogaria todo mundo
          req.log.error({ err: e }, 'falha ao conferir a sessão')
          recusar({ status: 503, erro: 'Serviço indisponível no momento. Tente de novo em instantes.', codigo: 'indisponivel' })
        },
      ),
    () => recusar(SESSAO_EXPIRADA),
  )
}

// exige um papel específico (ex.: super-admin nas rotas /admin)
export function exigirPapel(...papeis: Papel[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!papeis.includes(req.user.papel)) {
      return reply.code(403).send({ ok: false, erro: 'Você não tem permissão para isso.', codigo: 'sem_permissao' })
    }
  }
}
