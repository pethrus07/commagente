// LGPD mínima: exportar e apagar os dados de um contato, e retenção de mensagens.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { db } from '../../core/db.js'
import { abrirApp, chamar, criarContato, criarMissao, criarNumero, criarSessao, fecharApp, limparBanco, pular, type Sessao } from '../../teste/integracao.js'
import { aplicarRetencao } from './privacidade.caso-uso.js'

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

// um contato com tudo o que pode existir ligado a ele
async function contatoCompleto(tenantId: string, extra: Record<string, unknown> = {}) {
  const numero = await criarNumero(tenantId)
  const contato = await criarContato(tenantId, { nome: 'Maria de Teste', dados: { cidade: 'Bayeux' }, memoria: { fatos: ['prefere manhã'] }, ...extra })
  const missao = await criarMissao(tenantId, numero.id, contato.id)
  await db.mensagem.createMany({
    data: [
      { tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'in', conteudo: 'oi, quero um orçamento' },
      { tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'out', conteudo: 'claro, me conta mais', statusEnvio: 'ok' },
    ],
  })
  await db.filaEnvio.create({ data: { tenantId, missaoId: missao.id, contatoId: contato.id, payload: { texto: 'a caminho' }, agendadoPara: new Date() } })
  await db.evento.create({ data: { tenantId, missaoId: missao.id, tipo: 'turno', dados: { nota: 'algo' } } })
  await db.agendamento.create({ data: { tenantId, contatoId: contato.id, numeroId: numero.id, objetivo: 'cobrar mensalidade' } })
  const tag = await db.tag.create({ data: { tenantId, nome: `tag-${contato.id.slice(0, 6)}` } })
  await db.contatoTag.create({ data: { contatoId: contato.id, tagId: tag.id } })
  await db.conhecimento.create({ data: { tenantId, titulo: 'Aprendido', conteudo: 'entrega em 3 dias', missaoId: missao.id } })
  return { numero, contato, missao, tag }
}

const contar = async (contatoId: string, missaoId: string) => ({
  contato: await db.contato.count({ where: { id: contatoId } }),
  missoes: await db.missao.count({ where: { contatoId } }),
  mensagens: await db.mensagem.count({ where: { contatoId } }),
  fila: await db.filaEnvio.count({ where: { contatoId } }),
  eventos: await db.evento.count({ where: { missaoId } }),
  agendamentos: await db.agendamento.count({ where: { contatoId } }),
  tags: await db.contatoTag.count({ where: { contatoId } }),
})

test('exportar: devolve tudo o que há sobre o contato, só para o dono', { skip: pular }, async () => {
  const { contato } = await contatoCompleto(a.tenantId)

  const r = await chamar(app, a.token, 'GET', `/contatos/${contato.id}/dados`)
  assert.equal(r.status, 200)
  assert.match(String(r.headers['content-disposition']), /attachment/)
  assert.equal(r.json.contato.telefone, contato.telefone)
  assert.equal(r.json.contato.nome, 'Maria de Teste')
  assert.deepEqual(r.json.contato.dados, { cidade: 'Bayeux' })
  assert.equal(r.json.conversas.length, 1)
  assert.deepEqual(r.json.conversas[0].mensagens.map((m: { texto: string }) => m.texto), ['oi, quero um orçamento', 'claro, me conta mais'])
  assert.equal(r.json.agendamentos.length, 1)
  assert.equal(r.json.tags.length, 1)
  assert.ok(r.json.geradoEm)

  assert.equal((await chamar(app, b.token, 'GET', `/contatos/${contato.id}/dados`)).status, 404)
})

test('apagar: some o contato com conversas, fila, eventos, programadas e tags; fica só o registro de que foi apagado', { skip: pular }, async () => {
  const alvo = await contatoCompleto(a.tenantId)
  const vizinho = await contatoCompleto(a.tenantId)

  // outro tenant não apaga, e nada some
  assert.equal((await chamar(app, b.token, 'DELETE', `/contatos/${alvo.contato.id}`)).status, 404)
  assert.equal((await contar(alvo.contato.id, alvo.missao.id)).mensagens, 2)

  // operador não apaga (só o administrador)
  const operador = await db.usuario.create({
    data: { tenantId: a.tenantId, email: `op-${alvo.contato.id.slice(0, 8)}@teste.local`, senhaHash: 'x', papel: 'operador', aceitouTermosEm: new Date() },
  })
  const tokenOperador = app.jwt.sign({ sub: operador.id, tenantId: a.tenantId, papel: 'operador', email: operador.email, v: 0 })
  assert.equal((await chamar(app, tokenOperador, 'DELETE', `/contatos/${alvo.contato.id}`)).status, 403)

  const r = await chamar(app, a.token, 'DELETE', `/contatos/${alvo.contato.id}`)
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.apagado, { conversas: 1, mensagens: 2, programadas: 1 })
  assert.equal(r.json.bloqueioMantido, false)

  assert.deepEqual(await contar(alvo.contato.id, alvo.missao.id), { contato: 0, missoes: 0, mensagens: 0, fila: 0, eventos: 0, agendamentos: 0, tags: 0 })
  // o conhecimento aprendido é do negócio: fica, sem o vínculo com a conversa apagada
  const aprendido = await db.conhecimento.findMany({ where: { tenantId: a.tenantId, missaoId: alvo.missao.id } })
  assert.equal(aprendido.length, 0)

  // o vizinho continua inteiro
  assert.deepEqual(await contar(vizinho.contato.id, vizinho.missao.id), { contato: 1, missoes: 1, mensagens: 2, fila: 1, eventos: 1, agendamentos: 1, tags: 1 })

  // fica o registro de que houve um apagamento, sem telefone nem nome
  const registro = await db.evento.findFirst({ where: { tenantId: a.tenantId, tipo: 'contato_apagado' }, orderBy: { criadoEm: 'desc' } })
  assert.ok(registro)
  const texto = JSON.stringify(registro.dados)
  assert.ok(!texto.includes(alvo.contato.telefone), 'o registro não pode guardar o telefone')
  assert.ok(!texto.includes('Maria'), 'o registro não pode guardar o nome')
  assert.equal((registro.dados as { por: string }).por, a.usuarioId)

  assert.equal((await chamar(app, a.token, 'DELETE', `/contatos/${alvo.contato.id}`)).status, 404)
})

test('apagar quem pediu para não receber: os dados somem, mas o bloqueio do telefone fica', { skip: pular }, async () => {
  const alvo = await contatoCompleto(a.tenantId, { optOut: true, optOutEm: new Date(), dna: { perfil: 'cliente antigo' } })

  const r = await chamar(app, a.token, 'DELETE', `/contatos/${alvo.contato.id}`)
  assert.equal(r.status, 200)
  assert.equal(r.json.bloqueioMantido, true)

  const resto = await db.contato.findUnique({ where: { id: alvo.contato.id } })
  assert.ok(resto, 'fica um registro mínimo para o telefone continuar bloqueado')
  assert.equal(resto.telefone, alvo.contato.telefone)
  assert.equal(resto.optOut, true)
  assert.equal(resto.nome, null)
  assert.equal(resto.dados, null)
  assert.equal(resto.memoria, null)
  assert.equal(resto.dna, null)
  const c = await contar(alvo.contato.id, alvo.missao.id)
  assert.deepEqual({ ...c, contato: 0 }, { contato: 0, missoes: 0, mensagens: 0, fila: 0, eventos: 0, agendamentos: 0, tags: 0 })

  // reimportar o mesmo telefone não desfaz o bloqueio
  await chamar(app, a.token, 'POST', '/contatos/importar', { contatos: [{ nome: 'Maria', telefone: alvo.contato.telefone }] })
  assert.equal((await db.contato.findUnique({ where: { id: alvo.contato.id } }))?.optOut, true)
})

test('retenção: apaga mensagens antigas de conversas encerradas e deixa o resto', { skip: pular }, async () => {
  const numero = await criarNumero(a.tenantId)
  const contato = await criarContato(a.tenantId)
  const encerrada = await criarMissao(a.tenantId, numero.id, contato.id, { estado: 'concluida' })
  const aberta = await criarMissao(a.tenantId, numero.id, contato.id, { estado: 'em_conversa' })
  const dias = (n: number) => new Date(Date.now() - n * 86_400_000)
  const nova = (missaoId: string, conteudo: string, criadaEm: Date) =>
    db.mensagem.create({ data: { tenantId: a.tenantId, missaoId, contatoId: contato.id, direcao: 'in', conteudo, criadaEm } })
  await nova(encerrada.id, 'antiga-encerrada', dias(100))
  await nova(encerrada.id, 'recente-encerrada', dias(10))
  await nova(aberta.id, 'antiga-em-aberto', dias(100))
  await db.filaEnvio.create({
    data: { tenantId: a.tenantId, missaoId: encerrada.id, contatoId: contato.id, payload: { texto: 'velho' }, agendadoPara: dias(100), status: 'ok', criadoEm: dias(100) },
  })

  const desligada = await aplicarRetencao(0)
  assert.deepEqual(desligada, { mensagens: 0, fila: 0 })

  const r = await aplicarRetencao(90)
  assert.equal(r.mensagens, 1)
  assert.equal(r.fila, 1)
  const restam = (await db.mensagem.findMany({ where: { contatoId: contato.id }, select: { conteudo: true } })).map((m) => m.conteudo).sort()
  assert.deepEqual(restam, ['antiga-em-aberto', 'recente-encerrada'])
})

test('aviso de privacidade: o painel sabe por quanto tempo as mensagens ficam guardadas', { skip: pular }, async () => {
  const r = await chamar(app, a.token, 'GET', '/privacidade')
  assert.equal(r.status, 200)
  assert.equal(typeof r.json.retencaoMensagensDias, 'number')
})
