// 🖥️ Apresentação — rotas de autenticação.
import type { Usuario } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { config } from '../../core/config.js'
import { db } from '../../core/db.js'
import { ErroHttp } from '../../core/erros.js'
import { autenticarUsuario, dadosDoUsuario, trocarSenha } from './auth.caso-uso.js'
import { SENHA_MAX } from './senha.dominio.js'

const corpoLogin = z.object({
  email: z.string().email().max(254),
  senha: z.string().min(1).max(SENHA_MAX),
})
const corpoTroca = z.object({
  senhaAtual: z.string().min(1).max(SENHA_MAX),
  novaSenha: z.string().min(1).max(SENHA_MAX),
})

export async function authRotas(app: FastifyInstance) {
  // o token leva a versão da sessão (`v`): quando a senha muda, os tokens antigos caem
  const emitirToken = (u: Usuario) =>
    app.jwt.sign({ sub: u.id, tenantId: u.tenantId, papel: u.papel, email: u.email, v: u.tokenVersao }, { expiresIn: config.jwtValidade })

  // Limite próprio do login por IP (além do bloqueio por conta em tentativas.ts): segura quem
  // testa uma lista de e-mails a partir do mesmo lugar. É conferido à mão porque o limite geral
  // da API (app.ts) já rodou nesta requisição e o plugin não aplica dois limites em hook.
  const limiteDoLogin = app.createRateLimit({ max: config.login.maxPorIpMin, timeWindow: '1 minute' })

  // login → devolve o token JWT
  app.post('/auth/login', async (req) => {
    const limite = await limiteDoLogin(req)
    if (!limite.isAllowed && limite.isExceeded) {
      const erro = new ErroHttp(429, `Muitas tentativas de login. Tente de novo em ${limite.ttlInSeconds} s.`, 'muitas_requisicoes')
      erro.esperarSeg = limite.ttlInSeconds
      throw erro
    }
    const { email, senha } = corpoLogin.parse(req.body)
    const u = await autenticarUsuario(email, senha, req.ip)
    return { token: emitirToken(u), usuario: dadosDoUsuario(u) }
  })

  // quem sou eu — do BANCO (não só do token), pra o painel ter o aceite de termos
  // atualizado mesmo em sessão antiga guardada no localStorage antes da feature.
  app.get('/auth/eu', async (req) => {
    const u = await db.usuario.findUnique({ where: { id: req.user.sub } })
    if (!u) throw new ErroHttp(401, 'Sessão expirada. Entre de novo.', 'nao_autenticado')
    return { usuario: dadosDoUsuario(u) }
  })

  // troca de senha (obrigatória no primeiro acesso, ou quando a pessoa quiser).
  // Devolve um token novo: os antigos deixam de valer.
  app.post('/auth/trocar-senha', async (req) => {
    const { senhaAtual, novaSenha } = corpoTroca.parse(req.body)
    const u = await trocarSenha(req.user.sub, senhaAtual, novaSenha)
    return { ok: true, token: emitirToken(u), usuario: dadosDoUsuario(u) }
  })

  // registra o aceite dos termos (LGPD/uso de dados + responsabilidade do número)
  app.post('/auth/aceitar-termos', async (req) => {
    await db.usuario.update({ where: { id: req.user.sub }, data: { aceitouTermosEm: new Date() } })
    return { ok: true, aceitouTermos: true }
  })
}
