/**
 * A navegação: as abas conforme o PAPEL do usuário (o super-admin vê Tenants; o operador, não),
 * o seletor de tenant da impersonação, o botão de tema e o sair. No celular vira drawer.
 */
import {
  Brain,
  Building2,
  CalendarClock,
  Dna,
  KeyRound,
  MessageCircle,
  Paperclip,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Megaphone,
  Moon,
  Smartphone,
  Sun,
  Tag,
  Target,
  Users,
  Zap,
} from 'lucide-react'
import { type ComponentType, type ReactNode, useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { TenantSel, UsuarioSessao } from '../lib/auth'
import { aplicarTema, type Tema, temaInicial } from '../lib/tema'
import type { TenantResumo } from '../lib/types'
import { cn, Modal } from '../lib/ui'
import { FormularioDeSenha } from './TrocarSenha'

const PAPEL_LABEL: Record<UsuarioSessao['papel'], string> = {
  super_admin: 'Dono da plataforma',
  admin_tenant: 'Administrador',
  operador: 'Operador',
}

type Item = {
  id: Page
  label: string
  icon: ComponentType<{ className?: string }>
  soSuperAdmin?: boolean
}
export type Page =
  | 'dashboard'
  | 'inteligencia'
  | 'numeros'
  | 'missoes'
  | 'campanhas'
  | 'programadas'
  | 'escalados'
  | 'contatos'
  | 'tags'
  | 'dna'
  | 'voz'
  | 'biblioteca'
  | 'tenants'

const ITENS: Item[] = [
  { id: 'tenants', label: 'Clientes', icon: Building2, soSuperAdmin: true },
  { id: 'dashboard', label: 'Início', icon: LayoutDashboard },
  { id: 'inteligencia', label: 'Inteligência', icon: Brain },
  { id: 'missoes', label: 'Missões', icon: Target },
  { id: 'campanhas', label: 'Campanhas', icon: Megaphone },
  { id: 'programadas', label: 'Programadas', icon: CalendarClock },
  { id: 'escalados', label: 'Escalados', icon: LifeBuoy },
  { id: 'contatos', label: 'Contatos', icon: Users },
  { id: 'tags', label: 'Tags', icon: Tag },
  { id: 'dna', label: 'DNA', icon: Dna },
  { id: 'voz', label: 'Voz e estilo', icon: MessageCircle },
  { id: 'biblioteca', label: 'Biblioteca', icon: Paperclip },
  { id: 'numeros', label: 'WhatsApp', icon: Smartphone },
]

function BotaoDeConta({ onClick, rotulo, nome, children }: { onClick: () => void; rotulo: string; nome: string; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={nome}
      title={nome}
      className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-xs text-muted transition hover:bg-surface hover:text-content"
    >
      {children}
      {rotulo}
    </button>
  )
}

export function Sidebar({
  atual,
  onNavegar,
  usuario,
  onSair,
  onUsuario,
  tenantSel,
  onTrocarTenant,
  mobileAberta,
  onFechar,
  escalados,
}: {
  atual: Page
  onNavegar: (p: Page) => void
  usuario: UsuarioSessao
  onSair: () => void
  onUsuario: (u: UsuarioSessao) => void
  tenantSel: TenantSel | null
  onTrocarTenant: (t: TenantSel | null) => void
  mobileAberta: boolean // no celular a sidebar é um drawer
  onFechar: () => void
  escalados: number // conversas esperando uma pessoa (vem do App, que lê a saúde a cada 10 s)
}) {
  const ehSuper = usuario.papel === 'super_admin'
  const [trocandoSenha, setTrocandoSenha] = useState(false)
  const [tenants, setTenants] = useState<TenantResumo[]>([])
  const [tema, setTema] = useState<Tema>(temaInicial())

  useEffect(() => {
    if (ehSuper) api.admin.tenants().then(setTenants).catch(() => {})
  }, [ehSuper])

  const trocarTema = () => {
    const novo: Tema = tema === 'dark' ? 'light' : 'dark'
    aplicarTema(novo)
    setTema(novo)
  }

  const itens = ITENS.filter((i) => !i.soSuperAdmin || ehSuper)

  return (
    <>
      {/* backdrop só no mobile quando o drawer está aberto */}
      {mobileAberta && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={onFechar} aria-hidden />}
      <aside
        aria-label="Menu principal"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-60 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface px-4 py-6 transition-transform md:static md:z-auto md:translate-x-0',
          mobileAberta ? 'translate-x-0' : '-translate-x-full',
        )}
      >
      <div className="mb-6 flex items-center gap-2.5 px-2">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/30">
          <Zap className="h-5 w-5 text-white" fill="currentColor" />
        </div>
        <div>
          <p className="text-sm font-semibold tracking-tight text-content">Commagente</p>
          <p className="text-xs text-muted">atendente de WhatsApp</p>
        </div>
      </div>

      {ehSuper && (
        <div className="mb-5">
          <label htmlFor="seletor-de-conta" className="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-muted">
            <Building2 className="h-3 w-3" aria-hidden /> Vendo a conta
          </label>
          <select
            id="seletor-de-conta"
            value={tenantSel?.id ?? ''}
            onChange={(e) => {
              const t = tenants.find((x) => x.id === e.target.value)
              onTrocarTenant(t ? { id: t.id, nome: t.nome } : null)
            }}
            className="min-h-11 w-full rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-sm text-content"
          >
            <option value="">Conta padrão</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.nome}</option>
            ))}
          </select>
        </div>
      )}

      <nav aria-label="Páginas" className="flex flex-1 flex-col gap-1">
        {itens.map((item) => {
          const ativo = atual === item.id
          const Icon = item.icon
          return (
            <button
              key={item.id}
              onClick={() => { onNavegar(item.id); onFechar() }}
              aria-current={ativo ? 'page' : undefined}
              className={cn(
                'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                ativo
                  ? 'bg-indigo-500/15 text-indigo-800 ring-1 ring-inset ring-indigo-500/30 dark:text-white'
                  : 'text-muted hover:bg-surface2 hover:text-content',
              )}
            >
              <Icon className={cn('h-[18px] w-[18px]', ativo ? 'text-indigo-600 dark:text-indigo-300' : 'text-subtle group-hover:text-content')} aria-hidden />
              <span className="flex-1 text-left">{item.label}</span>
              {item.id === 'escalados' && escalados > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1.5 text-xs font-semibold tabular-nums text-white">
                  {escalados}
                  <span className="so-leitor"> conversas esperando você</span>
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* conta: quem está logado e as três ações de conta (tema, senha, sair) */}
      <div className="mt-4 rounded-xl border border-line bg-surface2 p-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-500/20 text-xs font-semibold text-indigo-800 dark:text-indigo-200" aria-hidden>
            {usuario.email.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-content" title={usuario.email}>{usuario.email}</p>
            <p className="text-xs text-muted">{PAPEL_LABEL[usuario.papel]}</p>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1">
          <BotaoDeConta onClick={trocarTema} rotulo={tema === 'dark' ? 'Claro' : 'Escuro'} nome={tema === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}>
            {tema === 'dark' ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
          </BotaoDeConta>
          <BotaoDeConta onClick={() => setTrocandoSenha(true)} rotulo="Senha" nome="Trocar senha">
            <KeyRound className="h-4 w-4" aria-hidden />
          </BotaoDeConta>
          <BotaoDeConta onClick={onSair} rotulo="Sair" nome="Sair da conta">
            <LogOut className="h-4 w-4" aria-hidden />
          </BotaoDeConta>
        </div>
      </div>
    </aside>
      {trocandoSenha && (
        <Modal titulo="Trocar a senha" onFechar={() => setTrocandoSenha(false)}>
          <FormularioDeSenha
            obrigatoria={false}
            onCancelar={() => setTrocandoSenha(false)}
            onTrocar={(u) => {
              onUsuario(u)
              setTrocandoSenha(false)
            }}
          />
        </Modal>
      )}
    </>
  )
}
