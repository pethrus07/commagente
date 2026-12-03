// 💓 Saúde dos workers: cada worker declara de quanto em quanto tempo deve bater e chama
// `bater()` a cada volta. O /ready usa isto para dizer "o processo está de pé MAS a fila parou"
// (um setInterval que morre em silêncio deixaria o cliente final sem resposta sem ninguém ver).
const workers = new Map<string, { ultima: number; toleranciaMs: number }>()

export function declararWorker(nome: string, toleranciaMs: number) {
  workers.set(nome, { ultima: Date.now(), toleranciaMs })
}

export function bater(nome: string) {
  const w = workers.get(nome)
  if (w) w.ultima = Date.now()
}

export function saudeDosWorkers(agora = Date.now()) {
  const detalhe: Record<string, { ok: boolean; haSeg: number }> = {}
  let ok = true
  for (const [nome, w] of workers) {
    const atraso = agora - w.ultima
    const vivo = atraso <= w.toleranciaMs
    if (!vivo) ok = false
    detalhe[nome] = { ok: vivo, haSeg: Math.round(atraso / 1000) }
  }
  return { ok, detalhe }
}

// só para teste
export function limparWorkers() {
  workers.clear()
}

/**
 * Espera a promessa por no máximo `ms`. Passou do prazo, rejeita. O /ready usa isto para
 * responder 503 em segundos quando o banco some sem fechar a conexão (rede caída, máquina
 * travada): sem prazo, o SELECT 1 fica pendurado e quem monitora só vê o tempo esgotar.
 */
export function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined
  const prazo = new Promise<never>((_, rejeitar) => {
    relogio = setTimeout(() => rejeitar(new Error(`sem resposta em ${ms} ms`)), ms)
  })
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio))
}
