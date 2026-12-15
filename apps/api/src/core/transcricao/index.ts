// Seleção do transcritor ativo (provider-agnostic).
// Segue o IA_PROVIDER por padrão (se a IA é OpenAI, a transcrição também),
// mas pode ser fixado via TRANSCRITOR_PROVIDER (openai | duble).
import { config } from '../config.js'
import type { TranscritorAudio } from './porta-transcricao.js'
import { transcritorDuble } from './provedor-duble.js'
import { transcritorOpenai } from './provedor-openai.js'

const TRANSCRITORES: Record<string, TranscritorAudio> = {
  duble: transcritorDuble,
  openai: transcritorOpenai,
}

export const transcritor: TranscritorAudio =
  TRANSCRITORES[config.transcritorProvider] ?? transcritorDuble
