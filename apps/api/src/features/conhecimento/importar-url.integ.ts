// Importar conhecimento por link NÃO pode alcançar a rede interna (SSRF).
// Um "serviço interno" de mentira sobe no loopback; o teste conta quantas vezes ele foi tocado.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { db } from '../../core/db.js'
import { abrirApp, chamar, criarSessao, fecharApp, limparBanco, pular, type Sessao } from '../../teste/integracao.js'
import { buscaDePagina } from './conhecimento.caso-uso.js'

const SEGREDO = 'conteudo-interno-que-nao-pode-vazar '.repeat(5)

let app: FastifyInstance
let a: Sessao
let porta = 0
let toques = 0
const servidores: http.Server[] = []

function subir(host: string, portaFixa: number): Promise<http.Server | null> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      toques++
      if (req.url === '/redireciona') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(`<html><head><title>Painel interno</title></head><body><p>${SEGREDO}</p></body></html>`)
    })
    s.once('error', () => resolve(null)) // máquina sem IPv6: segue só com o IPv4
    s.listen(portaFixa, host, () => resolve(s))
  })
}

before(async () => {
  if (pular) return
  app = await abrirApp()
  await limparBanco()
  a = await criarSessao(app, 'Tenant A')
  const v4 = await subir('127.0.0.1', 0)
  assert.ok(v4)
  servidores.push(v4)
  porta = (v4.address() as AddressInfo).port
  const v6 = await subir('::1', porta)
  if (v6) servidores.push(v6)
})
after(async () => {
  if (pular) return
  buscaDePagina.opcoes = {}
  for (const s of servidores) await new Promise((r) => s.close(r))
  await fecharApp(app)
})

const internos = (p: number) => [
  ['loopback', `http://127.0.0.1:${p}/`],
  ['localhost', `http://localhost:${p}/`],
  ['localhost com ponto no fim', `http://localhost.:${p}/`],
  ['loopback em IPv6', `http://[::1]:${p}/`],
  ['IPv4 embutido em IPv6', `http://[::ffff:127.0.0.1]:${p}/`],
  ['loopback escrito em decimal', `http://2130706433:${p}/`],
  ['loopback abreviado', `http://127.1:${p}/`],
  ['"esta rede"', `http://0.0.0.0:${p}/`],
  ['metadados de nuvem', 'http://169.254.169.254/latest/meta-data/'],
  ['rede privada 10/8', 'http://10.0.0.1/'],
  ['rede do Docker 172.16/12', 'http://172.17.0.1:5432/'],
  ['rede privada 192.168/16', 'http://192.168.0.1/'],
  ['endereço local único IPv6', 'http://[fd00::1]/'],
  ['link-local IPv6', 'http://[fe80::1]/'],
] as const

test('link para endereço interno é recusado e o serviço interno nem é tocado', { skip: pular }, async () => {
  const furos: string[] = []
  for (const [nome, url] of internos(porta)) {
    toques = 0
    const r = await chamar(app, a.token, 'POST', '/conhecimento/importar-url', { url })
    if (r.status !== 400) furos.push(`${nome} (${url}): status ${r.status}`)
    if (toques !== 0) furos.push(`${nome} (${url}): o serviço interno foi tocado`)
  }
  assert.deepEqual(furos, [])
  assert.equal(await db.conhecimento.count({ where: { tenantId: a.tenantId } }), 0, 'nada pode virar conhecimento')
})

test('esquema fora de http/https e endereço com usuário e senha são recusados', { skip: pular }, async () => {
  for (const url of ['file:///etc/passwd', 'ftp://exemplo.com/a', 'gopher://exemplo.com/', `http://usuario:senha@exemplo.com/`]) {
    const r = await chamar(app, a.token, 'POST', '/conhecimento/importar-url', { url })
    assert.equal(r.status, 400, `${url} deveria dar 400, deu ${r.status}`)
  }
})

test('site público que redireciona para endereço interno é recusado no salto', { skip: pular }, async () => {
  // faz de conta que o 127.0.0.1 é um site público; todo o resto segue a regra de verdade
  const { ipBloqueado } = await import('../../core/rede/buscar-pagina.js')
  buscaDePagina.opcoes = { bloqueado: (ip) => ip !== '127.0.0.1' && ipBloqueado(ip) }
  try {
    const r = await chamar(app, a.token, 'POST', '/conhecimento/importar-url', { url: `http://127.0.0.1:${porta}/redireciona` })
    assert.equal(r.status, 400)
    assert.match(r.json.erro, /interno/i)
    assert.equal(await db.conhecimento.count({ where: { tenantId: a.tenantId } }), 0)
  } finally {
    buscaDePagina.opcoes = {}
  }
})

test('página pública de texto vira conhecimento', { skip: pular }, async () => {
  const { ipBloqueado } = await import('../../core/rede/buscar-pagina.js')
  buscaDePagina.opcoes = { bloqueado: (ip) => ip !== '127.0.0.1' && ipBloqueado(ip) }
  try {
    const r = await chamar(app, a.token, 'POST', '/conhecimento/importar-url', { url: `http://127.0.0.1:${porta}/pagina` })
    assert.equal(r.status, 201)
    assert.equal(r.json.titulo, 'Painel interno')
    assert.equal(r.json.origem, 'link')
    // a indexação roda em segundo plano: espera terminar antes de fechar o banco
    for (let i = 0; i < 50 && (await db.conhecimentoChunk.count({ where: { conhecimentoId: r.json.id } })) === 0; i++) {
      await new Promise((ok) => setTimeout(ok, 50))
    }
  } finally {
    buscaDePagina.opcoes = {}
  }
})
