/**
 * A primeira tela: o estado da operação em um olhar — placar das missões, pipeline por estado,
 * mensagens por dia e os ALERTAS do vigia (chip em risco de bloqueio, número parado). O bloco
 * "Comece por aqui" existe para a conta nova não abrir vazia e sem rumo.
 */
import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Dna,
  LifeBuoy,
  MessageSquare,
  Smartphone,
  Sparkles,
  Target,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react'
import type { Page } from '../components/Sidebar'
import { api } from '../lib/api'
import { TIPO_INFO } from '../lib/estados'
import type { EstadoMissao, Historico, Stats, TipoMissao } from '../lib/types'
import { Aviso, Button, Card, Carregando, ErroAoCarregar, ESTADO_INFO, cn } from '../lib/ui'

const ORDEM: EstadoMissao[] = [
  'configurada',
  'na_fila',
  'em_conversa',
  'escalada',
  'concluida',
  'descartada',
  'sem_resposta',
  'arquivada',
]

function Kpi({
  icon: Icon,
  cor,
  label,
  valor,
  sub,
}: {
  icon: typeof Activity
  cor: string
  label: string
  valor: string | number
  sub?: string
}) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">{label}</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-content tabular-nums sm:mt-2 sm:text-3xl">{valor}</p>
          {sub && <p className="mt-1 text-xs text-muted">{sub}</p>}
        </div>
        {/* no celular o ícone sai: dois cartões por linha, o número é o que importa */}
        <div className={cn('hidden h-11 w-11 shrink-0 place-items-center rounded-xl sm:grid', cor)} aria-hidden>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </Card>
  )
}

const rotulo = (d: string) => {
  const [, m, dd] = d.split('-')
  return `${dd}/${m}`
}

function Atividade({ hist }: { hist: Historico }) {
  const dias = hist.dias
  const max = Math.max(1, ...dias.map((d) => d.mensagens))
  const tot = dias.reduce(
    (a, d) => ({
      mensagens: a.mensagens + d.mensagens,
      missoes: a.missoes + d.missoes,
      concluidas: a.concluidas + d.concluidas,
      escaladas: a.escaladas + d.escaladas,
    }),
    { mensagens: 0, missoes: 0, concluidas: 0, escaladas: 0 },
  )

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Activity className="h-4 w-4 text-subtle" />
        <h2 className="text-sm font-semibold text-content">Atividade nos últimos {dias.length} dias</h2>
      </div>
      <p className="mb-5 text-xs text-subtle">Mensagens por dia (enviadas + recebidas).</p>

      {tot.mensagens === 0 && tot.missoes === 0 ? (
        <div className="grid h-32 place-items-center rounded-xl border border-dashed border-line text-center">
          <p className="px-4 text-sm text-subtle">Sem atividade ainda. Assim que a IA começar a conversar, o movimento dos últimos {dias.length} dias aparece aqui.</p>
        </div>
      ) : (
        <>
      <div className="flex h-32 items-end gap-1" role="img" aria-label={`Mensagens por dia nos últimos ${dias.length} dias. Total: ${tot.mensagens}.`}>
        {dias.map((d) => {
          const h = Math.round((d.mensagens / max) * 100)
          return (
            <div
              key={d.data}
              className="group relative flex h-full flex-1 flex-col justify-end"
              title={`${rotulo(d.data)} · ${d.mensagens} msgs · ${d.missoes} missões · ${d.concluidas} concluídas`}
            >
              <div
                className="rounded-t bg-indigo-500/70 transition-all group-hover:bg-indigo-400"
                style={{ height: `${Math.max(h, 3)}%` }}
              />
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-subtle">
        <span>{rotulo(dias[0]?.data ?? '')}</span>
        <span>{rotulo(dias[dias.length - 1]?.data ?? '')}</span>
      </div>
        </>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniTot icon={MessageSquare} cor="text-sky-600 dark:text-sky-400" n={tot.mensagens} label="mensagens" />
        <MiniTot icon={Target} cor="text-indigo-600 dark:text-indigo-400" n={tot.missoes} label="missões novas" />
        <MiniTot icon={CheckCircle2} cor="text-emerald-600 dark:text-emerald-400" n={tot.concluidas} label="concluídas" />
        <MiniTot icon={LifeBuoy} cor="text-orange-600 dark:text-orange-400" n={tot.escaladas} label="escaladas" />
      </div>
    </Card>
  )
}

function MiniTot({ icon: Icon, cor, n, label }: { icon: typeof Activity; cor: string; n: number; label: string }) {
  return (
    <div className="rounded-xl bg-surface2 p-3">
      <div className="flex items-center gap-1.5">
        <Icon className={cn('h-3.5 w-3.5', cor)} />
        <span className="text-lg font-semibold tabular-nums text-content">{n}</span>
      </div>
      <p className="mt-0.5 text-xs text-subtle">{label}</p>
    </div>
  )
}

// Passos guiados do primeiro uso: fica à vista até o WhatsApp estar conectado e existir a
// primeira missão. Cada passo mostra se já foi feito, então a pessoa sabe onde parou.
function ComecePorAqui({ onIr, stats }: { onIr: (p: Page) => void; stats: Stats }) {
  const passos: { icon: typeof Smartphone; titulo: string; texto: string; page: Page; feito?: boolean }[] = [
    { icon: Smartphone, titulo: 'Conecte o seu WhatsApp', texto: 'É só ler um código com o celular, como no WhatsApp Web.', page: 'numeros', feito: stats.numeros.conectados > 0 },
    { icon: Dna, titulo: 'Conte sobre a sua empresa', texto: 'O que a IA pode afirmar: preços, prazos, endereço, horário.', page: 'dna' },
    { icon: Target, titulo: 'Crie a primeira missão', texto: 'Escolha um objetivo e a IA começa a conversa.', page: 'missoes', feito: stats.totalMissoes > 0 },
  ]
  return (
    <Card className="border-indigo-500/30 bg-indigo-500/[0.06] p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-300" aria-hidden />
        <h2 className="text-sm font-semibold text-content">Comece por aqui</h2>
        <span className="text-xs text-muted">3 passos para a IA começar a atender</span>
      </div>
      <ol className="grid gap-3 sm:grid-cols-3">
        {passos.map((p, i) => (
          <li key={p.page}>
            <button
              onClick={() => onIr(p.page)}
              className="group flex h-full w-full flex-col rounded-xl border border-line bg-surface p-4 text-left transition hover:border-indigo-500/50"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className={cn('grid h-8 w-8 place-items-center rounded-lg', p.feito ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300')} aria-hidden>
                  {p.feito ? <CheckCircle2 className="h-4 w-4" /> : <p.icon className="h-4 w-4" />}
                </span>
                <span className="text-xs font-medium text-muted">{p.feito ? 'feito' : `passo ${i + 1}`}</span>
              </div>
              <p className="text-sm font-medium text-content">{p.titulo}</p>
              <p className="mt-1 text-xs leading-snug text-muted">{p.texto}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-700 group-hover:gap-1.5 dark:text-indigo-300">
                {p.feito ? 'Ver' : 'Fazer agora'} <ArrowRight className="h-3 w-3" aria-hidden />
              </span>
            </button>
          </li>
        ))}
      </ol>
    </Card>
  )
}

export function Dashboard({ onIr }: { onIr: (p: Page) => void }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [hist, setHist] = useState<Historico | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    const carregar = async () => {
      try {
        const [s, h] = await Promise.all([api.stats(), api.historico(14)])
        if (vivo) {
          setStats(s)
          setHist(h)
          setErro(null)
        }
      } catch (e) {
        // erro numa atualização de fundo não vira aviso a cada 8 s: a tela mostra o estado
        if (vivo) setErro((e as Error).message)
      } finally {
        if (vivo) setCarregando(false)
      }
    }
    carregar()
    const t = setInterval(carregar, 8000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [])

  if (carregando && !stats) return <Carregando texto="Carregando o seu atendimento…" />
  if (!stats) return <ErroAoCarregar mensagem={erro ?? 'Tente de novo em instantes.'} onTentar={() => window.location.reload()} />

  const ativas =
    (stats.missoesPorEstado.em_conversa ?? 0) +
    (stats.missoesPorEstado.na_fila ?? 0) +
    (stats.missoesPorEstado.escalada ?? 0)
  const maxEstado = Math.max(1, ...Object.values(stats.missoesPorEstado))
  // primeiro uso: enquanto não há WhatsApp conectado ou não existe missão, o caminho guiado fica à vista
  const primeiroAcesso = stats.numeros.conectados === 0 || stats.totalMissoes === 0

  return (
    <div className="space-y-6">
      {erro && <Aviso tom="alerta">Não consegui atualizar agora. Os números abaixo podem estar atrasados.</Aviso>}
      {primeiroAcesso && <ComecePorAqui onIr={onIr} stats={stats} />}
      {/* os críticos já estão no topo de todas as telas; aqui ficam os avisos comuns */}
      {stats.alertas?.filter((a) => a.gravidade !== 'critico').map((a) => (
        <Aviso
          key={a.tipo + a.mensagem}
          tom="alerta"
          acao={a.ir && <Button variant="ghost" onClick={() => onIr(a.ir as Page)}>Ver <ArrowRight className="h-4 w-4" /></Button>}
        >
          {a.mensagem}
        </Aviso>
      ))}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Kpi icon={Activity} cor="bg-indigo-500/15 text-indigo-500 dark:text-indigo-300" label="Missões ativas" valor={ativas} sub={`${stats.totalMissoes} no total`} />
        <Kpi icon={Smartphone} cor="bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" label="WhatsApp" valor={`${stats.numeros.conectados}/${stats.numeros.total}`} sub="números conectados" />
        <Kpi icon={MessageSquare} cor="bg-sky-500/15 text-sky-600 dark:text-sky-300" label="Mensagens hoje" valor={stats.mensagensHoje} sub="enviadas e recebidas" />
        <Kpi icon={Users} cor="bg-violet-500/15 text-violet-600 dark:text-violet-300" label="Contatos" valor={stats.totalContatos} sub="na sua base" />
      </div>

      <Card className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <Trophy className="h-4 w-4 text-subtle" />
          <h2 className="text-sm font-semibold text-content">Placar das missões</h2>
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <div>
            <p className="text-4xl font-bold tracking-tight text-content tabular-nums">
              {stats.placar.taxaConclusao != null ? `${Math.round(stats.placar.taxaConclusao * 100)}%` : '—'}
            </p>
            <p className="mt-0.5 text-xs text-subtle">taxa de conclusão</p>
          </div>
          <div className="grid flex-1 grid-cols-3 gap-3">
            <MiniTot icon={CheckCircle2} cor="text-emerald-600 dark:text-emerald-400" n={stats.placar.cumpridas} label="cumpridas" />
            <MiniTot icon={Activity} cor="text-indigo-600 dark:text-indigo-400" n={stats.placar.ativas} label="ativas" />
            <MiniTot icon={XCircle} cor="text-rose-600 dark:text-rose-400" n={stats.placar.perdidas} label="perdidas" />
          </div>
        </div>
        {Object.keys(stats.missoesPorTipo).length > 0 && (
          <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
            {(Object.entries(stats.missoesPorTipo) as [TipoMissao, number][]).map(([t, n]) => (
              <span key={t} className="rounded-full bg-surface2 px-3 py-1 text-xs text-muted">
                {TIPO_INFO[t]?.emoji} {TIPO_INFO[t]?.label ?? t}: <span className="font-semibold text-content tabular-nums">{n}</span>
              </span>
            ))}
          </div>
        )}
      </Card>

      {hist && <Atividade hist={hist} />}

      <Card className="p-6">
        <div className="mb-5 flex items-center gap-2">
          <Target className="h-4 w-4 text-subtle" />
          <h2 className="text-sm font-semibold text-content">Missões por situação</h2>
        </div>
        {stats.totalMissoes === 0 ? (
          <p className="py-6 text-center text-sm text-muted">Nenhuma missão ainda. Crie a primeira em Missões.</p>
        ) : (
          <div className="space-y-3">
            {ORDEM.filter((e) => (stats.missoesPorEstado[e] ?? 0) > 0).map((e) => {
              const n = stats.missoesPorEstado[e] ?? 0
              const info = ESTADO_INFO[e]
              return (
                <div key={e} className="flex items-center gap-3">
                  <span className="w-28 shrink-0 text-xs text-muted">{info.label}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface2">
                    <div className={cn('h-full rounded-full', info.dot)} style={{ width: `${(n / maxEstado) * 100}%` }} />
                  </div>
                  <span className="w-8 shrink-0 text-right text-sm font-medium tabular-nums text-content">{n}</span>
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}
