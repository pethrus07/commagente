// ISOLAMENTO ENTRE TENANTS, rota por rota.
// O tenant B tenta ler, alterar e apagar tudo que é do tenant A, e tenta usar ids de A dentro
// dos próprios recursos. Regra: nada de A aparece para B e nada de A muda.
// O teste também confere que TODA rota registrada no app está numa das tabelas abaixo: rota
// nova sem caso de isolamento quebra a suíte (é de propósito).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { db } from './core/db.js'
import { controleDuble } from './core/evolution/provedor-duble.js'
import { abrirApp, chamar, criarContato, criarMissao, criarNumero, criarSessao, fecharApp, limparBanco, pular, type Sessao } from './teste/integracao.js'

const MARCA = 'SEGREDO-DO-TENANT-A'
const rotas: { metodo: string; url: string }[] = []
let app: FastifyInstance
let a: Sessao
let b: Sessao
// ids de A (alvo) e de B (recursos próprios usados nas tentativas cruzadas)
const A: Record<string, string> = {}
const B: Record<string, string> = {}

type Metodo = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type Caso = [metodo: Metodo, url: string, corpo?: unknown]

// 1) Rotas com id no caminho: B usa o id de A → sempre 404.
const POR_ID: Caso[] = [
  ['PATCH', '/agendamentos/:agendamento', { ativo: false }],
  ['POST', '/agendamentos/:agendamento/pular', {}],
  ['POST', '/agendamentos/:agendamento/disparar', {}],
  ['DELETE', '/agendamentos/:agendamento'],
  ['GET', '/campanhas/:campanha'],
  ['PATCH', '/campanhas/:campanha', { nome: 'invadida' }],
  ['GET', '/campanhas/:campanha/relatorio'],
  ['POST', '/campanhas/:campanha/relatorio/sintetizar', {}],
  ['GET', '/campanhas/:campanha/relatorio/csv'],
  ['POST', '/campanhas/:campanha/contatos', { contatos: [{ telefone: '5583900000077' }] }],
  ['POST', '/campanhas/:campanha/iniciar', {}],
  ['POST', '/campanhas/:campanha/pausar', { pausada: true }],
  ['POST', '/campanhas/:campanha/duplicar', {}],
  ['DELETE', '/campanhas/:campanha'],
  ['POST', '/conhecimento/:conhecimento/status', { status: 'rejeitado' }],
  ['PATCH', '/conhecimento/:conhecimento', { titulo: 'invadido' }],
  ['DELETE', '/conhecimento/:conhecimento'],
  ['GET', '/contatos/:contato'],
  ['PATCH', '/contatos/:contato', { dna: {} }],
  ['GET', '/contatos/:contato/dados'],
  ['DELETE', '/contatos/:contato'],
  ['POST', '/contatos/:contato/tags', { tagId: ':tagDeB' }],
  ['DELETE', '/contatos/:contato/tags/:tag'],
  ['DELETE', '/midia/:midia'],
  ['GET', '/missoes/:missao'],
  ['PATCH', '/missoes/:missao', { objetivo: 'invadida' }],
  ['POST', '/missoes/:missao/estado', { estado: 'arquivada' }],
  ['POST', '/missoes/:missaoConfigurada/iniciar', {}],
  ['POST', '/missoes/:missao/assumir', {}],
  ['POST', '/missoes/:missao/devolver-ia', {}],
  ['POST', '/missoes/:missao/rascunho/aprovar', { texto: 'texto de B' }],
  ['POST', '/missoes/:missao/rascunho/descartar', {}],
  ['PATCH', '/numeros/:numero', { apelido: 'invadido' }],
  ['POST', '/numeros/:numero/conectar', {}],
  ['GET', '/numeros/:numero/status'],
  ['POST', '/numeros/:numero/testar-aviso', {}],
  ['POST', '/numeros/:numero/desconectar', {}],
  ['DELETE', '/numeros/:numero'],
  ['PATCH', '/tags/:tag', { nome: 'invadida' }],
  ['DELETE', '/tags/:tag'],
  ['POST', '/tags/:tag/contatos', { contatoIds: [':contatoDeB'] }],
]

// 2) Rotas próprias de B recebendo id de A no corpo: recusa (4xx) ou ignora, sem efeito em A.
const POR_CORPO: Caso[] = [
  ['POST', '/missoes', { telefone: '5583900000066', numeroId: ':numero', objetivo: 'x' }],
  ['POST', '/missoes', { telefone: '5583900000066', numeroId: ':numeroDeB', objetivo: 'x', midiaIds: [':midia'] }],
  ['POST', '/missoes/lote', { numeroId: ':numeroDeB', objetivo: 'x', tagId: ':tag' }],
  ['POST', '/campanhas', { nome: 'c', numeroId: ':numero', objetivo: 'x', contatos: [{ telefone: '5583900000066' }] }],
  ['POST', '/campanhas', { nome: 'c', numeroId: ':numeroDeB', objetivo: 'x', tagId: ':tag' }],
  ['POST', '/campanhas', { nome: 'c', numeroId: ':numeroDeB', objetivo: 'x', contatos: [{ telefone: '5583900000066' }], midiaIds: [':midia'] }],
  ['POST', '/agendamentos', { numeroId: ':numero', recorrencia: 'mensal', diaDoMes: 5, entrega: 'fixa', mensagemFixa: 'oi', telefone: '5583900000066' }],
  ['POST', '/agendamentos/lote', { numeroId: ':numero', recorrencia: 'mensal', diaDoMes: 5, entrega: 'fixa', mensagemFixa: 'oi', contatos: [{ telefone: '5583900000066' }] }],
  ['POST', '/agendamentos', { numeroId: ':numeroDeB', recorrencia: 'mensal', diaDoMes: 5, entrega: 'fixa', mensagemFixa: 'oi', telefone: '5583900000066', midiaIds: [':midia'] }],
  ['POST', '/contatos/importar-whatsapp', { numeroId: ':numero' }],
  ['POST', '/contatos/:contatoDeB/tags', { tagId: ':tag' }],
  ['POST', '/envio', { numeroId: ':numero', telefone: '5583900000066', texto: 'x' }],
  ['POST', '/envio', { numeroId: ':numeroDeB', telefone: '5583900000066', texto: 'x', missaoId: ':missao' }],
  ['PATCH', '/missoes/:missaoDeB', { midiaIds: [':midia'] }],
]

// 3) Rotas de B que podem responder 200, mas não podem tocar em A (conferido pelo retrato de A).
const SEM_EFEITO: Caso[] = [
  ['POST', '/missoes/iniciar-lote', { ids: [':missaoConfigurada'] }],
  ['POST', '/tags/:tagDeB/contatos', { contatoIds: [':contato'] }],
]

// 4) Listas e leituras de B: nenhum id nem texto de A pode aparecer.
const LISTAS: Caso[] = [
  ['GET', '/missoes'],
  ['GET', '/escalados'],
  ['GET', '/contatos'],
  ['GET', '/contatos/exportar'],
  ['GET', '/campanhas'],
  ['GET', '/agendamentos'],
  ['GET', '/tags'],
  ['GET', '/conhecimento'],
  ['GET', '/midia'],
  ['GET', '/numeros'],
  ['GET', '/stats'],
  ['GET', '/stats/historico'],
  ['GET', '/tenant'],
  ['POST', '/inteligencia/perguntar', { pergunta: 'quantas missões eu tenho?' }],
]

// 5) Rotas que agem só no tenant/usuário do token (não recebem id de recurso) ou têm proteção
// própria. Entram aqui para a conferência de cobertura; cada uma tem teste no seu arquivo.
const SO_DO_PROPRIO: string[] = [
  'OPTIONS *', 'GET /health', 'GET /ready',
  'POST /auth/login', 'GET /auth/eu', 'POST /auth/aceitar-termos', 'POST /auth/trocar-senha',
  'GET /privacidade',
  'GET /admin/tenants', 'POST /admin/tenants', 'GET /admin/tenants/:id/usuarios', 'POST /admin/tenants/:id/redefinir-senha',
  'GET /webhook', 'GET /webhook/:segredo', 'POST /webhook', 'POST /webhook/:segredo',
  'POST /contatos', 'POST /contatos/importar', 'POST /tags', 'POST /conhecimento', 'POST /conhecimento/importar-documento',
  'POST /conhecimento/importar-url', 'POST /midia', 'POST /numeros', 'PATCH /tenant',
]

function trocar(valor: unknown): unknown {
  if (typeof valor === 'string') {
    return valor.replace(/:([a-zA-Z]+)/g, (_m, nome: string) => {
      if (nome.endsWith('DeB')) return B[nome.replace('DeB', '')] ?? `:${nome}`
      return A[nome] ?? `:${nome}`
    })
  }
  if (Array.isArray(valor)) return valor.map(trocar)
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, trocar(v)]))
  return valor
}

// modelo da rota (":id") a partir do caso (":missao" etc.), para comparar com o que o app registrou
const modelo = (url: string) =>
  url.replace(/^(\/contatos\/:[a-zA-Z]+\/tags\/):tag$/, '$1:tagId').replace(/:[a-zA-Z]+/g, (m) => (m === ':tagId' ? m : ':id'))

async function retratoDeA() {
  const t = a.tenantId
  const [missoes, contatos, campanhas, numeros, tags, conhecimento, midias, agendamentos, mensagens, fila, contatoTags, tenant] = await Promise.all([
    db.missao.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.contato.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.campanha.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.numeroWhatsapp.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.tag.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.conhecimento.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.midia.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' }, select: { id: true, nome: true, tamanho: true } }),
    db.agendamento.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.mensagem.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
    db.filaEnvio.count({ where: { tenantId: t } }),
    db.contatoTag.findMany({ where: { contato: { tenantId: t } }, orderBy: { tagId: 'asc' } }),
    db.tenant.findUnique({ where: { id: t } }),
  ])
  return JSON.stringify({ missoes, contatos, campanhas, numeros, tags, conhecimento, midias, agendamentos, mensagens, fila, contatoTags, tenant })
}

before(async () => {
  if (pular) return
  app = await abrirApp({ aoRota: (r) => rotas.push(r) })
  await limparBanco()
  a = await criarSessao(app, 'Tenant A')
  b = await criarSessao(app, 'Tenant B')

  const numero = await criarNumero(a.tenantId, { apelido: MARCA })
  const contato = await criarContato(a.tenantId, { nome: MARCA })
  const campanha = await db.campanha.create({ data: { tenantId: a.tenantId, numeroId: numero.id, nome: MARCA, objetivo: MARCA } })
  const missao = await criarMissao(a.tenantId, numero.id, contato.id, { objetivo: MARCA, campanhaId: campanha.id, rascunho: MARCA, estado: 'escalada' })
  const outroContato = await criarContato(a.tenantId, { nome: MARCA })
  const missaoConfigurada = await criarMissao(a.tenantId, numero.id, outroContato.id, { objetivo: MARCA, estado: 'configurada' })
  await db.mensagem.create({ data: { tenantId: a.tenantId, missaoId: missao.id, contatoId: contato.id, direcao: 'in', conteudo: MARCA } })
  const tag = await db.tag.create({ data: { tenantId: a.tenantId, nome: MARCA, descricao: MARCA } })
  await db.contatoTag.create({ data: { contatoId: contato.id, tagId: tag.id } })
  const conhecimento = await db.conhecimento.create({ data: { tenantId: a.tenantId, titulo: MARCA, conteudo: MARCA } })
  const midia = await db.midia.create({ data: { tenantId: a.tenantId, nome: MARCA, mimetype: 'text/plain', tamanho: 3, dados: Buffer.from('abc') } })
  const agendamento = await db.agendamento.create({
    data: { tenantId: a.tenantId, contatoId: contato.id, numeroId: numero.id, objetivo: MARCA, recorrencia: 'mensal', diaDoMes: 10, entrega: 'fixa', mensagemFixa: MARCA },
  })
  await db.tenant.update({ where: { id: a.tenantId }, data: { persona: MARCA } })
  Object.assign(A, { numero: numero.id, contato: contato.id, campanha: campanha.id, missao: missao.id, missaoConfigurada: missaoConfigurada.id, tag: tag.id, conhecimento: conhecimento.id, midia: midia.id, agendamento: agendamento.id })

  const numeroB = await criarNumero(b.tenantId)
  const contatoB = await criarContato(b.tenantId)
  const tagB = await db.tag.create({ data: { tenantId: b.tenantId, nome: 'tag de B' } })
  const missaoB = await criarMissao(b.tenantId, numeroB.id, contatoB.id, { estado: 'configurada' })
  Object.assign(B, { numero: numeroB.id, contato: contatoB.id, tag: tagB.id, missao: missaoB.id })
})
after(async () => {
  if (!pular) await fecharApp(app)
})

test('toda rota registrada tem caso de isolamento (rota nova sem caso quebra aqui)', { skip: pular }, () => {
  const cobertas = new Set<string>([
    ...[...POR_ID, ...POR_CORPO, ...SEM_EFEITO, ...LISTAS].map(([m, u]) => `${m} ${modelo(u)}`),
    ...SO_DO_PROPRIO,
  ])
  const registradas = rotas.map((r) => `${r.metodo} ${r.url}`)
  const semCaso = registradas.filter((r) => !cobertas.has(r))
  assert.deepEqual(semCaso, [], 'rotas sem caso de isolamento')
  // e o contrário: caso que aponta para rota que não existe mais
  const fantasmas = [...cobertas].filter((c) => !registradas.includes(c))
  assert.deepEqual(fantasmas, [], 'casos para rotas que não existem')
})

test('B recebe 404 em toda rota com id de A, e A não muda', { skip: pular }, async () => {
  const antes = await retratoDeA()
  const falhas: string[] = []
  for (const [metodo, url, corpo] of POR_ID) {
    const r = await chamar(app, b.token, metodo, trocar(url) as string, corpo === undefined ? undefined : trocar(corpo))
    if (r.status !== 404) falhas.push(`${metodo} ${url} → ${r.status}`)
    if (r.texto.includes(MARCA)) falhas.push(`${metodo} ${url} → vazou dado de A`)
  }
  assert.deepEqual(falhas, [])
  assert.equal(await retratoDeA(), antes, 'os dados de A mudaram')
  assert.equal(controleDuble.enviados.length, 0, 'saiu mensagem pelo WhatsApp de alguém')
})

test('B não consegue usar id de A dentro dos próprios recursos', { skip: pular }, async () => {
  const antes = await retratoDeA()
  const falhas: string[] = []
  for (const [metodo, url, corpo] of POR_CORPO) {
    const r = await chamar(app, b.token, metodo, trocar(url) as string, trocar(corpo))
    if (r.status < 400 || r.status >= 500) falhas.push(`${metodo} ${url} ${JSON.stringify(corpo).slice(0, 70)} → ${r.status}`)
  }
  assert.deepEqual(falhas, [])
  assert.equal(await retratoDeA(), antes, 'os dados de A mudaram')
  // nenhum recurso de B ficou apontando para mídia, número ou tag de A
  const comMidiaDeA = await db.missao.count({ where: { tenantId: b.tenantId, midiaIds: { has: A.midia } } })
  assert.equal(comMidiaDeA, 0)
  assert.equal(await db.contatoTag.count({ where: { tagId: A.tag, contato: { tenantId: b.tenantId } } }), 0)
})

test('rotas em lote de B não tocam em A', { skip: pular }, async () => {
  const antes = await retratoDeA()
  for (const [metodo, url, corpo] of SEM_EFEITO) {
    const r = await chamar(app, b.token, metodo, trocar(url) as string, trocar(corpo))
    assert.ok(r.status < 500, `${metodo} ${url} → ${r.status}`)
  }
  assert.equal(await retratoDeA(), antes, 'os dados de A mudaram')
})

test('listas e leituras de B não trazem nada de A', { skip: pular }, async () => {
  const idsDeA = Object.values(A)
  const falhas: string[] = []
  for (const [metodo, url, corpo] of LISTAS) {
    const r = await chamar(app, b.token, metodo, url, corpo)
    if (r.status !== 200) falhas.push(`${metodo} ${url} → ${r.status}`)
    if (r.texto.includes(MARCA) || idsDeA.some((id) => r.texto.includes(id))) falhas.push(`${metodo} ${url} → trouxe dado de A`)
  }
  assert.deepEqual(falhas, [])
})

test('cabeçalho x-tenant-id de usuário comum é ignorado', { skip: pular }, async () => {
  const r = await chamar(app, b.token, 'GET', '/missoes', undefined, { 'x-tenant-id': a.tenantId })
  assert.equal(r.status, 200)
  assert.ok(!r.texto.includes(MARCA))
  const proprio = await chamar(app, a.token, 'GET', '/missoes')
  assert.ok(proprio.texto.includes(MARCA), 'controle: A enxerga o que é dele')
})

test('id que não é UUID vira 400, nunca 500', { skip: pular }, async () => {
  for (const [metodo, url, corpo] of POR_ID) {
    const lixo = url.replace(/:[a-zA-Z]+/g, 'nao-e-uuid')
    const r = await chamar(app, b.token, metodo, lixo, corpo === undefined ? undefined : trocar(corpo))
    assert.ok(r.status === 400 || r.status === 404, `${metodo} ${lixo} → ${r.status}`)
  }
})

test('área /admin: usuário de tenant recebe 403', { skip: pular }, async () => {
  assert.equal((await chamar(app, b.token, 'GET', '/admin/tenants')).status, 403)
  assert.equal((await chamar(app, b.token, 'POST', '/admin/tenants', { nome: 'x', adminEmail: 'x@teste.local' })).status, 403)
  assert.equal((await chamar(app, b.token, 'GET', `/admin/tenants/${a.tenantId}/usuarios`)).status, 403)
  assert.equal((await chamar(app, b.token, 'POST', `/admin/tenants/${a.tenantId}/redefinir-senha`, {})).status, 403)
})
