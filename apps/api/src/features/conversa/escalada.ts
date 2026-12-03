// ⚙️ Aplicação — ESCALADA POR FALHA: o caminho único para "a máquina não conseguiu, um humano
// precisa ver". Usado quando a IA falha, quando a resposta não sai (fila esgotada, chip fora
// há tempo demais), quando o áudio não transcreve e quando o vigia desiste de um turno.
// Regra: o cliente final nunca fica no silêncio sem que isso apareça no painel e no registro.
// Faz três coisas, sempre: pausa a IA com o motivo (e põe em Escalados quando a máquina de
// estados permite), grava um evento e avisa o operador no WhatsApp (se ele ligou o aviso).
import type { Prisma } from '@prisma/client'
import { db } from '../../core/db.js'
import { whatsapp } from '../../core/evolution/index.js'
import { telefoneBR } from '../../core/telefone.js'
import { podeTransicionar } from '../missoes/missao.dominio.js'

// Anti-rajada do aviso: numa queda da IA, TODAS as missões ativas escalam de uma vez → seria
// uma rajada de mensagens direto no chip (fora da fila anti-ban). Um aviso por janela por
// instância; o operador vê tudo em Escalados (a fonte da verdade).
const ultimoAvisoPorInstancia = new Map<string, number>()
const JANELA_AVISO_MS = 20_000

interface MissaoParaAviso {
  id: string
  tenantId: string
  numero: { avisarEscalonamento: boolean; numeroAviso: string | null; telefone: string; instanciaEvolution: string }
  contato: { nome: string | null; telefone: string }
}

// Avisa o operador no WhatsApp quando uma conversa escala. Best-effort: NUNCA derruba quem chamou.
// Destino = numeroAviso configurado, senão o próprio número. Normaliza com o DDI 55 (telefoneBR):
// sem o 55 o JID fica inválido e o aviso não sai.
export async function avisarEscalonamento(missao: MissaoParaAviso, motivo?: string | null) {
  const n = missao.numero
  if (!n?.avisarEscalonamento) return
  const destino = telefoneBR(n.numeroAviso || n.telefone || '')
  if (destino.length < 10) return
  const agora = Date.now()
  if (agora - (ultimoAvisoPorInstancia.get(n.instanciaEvolution) ?? 0) < JANELA_AVISO_MS) return
  ultimoAvisoPorInstancia.set(n.instanciaEvolution, agora)
  const quem = missao.contato?.nome
    ? `${missao.contato.nome} (+${missao.contato.telefone})`
    : `+${missao.contato?.telefone ?? '?'}`
  try {
    await whatsapp.enviarTexto(
      n.instanciaEvolution,
      destino,
      `🔔 Conversa escalada — ${quem} precisa de você.\nMotivo: ${motivo || 'atendimento humano'}.\nAbra o painel pra assumir.`,
    )
    await db.evento.create({
      data: { tenantId: missao.tenantId, missaoId: missao.id, tipo: 'aviso_escalonamento', dados: { destino } },
    })
  } catch (e) {
    console.error('[aviso-escalonamento] falhou (ignorado):', (e as Error)?.message)
  }
}

// Tipos de evento de falha. O painel transforma os recentes em alerta (features/stats).
export type TipoFalha =
  | 'erro_ia' // o provedor de IA falhou (depois da nova tentativa)
  | 'erro_enfileirar' // a IA respondeu, mas não deu para pôr na fila
  | 'envio_esgotado' // a fila tentou enviar todas as vezes e não saiu
  | 'envio_abandonado' // o WhatsApp do número ficou fora tempo demais
  | 'entrega_falhou' // o WhatsApp aceitou e não entregou, mesmo reenviando
  | 'audio_nao_transcrito' // o cliente mandou áudio e não deu para transcrever
  | 'sem_resposta_ia' // o vigia reagendou o turno e a IA continuou sem responder

export async function escalarPorFalha(
  missaoId: string,
  tipo: TipoFalha,
  motivo: string,
  dados: Prisma.InputJsonObject = {},
): Promise<boolean> {
  const missao = await db.missao.findUnique({
    where: { id: missaoId },
    select: {
      id: true,
      tenantId: true,
      estado: true,
      numero: { select: { avisarEscalonamento: true, numeroAviso: true, telefone: true, instanciaEvolution: true } },
      contato: { select: { nome: true, telefone: true } },
    },
  })
  if (!missao) return false
  const emEscalados = podeTransicionar(missao.estado, 'escalada')
  await db.missao.update({
    where: { id: missaoId },
    data: { iaPausada: true, motivoEscala: motivo, ...(emEscalados ? { estado: 'escalada' } : {}) },
  })
  await db.evento.create({
    data: { tenantId: missao.tenantId, missaoId, tipo, dados: { ...dados, motivo } },
  })
  await avisarEscalonamento(missao, motivo)
  return true
}

// só para teste
export function limparJanelaDeAviso() {
  ultimoAvisoPorInstancia.clear()
}
