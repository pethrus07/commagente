// ⚙️ Aplicação — métricas agregadas para o dashboard do painel.
import { config } from '../../core/config.js'
import { tenantAtual } from '../../core/contexto.js'
import { db } from '../../core/db.js'
import { estadoDaPonte } from '../../core/evolution/saude-ponte.js'
import { tetoDiarioPorEstagio } from '../fila/fila.dominio.js'
import { classificarSaude } from '../numeros/numeros.dominio.js'
import { numerosRepo } from '../numeros/numeros.repo.js'

// VIGIA (enxuto, sem canal externo): calcula na leitura os alertas operacionais que o
// dashboard mostra — número em risco de bloqueio e número parado (silêncio). É o "vigia
// por tenant" da reunião, sem depender de e-mail/push.
// CACHE (perf): o dashboard faz poll a cada 8s e o vigia roda ~3 queries/número sobre as
// tabelas grandes (missoes/mensagens). Cacheamos por tenant com TTL curto — os alertas
// mudam devagar, então servir do cache por 1min corta a maior parte da carga.
// `gravidade`: 'critico' = cliente final sem resposta ou nada sai; 'aviso' = merece atenção.
// `ir` = a tela do painel onde a pessoa resolve (o painel mostra um botão).
export interface Alerta {
  tipo: string
  mensagem: string
  gravidade: 'critico' | 'aviso'
  ir?: 'escalados' | 'numeros' | 'missoes'
}
const vigiaCache = new Map<string, { at: number; alertas: Alerta[] }>()
const VIGIA_TTL_MS = 60_000

// só para teste: o cache de 1 min esconderia o alerta recém-criado
export function limparCacheDoVigia() {
  vigiaCache.clear()
}

const ESTADOS_ATIVOS = ['na_fila', 'em_conversa', 'escalada'] as const

// CLIENTE FINAL NO SILÊNCIO: conversas ativas em que o cliente falou por último há mais de
// N minutos e nada está na fila para ele. Vale para IA e para humano (quem assumiu e esqueceu).
async function clientesSemResposta(tenantId: string) {
  const seg = config.vigiaTurnos.alertaMin * 60
  const r = await db.$queryRaw<{ n: bigint; mais_antiga: Date | null }[]>`
    SELECT COUNT(*)::bigint AS n, MIN(ult.criada_em) AS mais_antiga
    FROM missoes m
    JOIN contatos c ON c.id = m.contato_id
    LEFT JOIN campanhas ca ON ca.id = m.campanha_id
    JOIN LATERAL (
      SELECT direcao, criada_em FROM mensagens WHERE missao_id = m.id ORDER BY criada_em DESC LIMIT 1
    ) ult ON true
    WHERE m.tenant_id = ${tenantId}::uuid
      AND m.estado IN ('na_fila', 'em_conversa', 'escalada')
      AND c.opt_out = false
      AND COALESCE(ca.pausada, false) = false
      AND ult.direcao = 'in'
      AND ult.criada_em < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${seg}::int)
      AND NOT EXISTS (SELECT 1 FROM fila_envio f WHERE f.missao_id = m.id AND f.status IN ('pendente', 'enviando'))`
  return { total: Number(r[0]?.n ?? 0), maisAntiga: r[0]?.mais_antiga ?? null }
}

// Falhas das últimas 24 h em conversas que AINDA esperam um humano (some quando alguém resolve).
async function conversasComFalha(tenantId: string, tipos: string[]) {
  const desde = new Date(Date.now() - 24 * 3_600_000)
  const eventos = await db.evento.findMany({
    where: {
      tenantId,
      tipo: { in: tipos },
      criadoEm: { gte: desde },
      missao: { iaPausada: true, estado: { in: [...ESTADOS_ATIVOS] } },
    },
    distinct: ['missaoId'],
    select: { missaoId: true },
  })
  return eventos.length
}

const plural = (n: number, um: string, varios: string) => (n === 1 ? um : varios)

async function vigia(tenantId: string): Promise<Alerta[]> {
  const agora = Date.now()
  const cache = vigiaCache.get(tenantId)
  if (cache && agora - cache.at < VIGIA_TTL_MS) return cache.alertas

  const numeros = await db.numeroWhatsapp.findMany({
    where: { tenantId },
    select: { id: true, telefone: true, statusConexao: true, criadoEm: true, budgetDiario: true, enviadosHoje: true, aquecimentoEstagio: true },
  })
  const h24 = new Date(Date.now() - 24 * 3_600_000)
  const alertas: Alerta[] = []

  // ── o que deixa o cliente final sem resposta vem PRIMEIRO ──
  const [semResposta, naoSairam, iaFalhou] = await Promise.all([
    clientesSemResposta(tenantId),
    conversasComFalha(tenantId, ['envio_esgotado', 'envio_abandonado', 'entrega_falhou', 'erro_enfileirar']),
    conversasComFalha(tenantId, ['erro_ia', 'sem_resposta_ia', 'audio_nao_transcrito']),
  ])
  if (semResposta.total > 0) {
    const min = semResposta.maisAntiga ? Math.floor((Date.now() - semResposta.maisAntiga.getTime()) / 60_000) : 0
    alertas.push({
      tipo: 'sem_resposta',
      gravidade: 'critico',
      ir: 'missoes',
      mensagem: `${semResposta.total} ${plural(semResposta.total, 'cliente esperando', 'clientes esperando')} resposta. O mais antigo espera há ${min} min.`,
    })
  }
  if (naoSairam > 0) {
    alertas.push({
      tipo: 'falha_envio',
      gravidade: 'critico',
      ir: 'escalados',
      mensagem: `${naoSairam} ${plural(naoSairam, 'resposta não saiu', 'respostas não saíram')} pelo WhatsApp nas últimas 24 h. ${plural(naoSairam, 'A conversa está', 'As conversas estão')} esperando você.`,
    })
  }
  if (iaFalhou > 0) {
    alertas.push({
      tipo: 'falha_ia',
      gravidade: 'critico',
      ir: 'escalados',
      mensagem: `A IA não conseguiu responder em ${iaFalhou} ${plural(iaFalhou, 'conversa', 'conversas')} nas últimas 24 h. ${plural(iaFalhou, 'Ela foi passada', 'Elas foram passadas')} para você.`,
    })
  }
  const ponte = estadoDaPonte()
  if (ponte.fora && numeros.length > 0) {
    alertas.push({
      tipo: 'whatsapp_fora',
      gravidade: 'critico',
      ir: 'numeros',
      mensagem: `Sem comunicação com o WhatsApp há ${ponte.haMin} min. As mensagens ficam guardadas e saem quando a conexão voltar.`,
    })
  }
  for (const n of numeros) {
    // CHIP CAÍDO (backstop do reconciliador): número que opera (tem missões) mas está
    // desconectado → nada entra nem sai. Alerta forte no dashboard.
    if (n.statusConexao !== 'conectado') {
      const temMissoes = await db.missao.count({ where: { numeroId: n.id } })
      if (temMissoes > 0) {
        alertas.push({
          tipo: 'chip_caido',
          gravidade: 'critico',
          ir: 'numeros',
          mensagem: `Número +${n.telefone} DESCONECTADO — reconecte o WhatsApp (Números → QR). Nada entra nem sai enquanto isso.`,
        })
      }
      continue // desconectado → não faz sentido checar saúde/silêncio
    }
    // AQUECIMENTO: atingiu o teto diário e há aberturas SEGURADAS na fila (o usuário não sabe por
    // que "não começou"). Só alerta se de fato existir opener 'novo' pendente pra este número.
    const tetoEfetivo = Math.min(n.budgetDiario, tetoDiarioPorEstagio(n.aquecimentoEstagio))
    if (n.enviadosHoje >= tetoEfetivo) {
      const seguradas = await db.filaEnvio.count({
        where: {
          tenantId,
          status: 'pendente',
          AND: [{ payload: { path: ['numeroId'], equals: n.id } }, { payload: { path: ['tipo'], equals: 'novo' } }],
        },
      })
      if (seguradas > 0) {
        alertas.push({
          tipo: 'aquecimento',
          gravidade: 'aviso',
          ir: 'numeros',
          mensagem: `Número +${n.telefone}: limite diário do aquecimento atingido (${tetoEfetivo}). ${seguradas} abertura(s) seguradas — saem quando o dia virar, ou suba o estágio em Números.`,
        })
      }
    }
    // saúde: taxa de resposta baixa → risco de bloqueio (iniciações já ficam pausadas)
    const { base, naoRespondidas } = await numerosRepo.saude(n.id)
    const s = classificarSaude(base, naoRespondidas)
    if (s.status === 'risco') {
      alertas.push({
        tipo: 'saude',
        gravidade: 'aviso',
        ir: 'numeros',
        mensagem: `Número +${n.telefone} com taxa de resposta baixa (${Math.round((s.replyRate ?? 0) * 100)}%) — novas iniciações pausadas p/ evitar bloqueio.`,
      })
    }
    // silêncio: conectado, criado há +24h, sem NENHUMA saída nas últimas 24h.
    // Só alerta número OPERADO pela IA (tem missões) — evita falso "silêncio" num número
    // usado só p/ envios manuais/avisos, que legitimamente não abre conversas.
    if (n.statusConexao === 'conectado' && n.criadoEm < h24) {
      const [saidas, temMissoes] = await Promise.all([
        db.mensagem.count({
          where: { tenantId, direcao: 'out', criadaEm: { gte: h24 }, missao: { numeroId: n.id } },
        }),
        db.missao.count({ where: { numeroId: n.id } }),
      ])
      if (saidas === 0 && temMissoes > 0) {
        alertas.push({
          tipo: 'silencio',
          gravidade: 'aviso',
          ir: 'numeros',
          mensagem: `Número +${n.telefone} conectado, mas sem nenhuma mensagem enviada nas últimas 24h.`,
        })
      }
    }
  }
  vigiaCache.set(tenantId, { at: agora, alertas })
  return alertas
}

export async function obterStats() {
  const tenantId = await tenantAtual()
  const inicioHoje = new Date()
  inicioHoje.setHours(0, 0, 0, 0)

  const [grupos, gruposTipo, totalNumeros, conectados, mensagensHoje, totalContatos] =
    await Promise.all([
      db.missao.groupBy({
        by: ['estado'],
        where: { tenantId },
        _count: { _all: true },
      }),
      db.missao.groupBy({
        by: ['tipo'],
        where: { tenantId },
        _count: { _all: true },
      }),
      db.numeroWhatsapp.count({ where: { tenantId } }),
      db.numeroWhatsapp.count({
        where: { tenantId, statusConexao: 'conectado' },
      }),
      db.mensagem.count({
        where: { tenantId, criadaEm: { gte: inicioHoje } },
      }),
      db.contato.count({ where: { tenantId } }),
    ])

  const missoesPorEstado: Record<string, number> = {}
  let totalMissoes = 0
  for (const g of grupos) {
    missoesPorEstado[g.estado] = g._count._all
    totalMissoes += g._count._all
  }

  const missoesPorTipo: Record<string, number> = {}
  for (const g of gruposTipo) missoesPorTipo[g.tipo] = g._count._all

  // placar por missão (o "resultado" do agente)
  const cumpridas = missoesPorEstado.concluida ?? 0
  const perdidas = (missoesPorEstado.descartada ?? 0) + (missoesPorEstado.sem_resposta ?? 0)
  const ativas =
    (missoesPorEstado.na_fila ?? 0) +
    (missoesPorEstado.em_conversa ?? 0) +
    (missoesPorEstado.escalada ?? 0)
  const fechadas = cumpridas + perdidas
  const placar = {
    cumpridas,
    perdidas,
    ativas,
    taxaConclusao: fechadas > 0 ? cumpridas / fechadas : null,
  }

  return {
    missoesPorEstado,
    missoesPorTipo,
    placar,
    totalMissoes,
    totalContatos,
    numeros: { total: totalNumeros, conectados },
    mensagensHoje,
    alertas: await vigia(tenantId),
  }
}

// dia "YYYY-MM-DD" no fuso configurado
function diaKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: config.tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

// Histórico: séries por dia (últimos N dias) para os gráficos do dashboard.
export async function obterHistorico(dias = 14) {
  const tenantId = await tenantAtual()
  const inicio = new Date(Date.now() - dias * 86_400_000)

  const [missoes, mensagens, eventos, concluidas] = await Promise.all([
    db.missao.findMany({
      where: { tenantId, criadoEm: { gte: inicio } },
      select: { criadoEm: true },
    }),
    db.mensagem.findMany({
      where: { tenantId, criadaEm: { gte: inicio } },
      select: { criadaEm: true },
    }),
    db.evento.findMany({
      where: { tenantId, criadoEm: { gte: inicio }, tipo: { in: ['escalada', 'turno_ia'] } },
      select: { criadoEm: true, tipo: true },
    }),
    db.missao.findMany({
      where: { tenantId, concluidaEm: { gte: inicio } },
      select: { concluidaEm: true },
    }),
  ])

  // esqueleto dos últimos N dias (em ordem)
  const base = new Map<
    string,
    { data: string; missoes: number; mensagens: number; turnos: number; escaladas: number; concluidas: number }
  >()
  for (let i = dias - 1; i >= 0; i--) {
    const k = diaKey(new Date(Date.now() - i * 86_400_000))
    base.set(k, { data: k, missoes: 0, mensagens: 0, turnos: 0, escaladas: 0, concluidas: 0 })
  }
  const bump = (k: string, campo: 'missoes' | 'mensagens' | 'turnos' | 'escaladas' | 'concluidas') => {
    const dia = base.get(k)
    if (dia) dia[campo]++
  }

  for (const m of missoes) bump(diaKey(m.criadoEm), 'missoes')
  for (const m of mensagens) bump(diaKey(m.criadaEm), 'mensagens')
  for (const e of eventos) bump(diaKey(e.criadoEm), e.tipo === 'escalada' ? 'escaladas' : 'turnos')
  for (const c of concluidas) if (c.concluidaEm) bump(diaKey(c.concluidaEm), 'concluidas')

  return { dias: [...base.values()] }
}
