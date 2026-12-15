// Seleção do provedor de IA ativo (provider-agnostic), por IA_PROVIDER.
// Dois hoje: openai (produção) e duble (offline, determinístico, sem key nem custo — é assim
// que o E2E roda e que se desenvolve sem queimar token). O harness não sabe qual está ativo.
// Fora de produção, valor desconhecido cai no dublê (melhor rodar burro do que não subir). Em
// produção a trava de boot (core/config.ts) recusa IA_PROVIDER ausente, desconhecido ou dublê.
import { config } from '../config.js'
import type { ProvedorIA } from './porta-ia.js'
import { provedorDuble } from './provedor-duble.js'
import { provedorOpenai } from './provedor-openai.js'

const PROVEDORES: Record<string, ProvedorIA> = {
  duble: provedorDuble,
  openai: provedorOpenai,
}

export const ia: ProvedorIA = PROVEDORES[config.iaProvider] ?? provedorDuble
