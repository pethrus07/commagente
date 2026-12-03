import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { buscarPaginaSegura, ErroDeBusca, ipBloqueado } from './buscar-pagina.js'

test('ipBloqueado: interno, reservado e IPv4 embutido em IPv6 são recusados', () => {
  const recusar = [
    '127.0.0.1', '127.255.255.254', '0.0.0.0', '10.1.2.3', '100.64.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::7f00:1', '64:ff9b::7f00:1', '64:ff9b::10.0.0.1',
    'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', '2002:7f00:1::1', '2001:db8::1',
    'nao-e-ip', '',
  ]
  for (const ip of recusar) assert.equal(ipBloqueado(ip), true, `${ip} deveria ser recusado`)
})

test('ipBloqueado: endereço público passa', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '200.147.3.157', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']) {
    assert.equal(ipBloqueado(ip), false, `${ip} deveria passar`)
  }
})

// Servidor local fazendo o papel de "site público": nos testes abaixo o 127.0.0.1 é liberado
// à mão; todo o resto segue a regra de verdade.
let servidor: http.Server
let base = ''
let toques = 0
const soLocal = (ip: string) => ip !== '127.0.0.1' && ipBloqueado(ip)

before(async () => {
  servidor = http.createServer((req, res) => {
    toques++
    const u = new URL(req.url ?? '/', 'http://x')
    if (u.pathname === '/ok') return void res.writeHead(200, { 'content-type': 'text/html' }).end('<p>olá</p>')
    if (u.pathname === '/grande') {
      res.writeHead(200, { 'content-type': 'text/html' })
      const bloco = Buffer.alloc(64 * 1024, 'a')
      let n = 0
      const manda = () => {
        if (n++ > 40 || res.destroyed) return void res.end()
        res.write(bloco, () => setImmediate(manda))
      }
      return manda()
    }
    if (u.pathname === '/lento') return void setTimeout(() => res.writeHead(200).end('tarde'), 3000).unref()
    if (u.pathname === '/volta') {
      const n = Number(u.searchParams.get('n') ?? '0')
      return void res.writeHead(302, { location: n > 0 ? `/volta?n=${n - 1}` : '/ok' }).end()
    }
    if (u.pathname === '/para') return void res.writeHead(302, { location: u.searchParams.get('destino') ?? '' }).end()
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
})
after(async () => {
  servidor.closeAllConnections()
  await new Promise((r) => servidor.close(r))
})

async function erroDe(p: Promise<unknown>): Promise<ErroDeBusca> {
  try {
    await p
  } catch (e) {
    assert.ok(e instanceof ErroDeBusca, `esperava ErroDeBusca, veio ${String(e)}`)
    return e
  }
  assert.fail('deveria ter falhado')
}

test('sem liberar nada, o loopback é recusado sem tocar o servidor', async () => {
  toques = 0
  const e = await erroDe(buscarPaginaSegura(`${base}/ok`))
  assert.equal(e.proibido, true)
  assert.equal(toques, 0)
})

test('busca a página e segue redirecionamento dentro do limite', async () => {
  const r = await buscarPaginaSegura(`${base}/volta?n=2`, { bloqueado: soLocal })
  assert.equal(r.status, 200)
  assert.equal(r.corpo.toString(), '<p>olá</p>')
  assert.match(r.urlFinal, /\/ok$/)
})

test('redirecionamentos demais são recusados', async () => {
  const e = await erroDe(buscarPaginaSegura(`${base}/volta?n=5`, { bloqueado: soLocal }))
  assert.match(e.message, /redireciona vezes demais/)
})

test('redirecionamento para endereço interno ou esquema proibido é recusado', async () => {
  for (const destino of ['http://169.254.169.254/latest/meta-data/', 'http://[::1]:5432/', 'http://10.0.0.5/', 'file:///etc/passwd', 'http://u:s@8.8.8.8/']) {
    const e = await erroDe(buscarPaginaSegura(`${base}/para?destino=${encodeURIComponent(destino)}`, { bloqueado: soLocal }))
    assert.equal(e.proibido, true, `${destino} deveria ser proibido: ${e.message}`)
  }
})

test('nome que resolve para endereço interno é recusado na hora da conexão', async () => {
  toques = 0
  const porta = new URL(base).port
  const e = await erroDe(
    buscarPaginaSegura(`http://site-publico.exemplo:${porta}/ok`, { resolver: async () => [{ address: '127.0.0.1', family: 4 }] }),
  )
  assert.equal(e.proibido, true)
  assert.equal(toques, 0)
})

test('resposta de DNS mista (um público e um interno) é recusada inteira', async () => {
  const porta = new URL(base).port
  const e = await erroDe(
    buscarPaginaSegura(`http://misto.exemplo:${porta}/ok`, {
      resolver: async () => [
        { address: '8.8.8.8', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ],
    }),
  )
  assert.equal(e.proibido, true)
})

test('nome liberado pelo DNS chega ao site', async () => {
  const porta = new URL(base).port
  const r = await buscarPaginaSegura(`http://site.exemplo:${porta}/ok`, {
    resolver: async () => [{ address: '127.0.0.1', family: 4 }],
    bloqueado: soLocal,
  })
  assert.equal(r.status, 200)
})

test('página maior que o teto é cortada no meio do download', async () => {
  const e = await erroDe(buscarPaginaSegura(`${base}/grande`, { bloqueado: soLocal, maxBytes: 200 * 1024 }))
  assert.match(e.message, /grande demais/)
})

test('site que não responde no prazo é abandonado', async () => {
  const inicio = Date.now()
  const e = await erroDe(buscarPaginaSegura(`${base}/lento`, { bloqueado: soLocal, timeoutMs: 300 }))
  assert.match(e.message, /demorou demais/)
  assert.ok(Date.now() - inicio < 2000, 'tem de desistir perto do prazo')
})

test('esquema fora de http/https e URL com usuário e senha são recusados antes de qualquer conexão', async () => {
  for (const url of ['file:///etc/passwd', 'ftp://exemplo.com/', 'javascript:alert(1)', 'http://u:s@exemplo.com/', 'não é url']) {
    const e = await erroDe(buscarPaginaSegura(url))
    assert.equal(e.proibido, true, url)
  }
})
