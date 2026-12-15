// 🔐 Limite de tentativas de login (em memória; a API é um processo só).
// Duas contagens, as duas com janela de `bloqueioMin`:
//  - por e-mail + IP: quem erra N vezes seguidas daquele lugar espera. Não tranca o dono da
//    conta, que entra de outro lugar com a senha certa;
//  - por e-mail, somando todos os lugares: 4×N erros trancam a conta por um tempo, para segurar
//    adivinhação espalhada por muitos IPs.
// Reiniciar a API zera as contagens: aceitável, porque o limite por IP da rota continua valendo.
import { config } from '../../core/config.js'
import { ErroHttp } from '../../core/erros.js'

interface Contagem {
  erros: number
  desde: number
  bloqueadoAte: number
}

const porLugar = new Map<string, Contagem>()
const porConta = new Map<string, Contagem>()
const MAX_CHAVES = 50_000

const janelaMs = () => config.login.bloqueioMin * 60_000

function ler(mapa: Map<string, Contagem>, chave: string, agora: number): Contagem | undefined {
  const c = mapa.get(chave)
  if (!c) return undefined
  // passou a janela sem bloqueio ativo: esquece
  if (agora >= c.bloqueadoAte && agora - c.desde > janelaMs()) {
    mapa.delete(chave)
    return undefined
  }
  return c
}

function somar(mapa: Map<string, Contagem>, chave: string, limite: number, agora: number) {
  if (mapa.size >= MAX_CHAVES) {
    for (const [k, v] of mapa) if (agora >= v.bloqueadoAte && agora - v.desde > janelaMs()) mapa.delete(k)
    if (mapa.size >= MAX_CHAVES) mapa.clear() // sob ataque de volume: prefere esquecer a estourar memória
  }
  const c = ler(mapa, chave, agora) ?? { erros: 0, desde: agora, bloqueadoAte: 0 }
  c.erros++
  if (c.erros >= limite) {
    c.bloqueadoAte = agora + janelaMs()
    c.erros = 0
    c.desde = agora
  }
  mapa.set(chave, c)
}

const chaveLugar = (email: string, ip: string) => `${email}|${ip}`

/** Lança 429 se este e-mail (deste lugar, ou de qualquer lugar) está bloqueado agora. */
export function conferirBloqueio(email: string, ip: string, agora = Date.now()) {
  const ate = Math.max(ler(porLugar, chaveLugar(email, ip), agora)?.bloqueadoAte ?? 0, ler(porConta, email, agora)?.bloqueadoAte ?? 0)
  if (ate > agora) {
    const segundos = Math.ceil((ate - agora) / 1000)
    const minutos = Math.ceil(segundos / 60)
    const erro = new ErroHttp(429, `Muitas tentativas. Espere ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'} e tente de novo.`, 'login_bloqueado')
    erro.esperarSeg = segundos
    throw erro
  }
}

export function registrarErroDeLogin(email: string, ip: string, agora = Date.now()) {
  somar(porLugar, chaveLugar(email, ip), config.login.maxTentativas, agora)
  somar(porConta, email, config.login.maxTentativas * 4, agora)
}

/** Login certo: zera a contagem daquele lugar (a da conta inteira só cai com o tempo). */
export function registrarLoginCerto(email: string, ip: string) {
  porLugar.delete(chaveLugar(email, ip))
}

// só para teste
export function limparTentativasDeLogin() {
  porLugar.clear()
  porConta.clear()
}
