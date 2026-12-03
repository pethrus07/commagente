// ⚙️ Aplicação — login, troca de senha e redefinição.
import { randomUUID } from 'node:crypto'
import type { Usuario } from '@prisma/client'
import { config } from '../../core/config.js'
import { db } from '../../core/db.js'
import { ErroHttp } from '../../core/erros.js'
import { EMAIL_DEMO } from '../../core/seed.js'
import { senha } from '../../core/senha.js'
import { gerarSenhaTemporaria, problemaDaSenha } from './senha.dominio.js'
import { conferirBloqueio, registrarErroDeLogin, registrarLoginCerto } from './tentativas.js'

// hash de mentira para gastar o mesmo tempo quando o e-mail não existe (não revela quem tem conta)
let hashDeMentira: Promise<string> | undefined
const hashParaComparar = (real?: string) => real ?? (hashDeMentira ??= senha.hash(randomUUID()))

export function dadosDoUsuario(u: Pick<Usuario, 'id' | 'email' | 'papel' | 'tenantId' | 'aceitouTermosEm' | 'precisaTrocarSenha'>) {
  return {
    id: u.id,
    email: u.email,
    papel: u.papel,
    tenantId: u.tenantId,
    aceitouTermos: !!u.aceitouTermosEm, // pro painel decidir se mostra os termos
    precisaTrocarSenha: u.precisaTrocarSenha, // pro painel abrir a tela "crie sua senha"
  }
}

async function nomeDoTenant(tenantId: string | null): Promise<string | null> {
  if (!tenantId) return null
  return (await db.tenant.findUnique({ where: { id: tenantId }, select: { nome: true } }))?.nome ?? null
}

export async function autenticarUsuario(emailInformado: string, senhaTexto: string, ip: string) {
  const email = emailInformado.toLowerCase()
  conferirBloqueio(email, ip)
  const usuario = await db.usuario.findUnique({ where: { email } })
  const ok = await senha.conferir(senhaTexto, await hashParaComparar(usuario?.senhaHash))
  if (!usuario || !ok) {
    registrarErroDeLogin(email, ip)
    // mensagem genérica (não revela se o e-mail existe)
    throw new ErroHttp(401, 'E-mail ou senha incorretos.', 'credenciais_invalidas')
  }
  registrarLoginCerto(email, ip)

  // Conta antiga com senha fraca ou montada com o nome do negócio (o padrão "<Tenant>@2026"):
  // entra, mas é obrigada a trocar. Só o login de demonstração (SEED_DEMO=1, nunca em produção)
  // fica de fora, porque a senha dele é pública de propósito.
  const demo = config.seedDemo && email === EMAIL_DEMO
  if (!usuario.precisaTrocarSenha && !demo) {
    const fraca = problemaDaSenha(senhaTexto, { email, nomeTenant: await nomeDoTenant(usuario.tenantId) })
    if (fraca) return db.usuario.update({ where: { id: usuario.id }, data: { precisaTrocarSenha: true } })
  }
  return usuario
}

export async function trocarSenha(usuarioId: string, senhaAtual: string, novaSenha: string) {
  const u = await db.usuario.findUnique({ where: { id: usuarioId } })
  if (!u) throw new ErroHttp(401, 'Sessão expirada. Entre de novo.', 'nao_autenticado')
  if (!(await senha.conferir(senhaAtual, u.senhaHash))) throw new ErroHttp(400, 'A senha atual não confere.', 'senha_atual_incorreta')
  if (novaSenha === senhaAtual) throw new ErroHttp(400, 'A senha nova precisa ser diferente da atual.', 'senha_fraca')
  const problema = problemaDaSenha(novaSenha, { email: u.email, nomeTenant: await nomeDoTenant(u.tenantId) })
  if (problema) throw new ErroHttp(400, problema, 'senha_fraca')
  return db.usuario.update({
    where: { id: u.id },
    data: {
      senhaHash: await senha.hash(novaSenha),
      precisaTrocarSenha: false,
      tokenVersao: { increment: 1 }, // derruba as outras sessões abertas com a senha antiga
      senhaTrocadaEm: new Date(),
    },
  })
}

// Senha temporária aleatória + troca obrigatória + sessões antigas derrubadas.
// Devolve a senha em texto UMA vez, para quem pediu repassar ao usuário.
export async function redefinirSenha(usuarioId: string) {
  const senhaTemporaria = gerarSenhaTemporaria()
  const u = await db.usuario.update({
    where: { id: usuarioId },
    data: { senhaHash: await senha.hash(senhaTemporaria), precisaTrocarSenha: true, tokenVersao: { increment: 1 } },
  })
  return { email: u.email, senhaTemporaria }
}
