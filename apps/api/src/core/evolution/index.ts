// Seleção do provider de WhatsApp ativo (provider-agnostic), por WHATSAPP_PROVIDER — o "seam"
// da escada pra API oficial (ver docs/escada-api-oficial.md). Os dois adapters já existem:
// `evolution` (Baileys, não-oficial, permite abrir conversa fria) e `cloud` (Meta oficial,
// degrau 1 — escrito e compilando, mas nunca rodado em produção). Trocar é mudar a env: as
// features importam { whatsapp }, nunca o cliente concreto. `duble` é o provedor offline dos
// testes/E2E/CI (nada sai para um WhatsApp real); a trava de produção recusa subir com ele.
import { config } from '../config.js'
import { cloudApiClient } from './cloud-api.client.js'
import { evolutionClient } from './evolution.client.js'
import type { PortaWhatsApp } from './porta-whatsapp.js'
import { whatsappDuble } from './provedor-duble.js'

const PROVEDORES: Record<string, PortaWhatsApp> = {
  evolution: evolutionClient,
  cloud: cloudApiClient, // degrau 1 — WhatsApp Cloud API oficial (Meta)
  duble: whatsappDuble,
}

export const whatsapp: PortaWhatsApp = PROVEDORES[config.whatsappProvider] ?? evolutionClient
