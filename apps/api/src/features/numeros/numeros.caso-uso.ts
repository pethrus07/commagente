// ⚙️ Aplicação — casos de uso de conexão de número.
// Orquestra a PortaWhatsApp (adapter Evolution) + persistência; sem regra de negócio pesada.
import { config } from '../../core/config.js'
import { ErroHttp } from '../../core/erros.js'
import { telefoneBR } from '../../core/telefone.js'
import { whatsapp } from '../../core/evolution/index.js'
import { ponteFalhou, ponteRespondeu } from '../../core/evolution/saude-ponte.js'
import type { PortaWhatsApp, QrCode } from '../../core/evolution/porta-whatsapp.js'
import { conferirDono, tenantAtual } from '../../core/contexto.js'
import { tetoDiarioPorEstagio } from '../fila/fila.dominio.js'
import { classificarSaude } from './numeros.dominio.js'
import { numerosRepo } from './numeros.repo.js'

// injeta a porta (aqui, o adapter Evolution)
const wa: PortaWhatsApp = whatsapp

// Chamada à ponte feita a pedido de alguém no painel: se ela não responde, a pessoa precisa
// de uma frase que entenda (502), não de "erro interno" (era 500 quando a Evolution caía).
async function naPonte<T>(acao: () => Promise<T>): Promise<T> {
  try {
    const r = await acao()
    ponteRespondeu()
    return r
  } catch (e) {
    ponteFalhou(e)
    throw new ErroHttp(502, 'Não consegui falar com o WhatsApp agora. Tente de novo em instantes.', 'whatsapp_fora')
  }
}

export async function cadastrarNumero(telefone: string, instancia?: string, apelido?: string | null) {
  const tenantId = await tenantAtual()
  const nomeInstancia = instancia ?? `zap-${telefone}`
  return numerosRepo.criar(tenantId, telefone, nomeInstancia, apelido?.trim() || null)
}

export async function listarNumeros() {
  const tenantId = await tenantAtual()
  const numeros = await numerosRepo.listar(tenantId)
  return Promise.all(
    numeros.map(async (n) => {
      const { base, naoRespondidas } = await numerosRepo.saude(n.id)
      // teto EFETIVO do dia = o menor entre o budget e o teto do estágio de aquecimento
      const tetoEfetivo = Math.min(n.budgetDiario, tetoDiarioPorEstagio(n.aquecimentoEstagio))
      return { ...n, tetoEfetivo, saude: classificarSaude(base, naoRespondidas) }
    }),
  )
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

// Edita os knobs anti-bloqueio do número (janela de horário, budget diário, cap).
export async function atualizarConfigNumero(
  id: string,
  patch: {
    apelido?: string | null
    janelaInicio?: string
    janelaFim?: string
    budgetDiario?: number
    aquecimentoEstagio?: number
    maxConversasAtivas?: number
    semLimite?: boolean
    suporteReativo?: boolean
    suporteObjetivo?: string | null
    suporteTom?: string | null
    suporteInformacoes?: string | null
    suporteCriterio?: string | null
    suporteModo?: string
    avisarEscalonamento?: boolean
    numeroAviso?: string | null
  },
) {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)

  if (patch.apelido !== undefined) patch.apelido = patch.apelido?.trim() || null
  if (patch.janelaInicio && !HHMM.test(patch.janelaInicio))
    throw new ErroHttp(400, 'janelaInicio inválida (use HH:mm)')
  if (patch.janelaFim && !HHMM.test(patch.janelaFim))
    throw new ErroHttp(400, 'janelaFim inválida (use HH:mm)')
  if (patch.budgetDiario !== undefined && patch.budgetDiario < 1)
    throw new ErroHttp(400, 'budgetDiario deve ser ≥ 1')
  if (patch.aquecimentoEstagio !== undefined && (patch.aquecimentoEstagio < 1 || patch.aquecimentoEstagio > 5))
    throw new ErroHttp(400, 'Estágio de aquecimento deve ser de 1 a 5.')
  if (patch.maxConversasAtivas !== undefined && patch.maxConversasAtivas < 1)
    throw new ErroHttp(400, 'maxConversasAtivas deve ser ≥ 1')
  if (patch.suporteModo !== undefined && !['auto', 'copilot'].includes(patch.suporteModo))
    throw new ErroHttp(400, 'suporteModo inválido (auto | copilot)')

  return numerosRepo.atualizarConfig(id, patch)
}

// Testa o aviso de escalonamento: manda uma mensagem de exemplo pro destino (numeroAviso ou o
// próprio número — self-send FUNCIONA). O que quebrava era o número salvo sem o DDI 55 → JID
// inválido (exists:false); normalizamos com telefoneBR antes de enviar.
export async function enviarAvisoTeste(id: string) {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)
  if (numero.statusConexao !== 'conectado')
    throw new ErroHttp(409, 'Conecte o número antes de testar o aviso.')
  const destino = telefoneBR(numero.numeroAviso || numero.telefone || '')
  if (destino.length < 10) throw new ErroHttp(400, 'Número de aviso inválido.')
  await naPonte(() =>
    wa.enviarTexto(
      numero.instanciaEvolution,
      destino,
      '🔔 Teste de aviso — Commagente. Se você recebeu isto, os avisos de escalonamento chegam neste WhatsApp.',
    ),
  )
  return { ok: true as const, destino }
}

export async function conectarNumero(id: string): Promise<QrCode> {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)
  const { instanciaEvolution: instancia } = numero

  // idempotente: cria a instância (ignora se já existe) e aponta o webhook pra nós
  try {
    await wa.criarInstancia(instancia)
  } catch {
    // instância já existe → segue direto pro connect
  }
  await naPonte(() => wa.configurarWebhook(instancia, config.webhookUrl))
  await numerosRepo.atualizarStatus(id, 'conectando')

  return naPonte(() => wa.conectar(instancia)) // { base64, codigo } — QR pra escanear
}

// DESCONECTA (logout) o chip: a sessão cai, o número FICA no sistema pra reconectar depois.
// Uso: trocar de aparelho/chip, pausar a operação daquele número.
export async function desconectarNumero(id: string) {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)
  await wa.desconectar(numero.instanciaEvolution) // best-effort na ponte
  await numerosRepo.atualizarStatus(id, 'desconectado')
  return { ok: true as const, status: 'desconectado' as const }
}

// REMOVE o número do sistema. Bloqueia se ainda houver campanhas/missões (o número é FK
// obrigatória delas) — o usuário exclui as campanhas antes. Também apaga a instância na ponte.
export async function removerNumero(id: string) {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)
  const { missoes, campanhas } = await numerosRepo.contarVinculos(id)
  if (missoes > 0 || campanhas > 0) {
    throw new ErroHttp(
      409,
      `Este número tem ${campanhas} campanha(s) e ${missoes} missão(ões). Exclua-as antes de remover o número.`,
    )
  }
  await wa.removerInstancia(numero.instanciaEvolution) // best-effort na ponte
  await numerosRepo.deletar(id)
  return { ok: true as const }
}

export async function statusNumero(id: string) {
  const numero = await numerosRepo.buscar(id)
  if (!numero) throw new ErroHttp(404, 'Número não encontrado')
  await conferirDono(numero.tenantId)

  const status = await naPonte(() => wa.statusConexao(numero.instanciaEvolution))
  await numerosRepo.atualizarStatus(id, status)
  return {
    id,
    telefone: numero.telefone,
    instancia: numero.instanciaEvolution,
    status,
  }
}
