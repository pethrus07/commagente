/**
 * A saúde do atendimento, à vista em TODAS as telas (não só no Início):
 *  - EstadoDoWhatsApp: o selo no topo que diz se o WhatsApp está conectado;
 *  - AlertasGlobais: a faixa que aparece quando tem cliente sem resposta, mensagem que não saiu
 *    ou WhatsApp fora do ar. Cada alerta leva um botão para a tela onde se resolve.
 * Os dois leem o mesmo `stats` que o App busca a cada 10 s.
 */
import { AlertTriangle, ArrowRight, Smartphone } from 'lucide-react'
import type { Page } from './Sidebar'
import type { Alerta, Stats } from '../lib/types'
import { cn } from '../lib/ui'

export function EstadoDoWhatsApp({ stats, onIr }: { stats: Stats | null; onIr: () => void }) {
  // enquanto não chega a primeira leitura, o selo ocupa o mesmo espaço (não empurra o topo)
  if (!stats) return <span className="h-11 w-28 rounded-full bg-surface2" aria-hidden />
  const { total, conectados } = stats.numeros
  const estado =
    total === 0
      ? { tom: 'alerta', curto: 'Conectar', longo: 'Conecte o WhatsApp' }
      : conectados === 0
        ? { tom: 'erro', curto: 'Fora do ar', longo: 'WhatsApp desconectado' }
        : conectados < total
          ? { tom: 'alerta', curto: `${conectados} de ${total}`, longo: `${conectados} de ${total} números conectados` }
          : { tom: 'ok', curto: 'Conectado', longo: total === 1 ? 'WhatsApp conectado' : `${total} números conectados` }
  const cores = {
    ok: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
    alerta: 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
    erro: 'border-rose-600/40 bg-rose-500/10 text-rose-800 dark:text-rose-200',
  }[estado.tom as 'ok' | 'alerta' | 'erro']
  const ponto = { ok: 'bg-emerald-500', alerta: 'bg-amber-500', erro: 'bg-rose-500' }[estado.tom as 'ok' | 'alerta' | 'erro']
  return (
    <button
      onClick={onIr}
      aria-label={`${estado.longo}. Abrir a tela do WhatsApp.`}
      className={cn('inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-xs font-medium transition hover:brightness-110', cores)}
    >
      <Smartphone className="h-4 w-4" aria-hidden />
      <span className={cn('h-2 w-2 rounded-full', ponto, estado.tom !== 'ok' && 'animate-pulse-dot')} aria-hidden />
      <span className="sm:hidden">{estado.curto}</span>
      <span className="hidden sm:inline">{estado.longo}</span>
    </button>
  )
}

const ROTULO_DO_DESTINO: Record<NonNullable<Alerta['ir']>, string> = {
  escalados: 'Ver conversas',
  numeros: 'Ver WhatsApp',
  missoes: 'Ver missões',
}

export function AlertasGlobais({ stats, paginaAtual, onIr }: { stats: Stats | null; paginaAtual: Page; onIr: (p: Page) => void }) {
  // só o que é crítico sobe para o topo de todas as telas; os avisos comuns ficam no Início
  const criticos = (stats?.alertas ?? []).filter((a) => a.gravidade === 'critico')
  if (criticos.length === 0) return null
  return (
    <div role="alert" className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 md:px-8">
      <ul className="space-y-1">
        {criticos.slice(0, 3).map((a) => (
          <li key={a.tipo} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-rose-900 dark:text-rose-100">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{a.mensagem}</span>
            {a.ir && a.ir !== paginaAtual && (
              <button onClick={() => onIr(a.ir as Page)} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 font-medium underline underline-offset-2 hover:no-underline">
                {ROTULO_DO_DESTINO[a.ir]} <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {criticos.length > 3 && <p className="mt-1 text-xs text-rose-900 dark:text-rose-100">E mais {criticos.length - 3}. Veja todos no Início.</p>}
    </div>
  )
}
