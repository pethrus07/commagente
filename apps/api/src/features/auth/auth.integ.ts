// Login e senha: limite de tentativas, senha temporária aleatória com troca obrigatória,
// fim da senha derivada do nome do tenant e sessão que cai quando a senha muda.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { config } from '../../core/config.js'
import { db } from '../../core/db.js'
import { senha } from '../../core/senha.js'
import { abrirApp, chamar, criarSessao, criarSuperAdmin, fecharApp, limparBanco, pular } from '../../teste/integracao.js'
import { limparTentativasDeLogin } from './tentativas.js'

let app: FastifyInstance

before(async () => {
  if (pular) return
  app = await abrirApp()
  await limparBanco()
})
// cada teste "entra" de um IP diferente, para o limite por IP de um não pesar no outro
let teste = 0
let ipDoTeste = ''
beforeEach(() => {
  limparTentativasDeLogin()
  ipDoTeste = `203.0.113.${++teste}`
})
after(async () => {
  if (!pular) await fecharApp(app)
})

const entrar = (email: string, senhaTexto: string, ip = ipDoTeste) =>
  app
    .inject({ method: 'POST', url: '/auth/login', payload: { email, senha: senhaTexto }, remoteAddress: ip })
    .then((r) => ({ status: r.statusCode, json: JSON.parse(r.body), headers: r.headers }))

test('depois de senhas erradas seguidas o login fica bloqueado, mesmo com a senha certa', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Bloqueio')
  for (let i = 0; i < config.login.maxTentativas; i++) {
    const r = await entrar(s.email, 'senha-errada-000')
    assert.equal(r.status, 401, `tentativa ${i + 1}`)
  }
  const bloqueado = await entrar(s.email, s.senha)
  assert.equal(bloqueado.status, 429)
  assert.equal(bloqueado.json.codigo, 'login_bloqueado')
  assert.ok(Number(bloqueado.headers['retry-after']) > 0, 'diz em quanto tempo pode tentar de novo')

  // outro computador (outro IP) com a senha certa continua entrando: quem erra não tranca o dono
  const deOutroLugar = await entrar(s.email, s.senha, '203.0.113.199')
  assert.equal(deOutroLugar.status, 200)
})

test('muita senha errada vinda de vários lugares também tranca a conta por um tempo', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Distribuido')
  const total = config.login.maxTentativas * 4
  for (let i = 0; i < total; i++) await entrar(s.email, 'senha-errada-000', `198.51.100.${i + 1}`)
  const r = await entrar(s.email, s.senha, '198.51.100.250')
  assert.equal(r.status, 429)
})

test('login certo zera a contagem de erros', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Zera')
  for (let i = 0; i < config.login.maxTentativas - 1; i++) await entrar(s.email, 'senha-errada-000')
  assert.equal((await entrar(s.email, s.senha)).status, 200)
  for (let i = 0; i < config.login.maxTentativas - 1; i++) await entrar(s.email, 'senha-errada-000')
  assert.equal((await entrar(s.email, s.senha)).status, 200)
})

test('lista de e-mails testada do mesmo lugar esbarra no limite por IP', { skip: pular }, async () => {
  let barrado = 0
  for (let i = 0; i < config.login.maxPorIpMin + 3; i++) {
    const r = await entrar(`alvo${i}@teste.local`, 'senha-errada-000', '192.0.2.77')
    if (r.status === 429) barrado++
  }
  assert.equal(barrado, 3)
})

test('e-mail que não existe responde igual a senha errada (não revela quem tem conta)', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Igual')
  const a = await entrar(s.email, 'senha-errada-000')
  const b = await entrar('ninguem@teste.local', 'senha-errada-000')
  assert.equal(a.status, 401)
  assert.equal(b.status, 401)
  assert.deepEqual(a.json, b.json)
})

test('tenant novo nasce com senha temporária aleatória e troca obrigatória no primeiro acesso', { skip: pular }, async () => {
  const sa = await criarSuperAdmin(app)
  const criado = await chamar(app, sa.token, 'POST', '/admin/tenants', { nome: 'Padaria Aurora', adminEmail: 'dona@aurora.teste' })
  assert.equal(criado.status, 201)
  const temporaria: string = criado.json.senhaTemporaria
  assert.ok(temporaria && temporaria.length >= 14, 'a senha temporária vem na resposta, uma vez')
  assert.doesNotMatch(temporaria.toLowerCase(), /padaria|aurora|2026/)
  const outro = await chamar(app, sa.token, 'POST', '/admin/tenants', { nome: 'Padaria Aurora 2', adminEmail: 'dona2@aurora.teste' })
  assert.notEqual(outro.json.senhaTemporaria, temporaria, 'cada tenant recebe uma senha diferente')

  const login = await entrar('dona@aurora.teste', temporaria)
  assert.equal(login.status, 200)
  assert.equal(login.json.usuario.precisaTrocarSenha, true)
  const token: string = login.json.token

  // enquanto não troca, só consegue trocar a senha (e ver quem é)
  const bloqueada = await chamar(app, token, 'GET', '/missoes')
  assert.equal(bloqueada.status, 403)
  assert.equal(bloqueada.json.codigo, 'troca_de_senha_obrigatoria')
  assert.equal((await chamar(app, token, 'GET', '/auth/eu')).status, 200)

  // senha derivada do nome do negócio, do e-mail, curta ou igual à atual: recusada
  for (const fraca of ['Aurora@2026', 'padariaaurora1', 'dona@aurora', 'curta1', temporaria]) {
    const r = await chamar(app, token, 'POST', '/auth/trocar-senha', { senhaAtual: temporaria, novaSenha: fraca })
    assert.equal(r.status, 400, `"${fraca}" deveria ser recusada`)
  }
  // senha atual errada: recusada
  const errada = await chamar(app, token, 'POST', '/auth/trocar-senha', { senhaAtual: 'nao-e-essa-00', novaSenha: 'girassol-verde-71' })
  assert.equal(errada.status, 400)

  const troca = await chamar(app, token, 'POST', '/auth/trocar-senha', { senhaAtual: temporaria, novaSenha: 'girassol-verde-71' })
  assert.equal(troca.status, 200)
  assert.equal(troca.json.usuario.precisaTrocarSenha, false)

  // a sessão antiga cai; a nova funciona
  assert.equal((await chamar(app, token, 'GET', '/missoes')).status, 401)
  assert.equal((await chamar(app, troca.json.token, 'GET', '/missoes')).status, 200)
  assert.equal((await entrar('dona@aurora.teste', temporaria)).status, 401)
  assert.equal((await entrar('dona@aurora.teste', 'girassol-verde-71')).status, 200)
})

test('conta antiga com senha derivada do nome do tenant é obrigada a trocar ao entrar', { skip: pular }, async () => {
  const tenant = await db.tenant.create({ data: { nome: 'Oficina Central' } })
  await db.usuario.create({
    data: { tenantId: tenant.id, email: 'chefe@oficina.teste', senhaHash: await senha.hash('Oficina@2026'), papel: 'admin_tenant' },
  })
  const login = await entrar('chefe@oficina.teste', 'Oficina@2026')
  assert.equal(login.status, 200)
  assert.equal(login.json.usuario.precisaTrocarSenha, true)
  assert.equal((await chamar(app, login.json.token, 'GET', '/contatos')).status, 403)
})

test('super-admin redefine a senha de um usuário: sessão antiga cai e nasce senha temporária', { skip: pular }, async () => {
  const sa = await criarSuperAdmin(app)
  const s = await criarSessao(app, 'Redefinir')
  assert.equal((await chamar(app, s.token, 'GET', '/missoes')).status, 200)

  const r = await chamar(app, sa.token, 'POST', `/admin/tenants/${s.tenantId}/redefinir-senha`, { email: s.email })
  assert.equal(r.status, 200)
  assert.ok(r.json.senhaTemporaria.length >= 14)

  assert.equal((await chamar(app, s.token, 'GET', '/missoes')).status, 401, 'a sessão antiga não vale mais')
  assert.equal((await entrar(s.email, s.senha)).status, 401, 'a senha antiga não vale mais')
  const login = await entrar(s.email, r.json.senhaTemporaria)
  assert.equal(login.json.usuario.precisaTrocarSenha, true)

  // admin de tenant não redefine senha de ninguém por essa rota
  const outro = await criarSessao(app, 'Curioso')
  assert.equal((await chamar(app, outro.token, 'POST', `/admin/tenants/${s.tenantId}/redefinir-senha`, { email: s.email })).status, 403)
})

test('token de usuário apagado deixa de valer', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Apagado')
  await db.usuario.delete({ where: { id: s.usuarioId } })
  assert.equal((await chamar(app, s.token, 'GET', '/missoes')).status, 401)
})

test('x-tenant-id do super-admin precisa ser um tenant que existe', { skip: pular }, async () => {
  const sa = await criarSuperAdmin(app)
  const s = await criarSessao(app, 'Alvo')
  assert.equal((await chamar(app, sa.token, 'GET', '/missoes', undefined, { 'x-tenant-id': s.tenantId })).status, 200)
  assert.equal((await chamar(app, sa.token, 'GET', '/missoes', undefined, { 'x-tenant-id': 'qualquer-coisa' })).status, 400)
  assert.equal((await chamar(app, sa.token, 'GET', '/missoes', undefined, { 'x-tenant-id': '00000000-0000-4000-8000-000000000000' })).status, 404)
})

test('o token expira no prazo configurado', { skip: pular }, async () => {
  const s = await criarSessao(app, 'Prazo')
  const login = await entrar(s.email, s.senha)
  const corpo = JSON.parse(Buffer.from(login.json.token.split('.')[1], 'base64url').toString())
  assert.ok(corpo.exp > corpo.iat, 'tem validade')
  assert.ok(corpo.exp - corpo.iat <= 7 * 24 * 3600, 'no máximo 7 dias por padrão')
})
