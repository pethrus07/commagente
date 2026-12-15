// Isolamento e opt-out no envio manual (POST /envio).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { db } from '../../core/db.js'
import { controleDuble } from '../../core/evolution/provedor-duble.js'
import { abrirApp, chamar, criarContato, criarMissao, criarNumero, criarSessao, fecharApp, limparBanco, pular, type Sessao } from '../../teste/integracao.js'

let app: FastifyInstance
let a: Sessao
let b: Sessao

before(async () => {
  if (pular) return
  app = await abrirApp()
  await limparBanco()
  a = await criarSessao(app, 'Tenant A')
  b = await criarSessao(app, 'Tenant B')
})
after(async () => {
  if (!pular) await fecharApp(app)
})

test('B não consegue gravar mensagem na missão de A usando o próprio número', { skip: pular }, async () => {
  const numeroA = await criarNumero(a.tenantId)
  const contatoA = await criarContato(a.tenantId)
  const missaoA = await criarMissao(a.tenantId, numeroA.id, contatoA.id)
  const numeroB = await criarNumero(b.tenantId)

  const r = await chamar(app, b.token, 'POST', '/envio', {
    numeroId: numeroB.id,
    telefone: '5583900000099',
    texto: 'texto do tenant B',
    missaoId: missaoA.id,
  })

  assert.equal(r.status, 404)
  const naMissaoDeA = await db.mensagem.count({ where: { missaoId: missaoA.id } })
  assert.equal(naMissaoDeA, 0, 'nenhuma mensagem pode entrar na missão de outro tenant')
  const cruzadas = await db.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM mensagens m JOIN missoes mi ON mi.id = m.missao_id WHERE m.tenant_id <> mi.tenant_id`
  assert.equal(Number(cruzadas[0].n), 0)
  assert.equal(controleDuble.enviados.length, 0, 'nada pode sair para o WhatsApp')
})

test('B não envia pelo número de A', { skip: pular }, async () => {
  const numeroA = await criarNumero(a.tenantId)
  const r = await chamar(app, b.token, 'POST', '/envio', { numeroId: numeroA.id, telefone: '5583900000098', texto: 'oi' })
  assert.equal(r.status, 404)
})

test('envio manual na própria missão funciona e fica no histórico', { skip: pular }, async () => {
  controleDuble.limpar()
  const numero = await criarNumero(a.tenantId)
  const contato = await criarContato(a.tenantId)
  const missao = await criarMissao(a.tenantId, numero.id, contato.id)
  const r = await chamar(app, a.token, 'POST', '/envio', { numeroId: numero.id, telefone: contato.telefone, texto: 'resposta do operador', missaoId: missao.id })
  assert.equal(r.status, 200)
  assert.equal(await db.mensagem.count({ where: { missaoId: missao.id, direcao: 'out' } }), 1)
  assert.equal(controleDuble.enviados.length, 1)
})

test('missão de outro número ou de outro contato do mesmo tenant é recusada', { skip: pular }, async () => {
  const numero1 = await criarNumero(a.tenantId)
  const numero2 = await criarNumero(a.tenantId)
  const contato = await criarContato(a.tenantId)
  const outro = await criarContato(a.tenantId)
  const missao = await criarMissao(a.tenantId, numero1.id, contato.id)
  const porOutroNumero = await chamar(app, a.token, 'POST', '/envio', { numeroId: numero2.id, telefone: contato.telefone, texto: 'x', missaoId: missao.id })
  assert.equal(porOutroNumero.status, 400)
  const paraOutroContato = await chamar(app, a.token, 'POST', '/envio', { numeroId: numero1.id, telefone: outro.telefone, texto: 'x', missaoId: missao.id })
  assert.equal(paraOutroContato.status, 400)
})

test('envio manual respeita o opt-out, salvo confirmação explícita', { skip: pular }, async () => {
  controleDuble.limpar()
  const numero = await criarNumero(a.tenantId)
  const contato = await criarContato(a.tenantId, { optOut: true, optOutEm: new Date() })
  const semConfirmar = await chamar(app, a.token, 'POST', '/envio', { numeroId: numero.id, telefone: contato.telefone, texto: 'promoção' })
  assert.equal(semConfirmar.status, 409)
  assert.equal(semConfirmar.json.codigo, 'contato_opt_out')
  assert.equal(controleDuble.enviados.length, 0)

  const confirmado = await chamar(app, a.token, 'POST', '/envio', { numeroId: numero.id, telefone: contato.telefone, texto: 'respondendo o que você perguntou', confirmarOptOut: true })
  assert.equal(confirmado.status, 200)
  assert.equal(controleDuble.enviados.length, 1)
  const ev = await db.evento.count({ where: { tenantId: a.tenantId, tipo: 'envio_manual_opt_out' } })
  assert.equal(ev, 1, 'o envio para quem pediu para parar fica registrado')
})
