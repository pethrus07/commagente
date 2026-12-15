// ⚙️ Worker — VIGIA DE TURNOS: procura cliente esperando resposta da IA e não deixa esquecido.
// O turno é agendado por um timer em MEMÓRIA (conversa.caso-uso). Se a API reinicia, cai, ou o
// processamento do webhook falha depois de gravar a mensagem, o timer some e ninguém responde
// (medido em 29/11: 70 s depois do reinício, 0 respostas, 0 alertas). Este vigia olha o BANCO,
// que é a verdade: missão ativa, IA no comando, última mensagem é do cliente, nada na fila.
//  - 1ª e 2ª vez que encontra a mesma mensagem parada: reagenda o turno e registra;
//  - 3ª vez: desiste da IA e ESCALA para um humano (com alerta), em vez de tentar para sempre.
// Roda no boot (cobre o reinício) e depois a cada 30 s.
import { Prisma } from '@prisma/client'
import { config } from '../../core/config.js'
import { db } from '../../core/db.js'
import { bater, declararWorker } from '../../core/saude.js'
import { agendarTurno, turnoEmCurso } from './conversa.caso-uso.js'
import { escalarPorFalha } from './escalada.js'

const MAX_RECUPERACOES = 2

interface Parada {
  id: string
  tenant_id: string
  mensagem_id: string
  desde: Date
}

// Conversas em que o cliente falou por último, a IA está no comando e nada está a caminho.
// Fora: IA pausada (humano no controle), campanha pausada, contato em opt-out, co-pilot que já
// tem rascunho (aguardando gente, não máquina) e missão com item pendente na fila.
// Datas: as colunas são `timestamp` em UTC (padrão do Prisma). A comparação é feita no banco
// contra `now()` em UTC, para não depender do fuso da sessão nem do processo.
export function clientesEsperandoIa(esperaSeg: number) {
  return db.$queryRaw<Parada[]>(Prisma.sql`
    SELECT m.id, m.tenant_id, ult.id AS mensagem_id, ult.criada_em AS desde
    FROM missoes m
    JOIN contatos c ON c.id = m.contato_id
    LEFT JOIN campanhas ca ON ca.id = m.campanha_id
    JOIN LATERAL (
      SELECT id, direcao, criada_em FROM mensagens
      WHERE missao_id = m.id ORDER BY criada_em DESC LIMIT 1
    ) ult ON true
    WHERE m.estado IN ('em_conversa', 'na_fila')
      AND m.ia_pausada = false
      AND m.rascunho IS NULL
      AND c.opt_out = false
      AND COALESCE(ca.pausada, false) = false
      AND ult.direcao = 'in'
      AND ult.criada_em < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${esperaSeg}::int)
      AND NOT EXISTS (
        SELECT 1 FROM fila_envio f WHERE f.missao_id = m.id AND f.status IN ('pendente', 'enviando')
      )
      AND NOT (
        m.modo = 'copilot' AND EXISTS (
          SELECT 1 FROM eventos e WHERE e.missao_id = m.id AND e.tipo = 'rascunho' AND e.criado_em >= ult.criada_em
        )
      )
    ORDER BY ult.criada_em ASC
    LIMIT 200`)
}

export async function recuperarTurnosPendentes() {
  const paradas = await clientesEsperandoIa(config.vigiaTurnos.esperaSeg)
  let reagendados = 0
  let escalados = 0
  for (const p of paradas) {
    if (turnoEmCurso(p.id)) continue // já há timer ou turno rodando: está andando
    const tentativas = await db.evento.count({
      where: { missaoId: p.id, tipo: 'turno_recuperado', dados: { path: ['mensagemId'], equals: p.mensagem_id } },
    })
    if (tentativas >= MAX_RECUPERACOES) {
      await escalarPorFalha(
        p.id,
        'sem_resposta_ia',
        'O cliente ficou sem resposta: a IA não respondeu mesmo depois de novas tentativas. Responda manualmente.',
        { mensagemId: p.mensagem_id, esperandoDesde: p.desde.toISOString() },
      )
      escalados++
      continue
    }
    await db.evento.create({
      data: {
        tenantId: p.tenant_id,
        missaoId: p.id,
        tipo: 'turno_recuperado',
        dados: { mensagemId: p.mensagem_id, esperandoDesde: p.desde.toISOString(), tentativa: tentativas + 1 },
      },
    })
    agendarTurno(p.id, 0)
    reagendados++
  }
  if (reagendados || escalados) {
    console.log(`[vigia-turnos] ${reagendados} turno(s) reagendado(s), ${escalados} conversa(s) escalada(s)`)
  }
  return { reagendados, escalados }
}

let rodando = false
async function volta() {
  if (rodando) return
  rodando = true
  try {
    await recuperarTurnosPendentes()
  } finally {
    rodando = false
    bater('vigia-turnos')
  }
}

export function iniciarVigiaDeTurnos(intervaloMs = 30_000) {
  declararWorker('vigia-turnos', intervaloMs * 6)
  // no boot: pega quem escreveu logo antes do reinício (espera curta para o app assentar)
  setTimeout(() => volta().catch((e) => console.error('[vigia-turnos] volta inicial falhou:', e)), 3_000)
  setInterval(() => {
    volta().catch((e) => console.error('[vigia-turnos] volta falhou (ignorado):', e))
  }, intervaloMs)
}
