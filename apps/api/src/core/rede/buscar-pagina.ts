// 🔌 Infraestrutura — busca de página na internet a pedido do usuário (importar conhecimento por
// link), feita para NÃO alcançar a rede interna (SSRF). O servidor roda ao lado do banco, da
// ponte de WhatsApp e, em nuvem, do serviço de metadados: um link mal-intencionado não pode
// virar uma janela para lá.
//
// O que garante:
//  - só http e https, sem usuário/senha na URL;
//  - o IP de destino é conferido NA HORA DA CONEXÃO (dentro do `lookup` do socket), então não
//    adianta um nome que resolve para IP público na checagem e para 127.0.0.1 na conexão;
//  - IP privado, loopback, link-local (inclui 169.254.169.254, metadados), CGNAT, multicast,
//    reservado, e as formas IPv6 que embutem IPv4 (::ffff:, NAT64) são recusados;
//  - redirecionamento é seguido à mão, no máximo 3 saltos, revalidando cada um;
//  - limite de tamanho (corta no meio do download) e de tempo total.
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

export class ErroDeBusca extends Error {
  constructor(
    mensagem: string,
    /** true = o pedido é que é inválido/proibido (400); false = o site falhou (502) */
    readonly proibido = false,
  ) {
    super(mensagem)
    this.name = 'ErroDeBusca'
  }
}

const bloqueados = new net.BlockList()
for (const [rede, prefixo] of [
  ['0.0.0.0', 8], // "esta rede"
  ['10.0.0.0', 8], // privada
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (metadados de nuvem: 169.254.169.254)
  ['172.16.0.0', 12], // privada (redes do Docker)
  ['192.0.0.0', 24], // atribuições IETF
  ['192.0.2.0', 24], // documentação
  ['192.168.0.0', 16], // privada
  ['198.18.0.0', 15], // benchmark
  ['198.51.100.0', 24], // documentação
  ['203.0.113.0', 24], // documentação
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservado + broadcast
] as const) {
  bloqueados.addSubnet(rede, prefixo, 'ipv4')
}
for (const [rede, prefixo] of [
  ['::', 96], // não especificado, loopback (::1) e o antigo "IPv4 compatível" (::a.b.c.d)
  ['fc00::', 7], // endereço local único (privado)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (obsoleto)
  ['ff00::', 8], // multicast
  ['2001:db8::', 32], // documentação
  ['2001::', 32], // Teredo (embute IPv4)
  ['2002::', 16], // 6to4 (embute IPv4)
  ['64:ff9b:1::', 48], // NAT64 local
] as const) {
  bloqueados.addSubnet(rede, prefixo, 'ipv6')
}

// IPv4 embutido em IPv6: ::ffff:a.b.c.d (mapeado) e 64:ff9b::/96 (NAT64): vale a regra do IPv4 de dentro.
function ipv4Embutido(ip: string): string | null {
  const m = ip.toLowerCase().match(/^(?:::ffff:|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (m) return m[1]
  const hex = ip.toLowerCase().match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hex) {
    const a = parseInt(hex[1], 16)
    const b = parseInt(hex[2], 16)
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`
  }
  return null
}

/** true = este IP não pode ser alcançado pelo servidor a pedido de um usuário. */
export function ipBloqueado(ip: string): boolean {
  const limpo = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '') // tira colchetes e zona (%eth0)
  const familia = net.isIP(limpo)
  if (familia === 0) return true // não é IP: recusa por padrão
  if (familia === 4) return bloqueados.check(limpo, 'ipv4')
  const v4 = ipv4Embutido(limpo)
  if (v4) return bloqueados.check(v4, 'ipv4')
  return bloqueados.check(limpo, 'ipv6')
}

type Endereco = { address: string; family: number }
export type Resolver = (host: string) => Promise<Endereco[]>

const resolverPadrao: Resolver = (host) => dns.promises.lookup(host, { all: true, verbatim: true })

export interface OpcoesDeBusca {
  maxBytes?: number
  timeoutMs?: number
  maxRedirecionamentos?: number
  /** só para teste: troca o DNS e/ou a regra de bloqueio */
  resolver?: Resolver
  bloqueado?: (ip: string) => boolean
}

export interface PaginaBuscada {
  urlFinal: string
  status: number
  contentType: string
  corpo: Buffer
}

function validarUrl(texto: string): URL {
  let url: URL
  try {
    url = new URL(texto.trim())
  } catch {
    throw new ErroDeBusca('Endereço inválido.', true)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ErroDeBusca('Só aceito endereços http ou https.', true)
  if (url.username || url.password) throw new ErroDeBusca('Endereço com usuário e senha não é aceito.', true)
  if (!url.hostname) throw new ErroDeBusca('Endereço inválido.', true)
  return url
}

// Um salto: conecta SÓ em IP conferido e devolve status, cabeçalhos e corpo (com teto).
function umSalto(
  url: URL,
  o: Required<Pick<OpcoesDeBusca, 'maxBytes' | 'resolver' | 'bloqueado'>>,
  prazo: number,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; corpo: Buffer }> {
  return new Promise((resolve, reject) => {
    const hostLimpo = url.hostname.replace(/^\[|\]$/g, '')
    // IP escrito direto na URL: confere já (o `lookup` não é chamado para IP literal)
    if (net.isIP(hostLimpo) !== 0 && o.bloqueado(hostLimpo)) {
      return reject(new ErroDeBusca('Endereço interno não é permitido.', true))
    }
    const lookup: net.LookupFunction = (host, opcoes, cb) => {
      o.resolver(host)
        .then((enderecos) => {
          if (enderecos.length === 0) throw new ErroDeBusca('Não encontrei esse endereço.')
          // basta UM endereço interno para recusar (não dá chance a resposta DNS mista)
          if (enderecos.some((e) => o.bloqueado(e.address))) throw new ErroDeBusca('Endereço interno não é permitido.', true)
          if ((opcoes as dns.LookupAllOptions).all) (cb as unknown as (e: null, a: Endereco[]) => void)(null, enderecos)
          else cb(null, enderecos[0].address, enderecos[0].family)
        })
        .catch((e) => cb(e instanceof ErroDeBusca ? e : new ErroDeBusca('Não encontrei esse endereço.'), '', 4))
    }
    const lib = url.protocol === 'https:' ? https : http
    const req = lib.request(
      url,
      {
        method: 'GET',
        lookup,
        agent: false, // sem reaproveitar conexão: cada salto passa pelo lookup
        headers: {
          'user-agent': 'CommagenteBot/1.0 (+https://commagente.com.br)',
          accept: 'text/html,text/plain;q=0.9,*/*;q=0.5',
          'accept-encoding': 'identity',
        },
      },
      (res) => {
        const partes: Buffer[] = []
        let total = 0
        res.on('data', (pedaco: Buffer) => {
          total += pedaco.length
          if (total > o.maxBytes) {
            req.destroy(new ErroDeBusca('A página é grande demais.'))
            return
          }
          partes.push(pedaco)
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, corpo: Buffer.concat(partes) }))
        res.on('error', reject)
      },
    )
    const restante = Math.max(1, prazo - Date.now())
    const relogio = setTimeout(() => req.destroy(new ErroDeBusca('O site demorou demais para responder.')), restante)
    req.on('error', (e) => {
      clearTimeout(relogio)
      reject(e instanceof ErroDeBusca ? e : new ErroDeBusca(`Não consegui conectar ao site (${(e as NodeJS.ErrnoException).code ?? 'erro de rede'}).`))
    })
    req.on('close', () => clearTimeout(relogio))
    req.end()
  })
}

export async function buscarPaginaSegura(urlTexto: string, opcoes: OpcoesDeBusca = {}): Promise<PaginaBuscada> {
  const o = {
    maxBytes: opcoes.maxBytes ?? 6 * 1024 * 1024,
    resolver: opcoes.resolver ?? resolverPadrao,
    bloqueado: opcoes.bloqueado ?? ipBloqueado,
  }
  const maxSaltos = opcoes.maxRedirecionamentos ?? 3
  const prazo = Date.now() + (opcoes.timeoutMs ?? 15_000)
  let url = validarUrl(urlTexto)
  for (let salto = 0; ; salto++) {
    const r = await umSalto(url, o, prazo)
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const destino = r.headers.location
      if (!destino) throw new ErroDeBusca('O site redirecionou sem dizer para onde.')
      if (salto >= maxSaltos) throw new ErroDeBusca('O site redireciona vezes demais.')
      let proxima: URL
      try {
        proxima = new URL(destino, url)
      } catch {
        throw new ErroDeBusca('O site redirecionou para um endereço inválido.')
      }
      url = validarUrl(proxima.toString()) // cada salto passa pelas MESMAS regras
      continue
    }
    return { urlFinal: url.toString(), status: r.status, contentType: String(r.headers['content-type'] ?? ''), corpo: r.corpo }
  }
}
