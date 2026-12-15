// 🩺 Saúde da PONTE de WhatsApp (o provedor: Evolution ou Cloud API), vista de dentro do processo.
// Quem fala com a ponte (fila de envio, reconciliador) marca aqui quando ela não responde e
// quando volta. O painel lê para mostrar "sem comunicação com o WhatsApp" em vez de silêncio.
// Memória do processo de propósito: é um sinal de AGORA; o histórico fica nos eventos.
let foraDesde: number | null = null
let ultimoErro = ''

export function ponteFalhou(erro: unknown) {
  if (foraDesde === null) foraDesde = Date.now()
  ultimoErro = String((erro as Error)?.message ?? erro).slice(0, 200)
}

export function ponteRespondeu() {
  foraDesde = null
  ultimoErro = ''
}

export function estadoDaPonte(agora = Date.now()) {
  return foraDesde === null
    ? { fora: false as const }
    : { fora: true as const, haMin: Math.floor((agora - foraDesde) / 60_000), erro: ultimoErro }
}
