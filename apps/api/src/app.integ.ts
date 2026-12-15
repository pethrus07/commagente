// O contrato HTTP comum a todas as rotas: saúde, formato de erro, cabeçalhos e autenticação.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { urlSemSegredo } from './app.js'
import { abrirApp, chamar, criarSessao, fecharApp, limparBanco, pular, type Sessao } from './teste/integracao.js'

let app: FastifyInstance
let a: Sessao

before(async () => {
  if (pular) return
  app = await abrirApp()
  await limparBanco()
  a = await criarSessao(app, 'Tenant A')
})
after(async () => {
  if (!pular) await fecharApp(app)
})

test('/health responde sem token e diz a versão; /ready confere o banco', { skip: pular }, async () => {
  const h = await chamar(app, null, 'GET', '/health')
  assert.equal(h.status, 200)
  assert.equal(h.json.ok, true)
  assert.equal(typeof h.json.versao, 'string')
  const r = await chamar(app, null, 'GET', '/ready')
  assert.equal(r.status, 200)
  assert.equal(r.json.db, 'up')
})

test('sem token: 401 no formato comum; rota que não existe: 401 (não revela o mapa)', { skip: pular }, async () => {
  const r = await chamar(app, null, 'GET', '/missoes')
  assert.equal(r.status, 401)
  assert.deepEqual(Object.keys(r.json).sort(), ['codigo', 'erro', 'ok'])
  assert.equal(r.json.ok, false)
  assert.equal((await chamar(app, null, 'GET', '/nao-existe')).status, 401)
})

test('validação devolve 400 com frase legível e código', { skip: pular }, async () => {
  const r = await chamar(app, a.token, 'POST', '/contatos', { telefone: '1' })
  assert.equal(r.status, 400)
  assert.equal(r.json.codigo, 'validacao')
  assert.match(r.json.erro, /telefone/)
  assert.ok(Array.isArray(r.json.detalhes))
})

test('rota inexistente com token: 404 no formato comum', { skip: pular }, async () => {
  const r = await chamar(app, a.token, 'GET', '/nao-existe')
  assert.equal(r.status, 404)
  assert.equal(r.json.ok, false)
})

test('respostas saem com cabeçalhos de segurança e sem cache', { skip: pular }, async () => {
  const r = await chamar(app, a.token, 'GET', '/contatos')
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  assert.ok(r.headers['strict-transport-security'])
  assert.ok(r.headers['x-frame-options'])
})

test('o segredo do webhook não aparece na URL que vai para o log', () => {
  assert.equal(urlSemSegredo('/webhook/um-segredo-bem-grande'), '/webhook/***')
  assert.equal(urlSemSegredo('/webhook/abc?x=1'), '/webhook/***?x=1')
  assert.equal(urlSemSegredo('/webhook'), '/webhook')
  assert.equal(urlSemSegredo('/missoes/123'), '/missoes/123')
})
