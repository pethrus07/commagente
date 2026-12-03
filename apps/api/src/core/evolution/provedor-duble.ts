// 🔌 Provedor de WhatsApp DUBLÊ (offline): implementa a PortaWhatsApp sem falar com ninguém.
// É o que roda nos testes de integração, no E2E e no CI (WHATSAPP_PROVIDER=duble): nada sai
// para um WhatsApp de verdade. Guarda o que "enviou" em memória para o teste conferir, e
// deixa simular queda (`falhar`) e chip desconectado (`estado`).
// A trava de produção (core/config.ts) recusa subir com este provedor.
import type { ChaveMensagem, PortaWhatsApp, Presenca, QrCode, StatusConexaoWa } from './porta-whatsapp.js'

export interface EnvioDuble {
  instancia: string
  telefone: string
  texto?: string
  documento?: string
  providerMsgId: string
}

// PNG 1x1 só para a tela de conexão ter o que mostrar
const QR_FALSO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

let seq = 0

export const controleDuble = {
  enviados: [] as EnvioDuble[],
  /** quando true, toda chamada falha como se a ponte estivesse fora do ar */
  falhar: false,
  estado: 'conectado' as StatusConexaoWa,
  contatos: [] as { telefone: string; nome?: string }[],
  limpar() {
    this.enviados.length = 0
    this.falhar = false
    this.estado = 'conectado'
    this.contatos = []
  },
}

function conferir() {
  if (controleDuble.falhar) throw new Error('WhatsApp dublê: ponte fora do ar (simulado)')
}

export const whatsappDuble: PortaWhatsApp = {
  async criarInstancia() {
    conferir()
  },
  async conectar(): Promise<QrCode> {
    conferir()
    return { base64: QR_FALSO, codigo: 'DUBLE-0000' }
  },
  async statusConexao(): Promise<StatusConexaoWa> {
    conferir()
    return controleDuble.estado
  },
  async desconectar() {},
  async removerInstancia() {},
  async configurarWebhook() {
    conferir()
  },
  async enviarTexto(instancia: string, telefone: string, texto: string) {
    conferir()
    const providerMsgId = `DUBLE-${Date.now()}-${++seq}`
    controleDuble.enviados.push({ instancia, telefone, texto, providerMsgId })
    return { providerMsgId }
  },
  async enviarDocumento(instancia: string, telefone: string, doc: { nomeArquivo: string }) {
    conferir()
    const providerMsgId = `DUBLE-${Date.now()}-${++seq}`
    controleDuble.enviados.push({ instancia, telefone, documento: doc.nomeArquivo, providerMsgId })
    return { providerMsgId }
  },
  async enviarPresenca(_i: string, _t: string, _p: Presenca, _ms?: number) {
    conferir()
  },
  async buscarContatos() {
    conferir()
    return controleDuble.contatos
  },
  async baixarMidiaBase64(_i: string, _c: ChaveMensagem) {
    conferir()
    return { base64: '', mimetype: undefined }
  },
}
