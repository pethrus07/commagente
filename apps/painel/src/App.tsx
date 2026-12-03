/**
 * A casca do painel e o "roteador": um estado de rota decide qual página renderiza — não há
 * react-router (o app é pequeno; o custo assumido é não ter URL por página). Também cuida do
 * que é global: sessão, aceite de termos no 1º acesso, escopo de tenant do super-admin e o toaster.
 * A `key` por tenant no <main> é de propósito: trocar de tenant REMONTA as páginas — senão elas
 * continuariam exibindo os dados do tenant anterior.
 */
import { CheckCircle2, Menu, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { AlertasGlobais, EstadoDoWhatsApp } from './components/Saude'
import { Sidebar, type Page } from './components/Sidebar'
import { TermosModal } from './components/TermosModal'
import { TrocaObrigatoria } from './components/TrocarSenha'
import { api } from './lib/api'
import { auth, type TenantSel, type UsuarioSessao } from './lib/auth'
import { useToasts } from './lib/toast'
import type { Stats } from './lib/types'
import { cn } from './lib/ui'
import { Campanhas } from './pages/Campanhas'
import { DNA } from './pages/DNA'
import { VozEstilo } from './pages/VozEstilo'
import { Biblioteca } from './pages/Biblioteca'
import { Contatos } from './pages/Contatos'
import { Dashboard } from './pages/Dashboard'
import { Inteligencia } from './pages/Inteligencia'
import { Escalados } from './pages/Escalados'
import { Login } from './pages/Login'
import { MissaoDetalhe } from './pages/MissaoDetalhe'
import { Missoes } from './pages/Missoes'
import { Numeros } from './pages/Numeros'
import { Programadas } from './pages/Programadas'
import { Tags } from './pages/Tags'
import { Tenants } from './pages/Tenants'

type Rota = { page: Page } | { page: 'missao'; id: string }

const TITULOS: Record<Page, { t: string; s: string }> = {
  dashboard: { t: 'Início', s: 'Como está o seu atendimento agora' },
  inteligencia: { t: 'Inteligência', s: 'Pergunte qualquer coisa sobre os dados da conta' },
  missoes: { t: 'Missões', s: 'Conversas conduzidas pela IA' },
  campanhas: { t: 'Campanhas', s: 'A mesma missão enviada para vários contatos' },
  programadas: { t: 'Programadas', s: 'Missões que começam sozinhas na data de cada cliente' },
  escalados: { t: 'Escalados', s: 'Conversas que precisam de você' },
  contatos: { t: 'Contatos', s: 'Seus clientes e interessados' },
  tags: { t: 'Tags', s: 'Etiquetas que ajudam a IA a conhecer cada contato' },
  dna: { t: 'DNA', s: 'O que a IA sabe e pode afirmar sobre a empresa' },
  voz: { t: 'Voz e estilo', s: 'Como a IA fala: a voz da marca e o jeito de escrever' },
  biblioteca: { t: 'Biblioteca', s: 'Arquivos que a IA pode enviar (catálogo, cardápio, tabela, áudio)' },
  numeros: { t: 'WhatsApp', s: 'Os números ligados ao seu atendimento' },
  tenants: { t: 'Clientes', s: 'Contas da plataforma' },
}

// ── Endereço por página (#/missoes, #/conversa/<id>) ──────────
// Sem biblioteca de rotas: o endereço fica no `hash`. Com isso o botão Voltar do navegador
// funciona, recarregar a página não joga a pessoa de volta para o Início, e dá para mandar o
// link de uma conversa.
const PAGINAS = Object.keys(TITULOS) as Page[]
function lerRota(): Rota {
  const [, pagina, id] = window.location.hash.split('/')
  if (pagina === 'conversa' && id) return { page: 'missao', id }
  if (pagina === 'inicio') return { page: 'dashboard' }
  return PAGINAS.includes(pagina as Page) ? { page: pagina as Page } : { page: 'dashboard' }
}
function enderecoDe(r: Rota): string {
  if (r.page === 'missao') return `#/conversa/${r.id}`
  return r.page === 'dashboard' ? '#/inicio' : `#/${r.page}`
}

export default function App() {
  const [rota, setRotaInterna] = useState<Rota>(lerRota)
  const [menuAberto, setMenuAberto] = useState(false) // drawer da sidebar no celular
  const [usuario, setUsuario] = useState<UsuarioSessao | null>(auth.usuario())
  const [tenantSel, setTenantSel] = useState<TenantSel | null>(auth.tenantSel())
  const [stats, setStats] = useState<Stats | null>(null)
  const toasts = useToasts()
  const pageAtual: Page = rota.page === 'missao' ? 'missoes' : rota.page
  const titulo = TITULOS[pageAtual]

  const setRota = useCallback((r: Rota) => {
    const destino = enderecoDe(r)
    if (window.location.hash !== destino) window.location.hash = destino // dispara o hashchange
    else setRotaInterna(r)
  }, [])
  useEffect(() => {
    const aoMudar = () => setRotaInterna(lerRota())
    window.addEventListener('hashchange', aoMudar)
    return () => window.removeEventListener('hashchange', aoMudar)
  }, [])

  useEffect(() => {
    document.title = usuario ? `${titulo.t} · Commagente` : 'Entrar · Commagente'
  }, [titulo.t, usuario])

  // logout / token expirado (401) → volta pra tela de login
  useEffect(() => {
    auth.onSair(() => setUsuario(null))
    auth.onExigirTrocaDeSenha(() => setUsuario(auth.usuario()))
    // sincroniza o usuário com o servidor (sessão antiga em cache pode não ter o
    // aceite de termos) — assim o modal não reaparece pra quem já aceitou.
    if (auth.usuario()) {
      api
        .eu()
        .then(({ usuario: u }) => {
          auth.setUsuario(u)
          setUsuario(u)
        })
        .catch(() => {})
    }
  }, [])

  const dentro = !!usuario && !usuario.precisaTrocarSenha
  // Saúde do atendimento (WhatsApp conectado, cliente esperando, falha de envio): uma leitura só,
  // a cada 10 s, que alimenta o topo de TODAS as telas e o contador do menu.
  useEffect(() => {
    if (!dentro) return
    let vivo = true
    const ler = () => api.stats().then((s) => vivo && setStats(s)).catch(() => {})
    ler()
    const t = setInterval(ler, 10_000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [dentro, tenantSel])

  const sair = () => {
    auth.sair()
    setTenantSel(null)
    setStats(null)
    setRota({ page: 'dashboard' })
  }

  const trocarTenant = (t: TenantSel | null) => {
    auth.setTenantSel(t)
    setTenantSel(t)
    setStats(null)
    setRota({ page: 'dashboard' })
  }

  // rótulo do tenant em foco (para o super-admin saber o que está vendo)
  const escopo = usuario?.papel === 'super_admin' ? tenantSel?.nome ?? 'Conta padrão' : null

  return (
    <>
      {!usuario ? (
        <Login onEntrar={setUsuario} />
      ) : usuario.precisaTrocarSenha ? (
        <TrocaObrigatoria onTrocar={setUsuario} onSair={sair} />
      ) : (
        <>
          {/* aceite de termos obrigatório no 1º acesso (não vale p/ o super-admin/plataforma) */}
          {usuario.papel !== 'super_admin' && !usuario.aceitouTermos && (
            <TermosModal onAceitar={setUsuario} onSair={sair} />
          )}
          <a href="#conteudo" className="so-leitor">Pular para o conteúdo</a>
          <div className="flex h-screen">
          <Sidebar
            atual={pageAtual}
            onNavegar={(p) => setRota({ page: p })}
            usuario={usuario}
            onSair={sair}
            onUsuario={setUsuario}
            tenantSel={tenantSel}
            onTrocarTenant={trocarTenant}
            mobileAberta={menuAberto}
            onFechar={() => setMenuAberto(false)}
            escalados={stats?.missoesPorEstado.escalada ?? 0}
          />

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-4 md:px-8 md:py-5">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  onClick={() => setMenuAberto(true)}
                  className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-surface2 hover:text-content md:hidden"
                  aria-label="Abrir menu"
                >
                  <Menu className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-semibold tracking-tight text-content">{titulo.t}</h1>
                  <p className="hidden truncate text-sm text-muted sm:block">{titulo.s}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {escopo && (
                  <span className="hidden rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-700 sm:inline dark:text-indigo-200">
                    {escopo}
                  </span>
                )}
                {/* o estado da conexão do WhatsApp fica à vista em todas as telas */}
                <EstadoDoWhatsApp stats={stats} onIr={() => setRota({ page: 'numeros' })} />
              </div>
            </header>

            {/* cliente sem resposta, mensagem que não saiu, WhatsApp fora: aparece em qualquer tela */}
            <AlertasGlobais stats={stats} paginaAtual={pageAtual} onIr={(p) => setRota({ page: p })} />

            {/* key por tenant: trocar de tenant remonta e recarrega as páginas */}
            <main id="conteudo" tabIndex={-1} key={tenantSel?.id ?? 'padrao'} className="flex-1 overflow-y-auto p-4 outline-none md:p-8">
              {rota.page === 'tenants' && usuario.papel === 'super_admin' && <Tenants onVerTenant={trocarTenant} />}
              {rota.page === 'dashboard' && <Dashboard onIr={(p) => setRota({ page: p })} />}
              {rota.page === 'inteligencia' && <Inteligencia />}
              {rota.page === 'numeros' && <Numeros />}
              {rota.page === 'contatos' && <Contatos />}
              {rota.page === 'tags' && <Tags />}
              {rota.page === 'dna' && <DNA />}
              {rota.page === 'voz' && <VozEstilo />}
              {rota.page === 'biblioteca' && <Biblioteca />}
              {rota.page === 'escalados' && <Escalados onAbrir={(id) => setRota({ page: 'missao', id })} />}
              {rota.page === 'missoes' && <Missoes onAbrir={(id) => setRota({ page: 'missao', id })} />}
              {rota.page === 'campanhas' && <Campanhas />}
              {rota.page === 'programadas' && <Programadas />}
              {rota.page === 'missao' && <MissaoDetalhe id={rota.id} onVoltar={() => setRota({ page: 'missoes' })} />}
            </main>
          </div>
          </div>
        </>
      )}

      {/* toaster (sempre montado, inclusive no login). role=status: o leitor de tela anuncia. */}
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[100] flex flex-col items-stretch gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tipo === 'erro' ? 'alert' : undefined}
            className={cn(
              'pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur',
              t.tipo === 'ok'
                ? 'border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100'
                : 'border-rose-500/40 bg-rose-50 text-rose-900 dark:bg-rose-950 dark:text-rose-100',
            )}
          >
            {t.tipo === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="h-4 w-4 shrink-0" aria-hidden />}
            {t.msg}
          </div>
        ))}
      </div>
    </>
  )
}
