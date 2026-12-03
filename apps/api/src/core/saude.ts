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
