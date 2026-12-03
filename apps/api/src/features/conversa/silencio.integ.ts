// NUNCA DEIXAR O CLIENTE FINAL NO SILÊNCIO.
// Cada caso reproduz uma falha medida em 29/11 (reinício, IA fora, WhatsApp fora, reentrega) e
// confere as duas saídas aceitáveis: a resposta sai, ou vira alerta no painel + registro.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { db } from '../../core/db.js'
import { controleDuble } from '../../core/evolution/provedor-duble.js'
import { ponteRespondeu } from '../../core/evolution/saude-ponte.js'
import { ia } from '../../core/ia/index.js'
import { abrirApp, chamar, criarContato, criarMissao, criarNumero, criarSessao, eventoMensagem, fecharApp, limparBanco, pular, type Sessao } from '../../teste/integracao.js'
import { tick as voltaDaFila } from '../fila/fila.worker.js'
import { limparCacheDoVigia } from '../stats/stats.caso-uso.js'
import { processarWebhook, temposWebhook } from '../webhook/webhook.caso-uso.js'
import { cancelarTurnosAgendados, temposTurno, turnoEmCurso } from './conversa.caso-uso.js'
import { limparJanelaDeAviso } from './escalada.js'
import { recuperarTurnosPendentes } from './turnos.vigia.js'

let app: FastifyInstance
let a: Sessao
const gerarOriginal = ia.gerar.bind(ia)
const minAtras = (min: number) => new Date(Date.now() - min * 60_000)

async function esperarAte(condicao: () => Promise<boolean>, ms = 4000) {
  const fim = Date.now() + ms
  while (Date.now() < fim) {
    if (await condicao()) return true
    await new Promise((r) => setTimeout(r, 25))
  }
  return false
}

async function conversaComClienteEsperando(min = 2, extraMissao: Record<string, unknown> = {}, extraContato: Record<string, unknown> = {}) {
  const numero = await criarNumero(a.tenantId)
  const contato = await criarContato(a.tenantId, extraContato)
  const missao = await criarMissao(a.tenantId, numero.id, contato.id, extraMissao)
  await db.mensagem.create({ data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'out', conteudo: 'Oi, tudo bem?', criadaEm: minAtras(min + 1) } })
  const entrada = await db.mensagem.create({ data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'in', conteudo: 'Quero saber o preço', criadaEm: minAtras(min) } })
  return { numero, contato, missao, entrada }
}

async function alertas() {
  limparCacheDoVigia()
  const r = await chamar(app, a.token, 'GET', '/stats')
  assert.equal(r.status, 200)
  return r.json.alertas as { tipo: string; mensagem: string; gravidade: string; ir?: string }[]
}

before(async () => {
  if (pular) return
  app = await abrirApp()
  temposTurno.debounceMs = 0
  temposTurno.novaTentativaIaMs = 0
  temposWebhook.esperas = [0, 0]
})
beforeEach(async () => {
  if (pular) return
  cancelarTurnosAgendados()
  await limparBanco()
  controleDuble.limpar()
  ponteRespondeu()
  limparJanelaDeAviso()
  ia.gerar = gerarOriginal
  a = await criarSessao(app, 'Tenant A')
})
after(async () => {
  if (pular) return
  cancelarTurnosAgendados()
  ia.gerar = gerarOriginal
  await fecharApp(app)
})

test('reinício: turno perdido é reagendado pelo vigia e a resposta sai', { skip: pular }, async () => {
  const { missao } = await conversaComClienteEsperando(2)
  assert.equal(turnoEmCurso(missao.id), false, 'depois do reinício não há timer em memória')

  const r = await recuperarTurnosPendentes()
  assert.deepEqual(r, { reagendados: 1, escalados: 0 })
  assert.equal(await db.evento.count({ where: { missaoId: missao.id, tipo: 'turno_recuperado' } }), 1)

  const enfileirou = await esperarAte(async () => (await db.filaEnvio.count({ where: { missaoId: missao.id, status: 'pendente' } })) === 1)
  assert.ok(enfileirou, 'a IA respondeu e a resposta foi para a fila')
  await db.filaEnvio.updateMany({ where: { missaoId: missao.id }, data: { agendadoPara: new Date(Date.now() - 1000) } })
  await voltaDaFila()
  assert.equal(controleDuble.enviados.length, 1, 'a resposta saiu pelo WhatsApp')
  assert.equal(await db.mensagem.count({ where: { missaoId: missao.id, direcao: 'out' } }), 2)

  // e não reagenda de novo: agora a última mensagem é nossa
  assert.deepEqual(await recuperarTurnosPendentes(), { reagendados: 0, escalados: 0 })
})

test('vigia não mexe em conversa com humano, opt-out, rascunho pendente ou resposta já na fila', { skip: pular }, async () => {
  await conversaComClienteEsperando(2, { iaPausada: true })
  await conversaComClienteEsperando(2, {}, { optOut: true })
  await conversaComClienteEsperando(2, { modo: 'copilot', rascunho: 'rascunho esperando aprovação' })
  const naFila = await conversaComClienteEsperando(2)
  await db.filaEnvio.create({
    data: { tenantId: a.tenantId, missaoId: naFila.missao.id, contatoId: naFila.contato.id, payload: { numeroId: naFila.numero.id, telefone: naFila.contato.telefone, texto: 'resposta a caminho' }, agendadoPara: new Date(Date.now() + 60_000) },
  })
  await conversaComClienteEsperando(0) // acabou de escrever: ainda dentro da espera normal
  assert.deepEqual(await recuperarTurnosPendentes(), { reagendados: 0, escalados: 0 })
})

test('vigia desiste depois de 2 tentativas: escala e vira alerta', { skip: pular }, async () => {
  const { missao, entrada } = await conversaComClienteEsperando(10)
  for (const tentativa of [1, 2]) {
    await db.evento.create({ data: { tenantId: a.tenantId, missaoId: missao.id, tipo: 'turno_recuperado', dados: { mensagemId: entrada.id, tentativa } } })
  }
  assert.deepEqual(await recuperarTurnosPendentes(), { reagendados: 0, escalados: 1 })
  const depois = await db.missao.findUniqueOrThrow({ where: { id: missao.id } })
  assert.equal(depois.estado, 'escalada')
  assert.equal(depois.iaPausada, true)
  const lista = await alertas()
  assert.ok(lista.some((x) => x.tipo === 'falha_ia' && x.gravidade === 'critico'), JSON.stringify(lista))
  assert.ok(lista.some((x) => x.tipo === 'sem_resposta'))
})

test('IA falha uma vez e responde na nova tentativa', { skip: pular }, async () => {
  const { missao } = await conversaComClienteEsperando(2)
  let chamadas = 0
  ia.gerar = async (ctx) => {
    chamadas++
    if (chamadas === 1) throw new Error('429 simulado')
    return gerarOriginal(ctx)
  }
  await recuperarTurnosPendentes()
  assert.ok(await esperarAte(async () => (await db.filaEnvio.count({ where: { missaoId: missao.id } })) === 1))
  assert.equal(chamadas, 2)
  assert.equal((await db.missao.findUniqueOrThrow({ where: { id: missao.id } })).iaPausada, false)
})

test('IA fora do ar: escala, registra, avisa o operador e aparece no painel', { skip: pular }, async () => {
  const { missao, numero } = await conversaComClienteEsperando(2)
  await db.numeroWhatsapp.update({ where: { id: numero.id }, data: { avisarEscalonamento: true, numeroAviso: '5583900000010' } })
  ia.gerar = async () => {
    throw new Error('provedor de IA fora (simulado)')
  }
  await recuperarTurnosPendentes()
  assert.ok(await esperarAte(async () => (await db.evento.count({ where: { missaoId: missao.id, tipo: 'erro_ia' } })) === 1))
  assert.equal((await db.missao.findUniqueOrThrow({ where: { id: missao.id } })).estado, 'escalada')
  const ev = await db.evento.findFirstOrThrow({ where: { missaoId: missao.id, tipo: 'erro_ia' } })
  assert.equal((ev.dados as { tentativas: number }).tentativas, 2)
  assert.ok(await esperarAte(async () => controleDuble.enviados.some((e) => e.telefone === '5583900000010')), 'aviso no WhatsApp do operador')
  const escalados = await chamar(app, a.token, 'GET', '/escalados')
  assert.equal(escalados.json.length, 1)
  assert.ok((await alertas()).some((x) => x.tipo === 'falha_ia' && x.ir === 'escalados'))
})

test('WhatsApp fora: fila esgota as tentativas e vira escalada com alerta, não some', { skip: pular }, async () => {
  const { missao, numero, contato } = await conversaComClienteEsperando(1)
  const item = await db.filaEnvio.create({
    data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, tentativas: 4, payload: { numeroId: numero.id, telefone: contato.telefone, texto: 'resposta que não vai sair', tipo: 'conversa' }, agendadoPara: new Date(Date.now() - 1000) },
  })
  controleDuble.falhar = true
  await voltaDaFila()
  controleDuble.falhar = false

  assert.equal((await db.filaEnvio.findUniqueOrThrow({ where: { id: item.id } })).status, 'erro')
  const depois = await db.missao.findUniqueOrThrow({ where: { id: missao.id } })
  assert.equal(depois.estado, 'escalada')
  assert.match(depois.motivoEscala ?? '', /Não consegui enviar/)
  assert.equal(await db.evento.count({ where: { missaoId: missao.id, tipo: 'envio_esgotado' } }), 1)
  const lista = await alertas()
  assert.ok(lista.some((x) => x.tipo === 'falha_envio'), JSON.stringify(lista))
  assert.ok(lista.some((x) => x.tipo === 'whatsapp_fora'))
})

test('WhatsApp fora por instantes: o item volta para a fila e sai quando a ponte volta', { skip: pular }, async () => {
  const { missao, numero, contato } = await conversaComClienteEsperando(1)
  const item = await db.filaEnvio.create({
    data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, payload: { numeroId: numero.id, telefone: contato.telefone, texto: 'resposta', tipo: 'conversa' }, agendadoPara: new Date(Date.now() - 1000) },
  })
  controleDuble.falhar = true
  await voltaDaFila()
  const preso = await db.filaEnvio.findUniqueOrThrow({ where: { id: item.id } })
  assert.equal(preso.status, 'pendente')
  assert.equal(preso.tentativas, 1)
  controleDuble.falhar = false
  await db.filaEnvio.update({ where: { id: item.id }, data: { agendadoPara: new Date(Date.now() - 1000) } })
  await db.numeroWhatsapp.update({ where: { id: numero.id }, data: { proximoEnvioEm: null } })
  await voltaDaFila()
  assert.equal((await db.filaEnvio.findUniqueOrThrow({ where: { id: item.id } })).status, 'ok')
  assert.equal(controleDuble.enviados.length, 1)
  assert.equal((await db.missao.findUniqueOrThrow({ where: { id: missao.id } })).estado, 'em_conversa')
})

test('cliente esperando há mais de 5 min aparece no painel, mesmo com humano no controle', { skip: pular }, async () => {
  assert.equal((await alertas()).filter((x) => x.tipo === 'sem_resposta').length, 0)
  await conversaComClienteEsperando(12, { iaPausada: true, estado: 'escalada' })
  await conversaComClienteEsperando(7)
  await conversaComClienteEsperando(1) // recente: ainda não é alerta
  const alerta = (await alertas()).find((x) => x.tipo === 'sem_resposta')
  assert.ok(alerta)
  assert.match(alerta.mensagem, /^2 clientes esperando resposta\. O mais antigo espera há 1[23] min\.$/)
  assert.equal(alerta.gravidade, 'critico')
})

test('reentrega do mesmo webhook em paralelo abre UMA missão e grava UMA mensagem', { skip: pular }, async () => {
  const numero = await criarNumero(a.tenantId, { suporteReativo: true })
  const evento = eventoMensagem(numero.instanciaEvolution, '5583900000321', 'Olá, vocês atendem hoje?', 'MSG-REPETIDA-1')
  await Promise.all([processarWebhook(evento), processarWebhook(evento), processarWebhook(evento)])
  assert.equal(await db.missao.count({ where: { numeroId: numero.id } }), 1)
  assert.equal(await db.mensagem.count({ where: { tenantId: a.tenantId, providerMsgId: 'MSG-REPETIDA-1' } }), 1)
  // e a conversa segue: um turno só, uma resposta só na fila
  assert.ok(await esperarAte(async () => (await db.filaEnvio.count({ where: { tenantId: a.tenantId } })) === 1))
})

test('mensagem recebida agenda o turno e a IA responde pela fila', { skip: pular }, async () => {
  const numero = await criarNumero(a.tenantId, { suporteReativo: true })
  const r = await chamar(app, null, 'POST', '/webhook', eventoMensagem(numero.instanciaEvolution, '5583900000322', 'Oi, tenho interesse'))
  assert.equal(r.status, 200)
  assert.ok(await esperarAte(async () => (await db.filaEnvio.count({ where: { tenantId: a.tenantId, status: 'pendente' } })) === 1))
})

test('status de entrega vindo da instância de outro tenant não altera a mensagem', { skip: pular }, async () => {
  const b = await criarSessao(app, 'Tenant B')
  const numeroB = await criarNumero(b.tenantId)
  const { missao, contato } = await conversaComClienteEsperando(1)
  const saida = await db.mensagem.create({ data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'out', conteudo: 'x', providerMsgId: 'SAIDA-DE-A', statusEnvio: 'ok' } })
  await processarWebhook({ event: 'messages.update', instance: numeroB.instanciaEvolution, data: { key: { id: 'SAIDA-DE-A' }, status: 'ERROR' } })
  assert.equal((await db.mensagem.findUniqueOrThrow({ where: { id: saida.id } })).statusEnvio, 'ok')
  assert.equal(await db.filaEnvio.count({ where: { missaoId: missao.id } }), 0)
})

test('consultar o número com a ponte fora devolve 502 com frase clara, não 500', { skip: pular }, async () => {
  const numero = await criarNumero(a.tenantId)
  controleDuble.falhar = true
  const r = await chamar(app, a.token, 'GET', `/numeros/${numero.id}/status`)
  controleDuble.falhar = false
  assert.equal(r.status, 502)
  assert.equal(r.json.codigo, 'whatsapp_fora')
  assert.match(r.json.erro, /WhatsApp/)
})
