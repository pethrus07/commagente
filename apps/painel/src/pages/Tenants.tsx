/**
 * Só para o super-admin: os clientes da plataforma. Lista com monitoramento ao vivo (chips
 * conectados, mensagens hoje, missões ativas, última atividade, custo de IA acumulado) e a
 * criação de um tenant já com o usuário admin dele.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { Building2, Copy, KeyRound, LogIn, Plus, Users, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import type { TenantSel } from '../lib/auth'
import { toast } from '../lib/toast'
import type { TenantResumo, UsuarioDoTenant } from '../lib/types'
import { Aviso, Button, Campo, Card, Carregando, EmptyState, ErroAoCarregar, Modal, cn, tempoRelativo } from '../lib/ui'

// A senha temporária aparece UMA vez, aqui. Depois disso nem o sistema sabe qual é.
function SenhaTemporaria({ email, senha, onFechar }: { email: string; senha: string; onFechar: () => void }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(senha)
      toast('Senha copiada.', 'ok')
    } catch {
      toast('Não deu para copiar. Selecione e copie à mão.', 'erro')
    }
  }
  return (
    <div className="space-y-4">
      <Aviso tom="alerta">Anote agora: esta senha não aparece de novo.</Aviso>
      <div>
        <p className="text-sm text-muted">Entrar com</p>
        <p className="break-all font-medium text-content">{email}</p>
      </div>
      <div>
        <p className="text-sm text-muted">Senha temporária</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 select-all break-all rounded-xl border border-line-strong bg-surface2 px-4 py-3 text-base tracking-wide text-content">{senha}</code>
          <Button variant="ghost" onClick={copiar}><Copy className="h-4 w-4" /> Copiar</Button>
        </div>
      </div>
      <p className="text-sm text-muted">No primeiro acesso a pessoa é obrigada a criar a própria senha. Envie por um canal seguro, fora do grupo.</p>
      <div className="flex justify-end">
        <Button onClick={onFechar}>Já anotei</Button>
      </div>
    </div>
  )
}

function NovoTenantModal({ onFechar }: { onFechar: (criou: boolean) => void }) {
  const [form, setForm] = useState({ nome: '', adminEmail: '' })
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [criado, setCriado] = useState<{ email: string; senha: string } | null>(null)

  const criar = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.nome.trim()) return setErro('Informe o nome do cliente.')
    if (!/.+@.+\..+/.test(form.adminEmail)) return setErro('Confira o e-mail de quem vai administrar.')
    setSalvando(true)
    setErro(null)
    try {
      const r = await api.admin.criarTenant({ nome: form.nome.trim(), adminEmail: form.adminEmail.trim() })
      setCriado({ email: r.adminEmail, senha: r.senhaTemporaria })
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  if (criado) {
    return (
      <Modal titulo="Cliente criado" travada>
        <SenhaTemporaria email={criado.email} senha={criado.senha} onFechar={() => onFechar(true)} />
      </Modal>
    )
  }
  return (
    <Modal titulo="Novo cliente" onFechar={() => onFechar(false)} travada={salvando}>
      <form onSubmit={criar} noValidate className="space-y-4">
        <Campo rotulo="Nome do cliente" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Padaria Aurora" />
        <Campo
          rotulo="E-mail de quem vai administrar"
          type="email"
          value={form.adminEmail}
          onChange={(e) => setForm({ ...form, adminEmail: e.target.value })}
          placeholder="dona@cliente.com"
          ajuda="A senha é gerada pelo sistema e aparece na próxima tela. A pessoa cria a própria no primeiro acesso."
        />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onFechar(false)} disabled={salvando}>Cancelar</Button>
          <Button type="submit" loading={salvando}>Criar cliente</Button>
        </div>
      </form>
    </Modal>
  )
}

// Senha esquecida: escolhe o usuário do cliente e gera uma senha temporária nova.
function RedefinirSenhaModal({ tenant, onFechar }: { tenant: TenantResumo; onFechar: () => void }) {
  const [usuarios, setUsuarios] = useState<UsuarioDoTenant[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [gerando, setGerando] = useState<string | null>(null)
  const [nova, setNova] = useState<{ email: string; senha: string } | null>(null)

  useEffect(() => {
    api.admin.usuarios(tenant.id).then(setUsuarios).catch((e) => setErro((e as Error).message))
  }, [tenant.id])

  const redefinir = async (email: string) => {
    setGerando(email)
    setErro(null)
    try {
      const r = await api.admin.redefinirSenha(tenant.id, email)
      setNova({ email: r.email, senha: r.senhaTemporaria })
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setGerando(null)
    }
  }

  if (nova) {
    return (
      <Modal titulo="Senha nova gerada" travada>
        <SenhaTemporaria email={nova.email} senha={nova.senha} onFechar={onFechar} />
      </Modal>
    )
  }
  return (
    <Modal titulo={`Redefinir senha · ${tenant.nome}`} onFechar={onFechar} travada={!!gerando}>
      <p className="mb-4 text-sm text-muted">Gera uma senha temporária. A senha antiga para de valer e quem estiver com a conta aberta é desconectado.</p>
      {erro && <Aviso tom="erro" className="mb-3">{erro}</Aviso>}
      {usuarios === null && !erro ? (
        <Carregando />
      ) : usuarios && usuarios.length === 0 ? (
        <p className="text-sm text-muted">Este cliente ainda não tem usuário.</p>
      ) : (
        <ul className="space-y-2">
          {usuarios?.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-content">{u.email}</p>
                <p className="text-xs text-muted">
                  {u.papel === 'admin_tenant' ? 'Administrador' : 'Operador'}
                  {u.precisaTrocarSenha ? ' · ainda com senha temporária' : ''}
                </p>
              </div>
              <Button variant="ghost" onClick={() => redefinir(u.email)} loading={gerando === u.email} disabled={!!gerando}>
                Gerar senha nova
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

export function Tenants({ onVerTenant }: { onVerTenant: (t: TenantSel) => void }) {
  const [tenants, setTenants] = useState<TenantResumo[] | null>(null)
  const [modal, setModal] = useState(false)
  const [redefinir, setRedefinir] = useState<TenantResumo | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = () =>
    api.admin
      .tenants()
      .then((t) => {
        setTenants(t)
        setErro(null)
      })
      .catch((e) => setErro((e as Error).message))
  useEffect(() => {
    carregar()
    const id = setInterval(carregar, 15000) // monitoramento ao vivo (§8.10): atualiza sozinho a cada 15s
    return () => clearInterval(id)
  }, [])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Cada cliente vê só os próprios dados. A lista se atualiza sozinha.</p>
        <Button onClick={() => setModal(true)}><Plus className="h-4 w-4" /> Novo cliente</Button>
      </div>

      {erro && tenants === null ? (
        <ErroAoCarregar mensagem={erro} onTentar={carregar} />
      ) : tenants === null ? (
        <Carregando />
      ) : tenants.length === 0 ? (
        <EmptyState icon={<Building2 className="h-6 w-6" />} titulo="Nenhum cliente ainda" texto="Crie o primeiro para ele receber o acesso." acao={<Button onClick={() => setModal(true)}><Plus className="h-4 w-4" /> Novo cliente</Button>} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tenants.map((t) => (
            <Card key={t.id} className="p-5">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300" aria-hidden>
                  <Building2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate font-medium text-content">{t.nome}</p>
                  <p className="text-xs text-muted">criado {tempoRelativo(t.criadoEm)}</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <Metric n={t.totalMissoes} label="missões" />
                <Metric n={t.totalContatos} label="contatos" />
                <Metric n={t.totalNumeros} label="números" />
              </div>
              {/* ao vivo (§8.10): estado atual + atividade de hoje */}
              <div className="mt-3 rounded-lg border border-line bg-surface2 px-2.5 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium text-content">
                    <span className={cn('h-1.5 w-1.5 rounded-full', t.numerosConectados > 0 ? 'animate-pulse bg-emerald-400' : 'bg-subtle')} /> ao vivo
                  </span>
                  <span className="text-muted">{t.ultimaAtividade ? `ativo ${tempoRelativo(t.ultimaAtividade)}` : 'sem atividade'}</span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-muted tabular-nums">
                  <span title="chips conectados / total"><b className={cn(t.numerosConectados > 0 ? 'text-emerald-500' : 'text-subtle')}>{t.numerosConectados}</b>/{t.totalNumeros} conectados</span>
                  <span title="mensagens hoje"><b className="text-content">{t.mensagensHoje}</b> msg hoje</span>
                  <span title="missões em conversa / na fila"><b className="text-content">{t.missoesAtivas}</b> ativas</span>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-1.5 text-xs text-muted">
                <Users className="h-3.5 w-3.5" /> {t.totalUsuarios} usuário{t.totalUsuarios === 1 ? '' : 's'}
              </div>
              <div className={cn('mt-1.5 flex items-center gap-1.5 text-xs', t.custoAlto ? 'font-medium text-rose-700 dark:text-rose-300' : 'text-muted')} title="Custo de IA acumulado. Avisa quando passa do teto.">
                <Wallet className="h-3.5 w-3.5" aria-hidden /> IA: R$ {t.custoBrl.toFixed(2)}{t.custoAlto && ' · acima do teto'}
              </div>
              <Button variant="ghost" className="mt-4 w-full" onClick={() => onVerTenant({ id: t.id, nome: t.nome })}>
                <LogIn className="h-4 w-4" /> Abrir painel deste cliente
              </Button>
              <Button variant="subtle" className="mt-1 w-full" onClick={() => setRedefinir(t)}>
                <KeyRound className="h-4 w-4" /> Redefinir senha
              </Button>
            </Card>
          ))}
        </div>
      )}

      {redefinir && <RedefinirSenhaModal tenant={redefinir} onFechar={() => setRedefinir(null)} />}
      {modal && (
        <NovoTenantModal
          onFechar={(criou) => {
            setModal(false)
            if (criou) carregar()
          }}
        />
      )}
    </div>
  )
}

function Metric({ n, label }: { n: number; label: string }) {
  return (
    <div className={cn('rounded-lg bg-surface2 py-2')}>
      <p className="text-sm font-semibold text-content">{n}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  )
}
