/**
 * As primitivas visuais do painel (botão, cartão, selo, vazio, spinner) e os TOKENS por estado
 * de missão e de conexão. Um lugar só para cor e rótulo de estado: se "escalada" mudar de cor,
 * muda aqui e reflete no board, no detalhe e no inbox de uma vez.
 */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, X, XCircle } from 'lucide-react'
import type { EstadoMissao, StatusConexao } from './types'

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

// ─── tokens por estado da missão ─────────────────────────────
export const ESTADO_INFO: Record<
  EstadoMissao,
  { label: string; badge: string; dot: string }
> = {
  configurada: { label: 'Configurada', badge: 'bg-slate-500/15 text-slate-600 ring-slate-500/30 dark:text-slate-300', dot: 'bg-slate-400' },
  na_fila: { label: 'Na fila', badge: 'bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300', dot: 'bg-amber-400' },
  em_conversa: { label: 'Em conversa', badge: 'bg-indigo-500/15 text-indigo-700 ring-indigo-500/30 dark:text-indigo-300', dot: 'bg-indigo-400' },
  concluida: { label: 'Concluída', badge: 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300', dot: 'bg-emerald-400' },
  descartada: { label: 'Descartada', badge: 'bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300', dot: 'bg-rose-400' },
  escalada: { label: 'Escalada', badge: 'bg-orange-500/15 text-orange-700 ring-orange-500/30 dark:text-orange-300', dot: 'bg-orange-400' },
  sem_resposta: { label: 'Sem resposta', badge: 'bg-zinc-500/15 text-zinc-600 ring-zinc-500/30 dark:text-zinc-300', dot: 'bg-zinc-400' },
  arquivada: { label: 'Arquivada', badge: 'bg-neutral-500/15 text-neutral-600 ring-neutral-500/30 dark:text-neutral-400', dot: 'bg-neutral-500' },
}

export const CONEXAO_INFO: Record<
  StatusConexao,
  { label: string; badge: string; dot: string; pulse: boolean }
> = {
  conectado: { label: 'Conectado', badge: 'bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300', dot: 'bg-emerald-400', pulse: false },
  conectando: { label: 'Conectando', badge: 'bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300', dot: 'bg-amber-400', pulse: true },
  desconectado: { label: 'Desconectado', badge: 'bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300', dot: 'bg-rose-400', pulse: false },
}

// ─── componentes ─────────────────────────────────────────────
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border border-line bg-surface', className)}>
      {children}
    </div>
  )
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset', className)}>
      {children}
    </span>
  )
}

export function Dot({ className, pulse }: { className?: string; pulse?: boolean }) {
  return <span className={cn('h-1.5 w-1.5 rounded-full', className, pulse && 'animate-pulse-dot')} />
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'subtle'
  loading?: boolean
}
export function Button({ variant = 'primary', loading, children, className, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: 'bg-accent text-white hover:bg-accent-hover shadow-lg shadow-indigo-500/20',
    danger: 'bg-rose-600 text-white hover:bg-rose-700',
    ghost: 'bg-surface2 text-content hover:brightness-110 ring-1 ring-inset ring-line',
    subtle: 'text-muted hover:text-content hover:bg-surface2',
  }[variant]
  return (
    <button
      className={cn('inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50 disabled:cursor-not-allowed', styles, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 role="status" aria-label="Carregando" className={cn('h-5 w-5 animate-spin text-subtle', className)} />
}

/** Estado "carregando" de uma página ou bloco. */
export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div className="grid place-items-center gap-3 py-20 text-sm text-muted" role="status" aria-live="polite">
      <Loader2 className="h-6 w-6 animate-spin text-subtle" aria-hidden />
      {texto}
    </div>
  )
}

/** Estado "deu erro ao carregar": diz o que houve e oferece tentar de novo. */
export function ErroAoCarregar({ mensagem, onTentar }: { mensagem: string; onTentar: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-6 py-12 text-center">
      <XCircle className="h-8 w-8 text-rose-500" aria-hidden />
      <div>
        <p className="font-medium text-content">Não deu para carregar</p>
        <p className="mt-1 text-sm text-muted">{mensagem}</p>
      </div>
      <Button variant="ghost" onClick={onTentar}>
        <RefreshCw className="h-4 w-4" /> Tentar de novo
      </Button>
    </div>
  )
}

// ─── aviso (faixa de alerta dentro da página) ────────────────
const TOM_AVISO = {
  erro: { cls: 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-100', Icone: XCircle },
  alerta: { cls: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-100', Icone: AlertTriangle },
  info: { cls: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-800 dark:text-indigo-100', Icone: Info },
  ok: { cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-100', Icone: CheckCircle2 },
} as const

export function Aviso({ tom = 'alerta', children, acao, className }: { tom?: keyof typeof TOM_AVISO; children: ReactNode; acao?: ReactNode; className?: string }) {
  const { cls, Icone } = TOM_AVISO[tom]
  return (
    <div role={tom === 'erro' ? 'alert' : 'status'} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-sm', cls, className)}>
      <Icone className="h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {acao}
    </div>
  )
}

// ─── campo de formulário (rótulo sempre ligado ao campo) ─────
export const CAMPO_CLS =
  'w-full min-h-11 rounded-xl border border-line-strong bg-surface2 px-4 py-2.5 text-sm text-content placeholder:text-subtle focus:border-indigo-500'

type CampoProps = InputHTMLAttributes<HTMLInputElement> & { rotulo: string; ajuda?: ReactNode; erro?: string | null; depois?: ReactNode }
export function Campo({ rotulo, ajuda, erro, depois, className, id, ...rest }: CampoProps) {
  const gerado = useId()
  const campoId = id ?? gerado
  const descricao = erro ? `${campoId}-erro` : ajuda ? `${campoId}-ajuda` : undefined
  return (
    <div>
      <label htmlFor={campoId} className="mb-1.5 block text-sm font-medium text-content">{rotulo}</label>
      <div className="relative">
        <input id={campoId} aria-invalid={erro ? true : undefined} aria-describedby={descricao} className={cn(CAMPO_CLS, erro && 'border-rose-500', depois ? 'pr-12' : '', className)} {...rest} />
        {depois && <div className="absolute inset-y-0 right-1 flex items-center">{depois}</div>}
      </div>
      {erro ? (
        <p id={`${campoId}-erro`} className="mt-1.5 text-sm text-rose-700 dark:text-rose-300">{erro}</p>
      ) : ajuda ? (
        <p id={`${campoId}-ajuda`} className="mt-1.5 text-xs text-muted">{ajuda}</p>
      ) : null}
    </div>
  )
}

// ─── janela (modal) acessível ────────────────────────────────
// role=dialog + aria-modal, fecha com Esc e clique fora, põe o foco dentro ao abrir e devolve
// para onde estava ao fechar. `travada` = não fecha (ex.: enquanto salva, ou aceite obrigatório).
export function Modal({
  titulo,
  children,
  onFechar,
  travada = false,
  largura = 'max-w-md',
  icone,
}: {
  titulo: string
  children: ReactNode
  onFechar?: () => void
  travada?: boolean
  largura?: string
  icone?: ReactNode
}) {
  const tituloId = useId()
  const caixa = useRef<HTMLDivElement>(null)
  const fechar = useRef(onFechar)
  fechar.current = onFechar
  const presa = useRef(travada)
  presa.current = travada

  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null
    const focaveis = () =>
      Array.from(caixa.current?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter(
        (el) => !el.hasAttribute('disabled'),
      )
    // foco no primeiro campo; sem campo, na própria janela
    const primeiro = caixa.current?.querySelector<HTMLElement>('input, select, textarea') ?? caixa.current
    primeiro?.focus()
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !presa.current) fechar.current?.()
      if (e.key !== 'Tab') return
      const lista = focaveis()
      if (lista.length === 0) return
      const [inicio, fim] = [lista[0], lista[lista.length - 1]]
      if (e.shiftKey && document.activeElement === inicio) {
        e.preventDefault()
        fim.focus()
      } else if (!e.shiftKey && document.activeElement === fim) {
        e.preventDefault()
        inicio.focus()
      }
    }
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('keydown', tecla)
      antes?.focus?.()
    }
  }, [])

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && !travada && onFechar?.()}>
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={tituloId} tabIndex={-1} className={cn('w-full rounded-2xl border border-line bg-surface p-6 shadow-2xl outline-none', largura)}>
        <div className="mb-4 flex items-start gap-3">
          {icone}
          <h2 id={tituloId} className="min-w-0 flex-1 pt-1 text-base font-semibold text-content">{titulo}</h2>
          {onFechar && !travada && (
            <button onClick={onFechar} aria-label="Fechar" className="-mr-2 -mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-surface2 hover:text-content">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  )
}

export function EmptyState({ icon, titulo, texto, acao }: { icon: ReactNode; titulo: string; texto?: string; acao?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-2xl bg-surface2 text-muted" aria-hidden>{icon}</div>
      <div>
        <p className="font-medium text-content">{titulo}</p>
        {texto && <p className="mt-1 text-sm text-muted">{texto}</p>}
      </div>
      {acao}
    </div>
  )
}

// formata "há X" a partir de um ISO
export function tempoRelativo(iso: string): string {
  const d = new Date(iso).getTime()
  const s = Math.floor((Date.now() - d) / 1000)
  if (s < 60) return 'agora'
  if (s < 3600) return `há ${Math.floor(s / 60)} min`
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`
  return `há ${Math.floor(s / 86400)} d`
}

export function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}
