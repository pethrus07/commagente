// ⚙️ Worker — RETENÇÃO: de tempos em tempos apaga mensagens antigas de conversas encerradas.
// Só existe quando RETENCAO_MENSAGENS_DIAS é maior que zero (o padrão é guardar tudo).
import { config } from '../../core/config.js'
import { bater, declararWorker } from '../../core/saude.js'
import { aplicarRetencao } from './privacidade.caso-uso.js'

const SEIS_HORAS = 6 * 60 * 60_000

export function iniciarRetencao(intervaloMs = SEIS_HORAS) {
  if (config.retencaoMensagensDias <= 0) return
  declararWorker('retencao', intervaloMs * 2)
  const volta = () =>
    aplicarRetencao()
      .catch((e) => console.error('[retencao] falhou (ignorado):', e))
      .finally(() => bater('retencao'))
  setTimeout(volta, 60_000).unref() // primeira volta um minuto depois de subir
  setInterval(volta, intervaloMs).unref()
  console.log(`[retencao] ligada: mensagens de conversas encerradas ficam ${config.retencaoMensagensDias} dias`)
}
