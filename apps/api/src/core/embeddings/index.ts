// Seleção do provedor de embeddings ativo (provider-agnostic).
// Segue o IA_PROVIDER por padrão (se a IA é OpenAI, os embeddings também),
// mas pode ser fixado via EMBEDDINGS_PROVIDER (openai | duble).
import { config } from '../config.js'
import type { ProvedorEmbeddings } from './porta-embeddings.js'
import { embeddingsDuble } from './provedor-duble.js'
import { embeddingsOpenai } from './provedor-openai.js'

const PROVEDORES: Record<string, ProvedorEmbeddings> = {
  duble: embeddingsDuble,
  openai: embeddingsOpenai,
}

export const embeddings: ProvedorEmbeddings =
  PROVEDORES[config.embeddingsProvider] ?? embeddingsDuble
