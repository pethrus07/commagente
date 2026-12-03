/**
 * O CRM: a base de leads e clientes. Criar, importar (CSV colado ou a agenda do próprio
 * WhatsApp), exportar, marcar tags e editar o DNA do contato. Mostra o selo de opt-out — quem
 * pediu para parar continua na base, visível, mas fora de qualquer disparo.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, IdCard, Plus, Search, Smartphone, Tag as TagIcon, Trash2, Upload, Users, X } from 'lucide-react'
import { api } from '../lib/api'
import { CATEGORIAS_DNA_CONTATO, type DnaContato } from '../lib/dna'
import { toast } from '../lib/toast'
import type { ContatoResumo, Numero, Tag, TagResumo } from '../lib/types'
import { Button, Card, Carregando, EmptyState, ErroAoCarregar, Spinner, cn, tempoRelativo } from '../lib/ui'

const campo =
  'w-full rounded-xl border border-line bg-surface2 px-4 py-2 text-sm text-content placeholder:text-subtle focus:border-indigo-500/50 focus:outline-none'

// estilo do "chip" de tag usando a cor (hex) opcional da tag
function estiloTag(cor: string | null) {
  const c = cor || '#6366f1'
  return { backgroundColor: `${c}22`, color: c, borderColor: `${c}55` }
}

// parser tolerante: cada linha vira {telefone, nome?}; pula cabeçalho (linha sem telefone)
function parseCSV(txt: string): { nome?: string; telefone: string }[] {
  return txt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((l) => {
      const cols = l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''))
      let telefone = ''
      let nome = ''
      for (const c of cols) {
        const digitos = c.replace(/\D/g, '')
        if (!telefone && digitos.length >= 8) telefone = digitos
        else if (!nome && c && c.replace(/\D/g, '').length < 8) nome = c
      }
      return telefone ? [{ telefone, nome: nome || undefined }] : []
    })
}

function NovoContatoModal({ onFechar }: { onFechar: (criou: boolean) => void }) {
  const [form, setForm] = useState({ nome: '', telefone: '' })
  const [salvando, setSalvando] = useState(false)
  const criar = async () => {
    if (form.telefone.replace(/\D/g, '').length < 8) return toast('Telefone inválido (DDI+DDD).', 'erro')
    setSalvando(true)
    try {
      await api.contatos.criar({ nome: form.nome.trim() || undefined, telefone: form.telefone.replace(/\D/g, '') })
      toast('Contato salvo.', 'ok')
      onFechar(true)
    } catch (e) {
      toast((e as Error).message, 'erro')
    } finally {
      setSalvando(false)
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-5 flex items-center justify-between">
          <h3 className="font-semibold text-content">Novo contato</h3>
          <button onClick={() => onFechar(false)} className="text-muted hover:text-content"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-muted">Nome (opcional)</label>
            <input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Fulano" className={campo} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Telefone</label>
            <input value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} placeholder="5583999998888" className={campo} />
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onFechar(false)}>Cancelar</Button>
          <Button onClick={criar} loading={salvando}>Salvar</Button>
        </div>
      </Card>
    </div>
  )
}

function ImportarWhatsAppModal({ onFechar }: { onFechar: (importou: boolean) => void }) {
  const [numeros, setNumeros] = useState<Numero[] | null>(null)
  const [importando, setImportando] = useState<string | null>(null)
  useEffect(() => {
    api.numeros.listar().then(setNumeros).catch((e) => toast((e as Error).message, 'erro'))
  }, [])
  const importar = async (id: string) => {
    setImportando(id)
    try {
      const r = await api.contatos.importarWhatsApp(id)
      toast(`Agenda importada: ${r.criados} novos, ${r.atualizados} atualizados.`, 'ok')
      onFechar(true)
    } catch (e) {
      toast((e as Error).message, 'erro')
    } finally {
      setImportando(null)
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-md p-6">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-semibold text-content">Importar do WhatsApp</h3>
          <button onClick={() => onFechar(false)} className="text-muted hover:text-content"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 text-xs text-muted">Puxa a agenda do número conectado. Escolha o chip:</p>
        {numeros === null ? (
          <div className="grid place-items-center py-8"><Spinner className="h-5 w-5" /></div>
        ) : numeros.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">Nenhum número cadastrado.</p>
        ) : (
          <div className="space-y-2">
            {numeros.map((n) => (
              <div key={n.id} className="flex items-center justify-between rounded-xl border border-line bg-surface2 px-3 py-2.5">
                <div className="text-sm">
                  <span className="text-content">+{n.telefone}</span>
                  <span className="ml-2 text-xs text-muted">{n.statusConexao}</span>
                </div>
                <Button onClick={() => importar(n.id)} loading={importando === n.id} disabled={n.statusConexao !== 'conectado'}>
                  Importar
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

// modal p/ criar e excluir tags do tenant
function TagsModal({ tags, onFechar }: { tags: TagResumo[]; onFechar: (mudou: boolean) => void }) {
  const [nome, setNome] = useState('')
  const [cor, setCor] = useState('#6366f1')
  const [salvando, setSalvando] = useState(false)
  const [mudou, setMudou] = useState(false)
  const [lista, setLista] = useState(tags)

  const criar = async () => {
    if (!nome.trim()) return
    setSalvando(true)
    try {
      await api.tags.criar({ nome: nome.trim(), cor })
      const nova = await api.tags.listar()
      setLista(nova)
      setNome('')
      setMudou(true)
      toast('Tag criada.', 'ok')
    } catch (e) {
      toast((e as Error).message, 'erro')
    } finally {
      setSalvando(false)
    }
  }
  const remover = async (id: string) => {
    try {
      await api.tags.remover(id)
      setLista((l) => l.filter((t) => t.id !== id))
      setMudou(true)
    } catch (e) {
      toast((e as Error).message, 'erro')
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-md p-6">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="font-semibold text-content">Tags</h3>
          <button onClick={() => onFechar(mudou)} className="text-muted hover:text-content"><X className="h-5 w-5" /></button>
        </div>
        <div className="mb-4 flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-xs text-muted">Nova tag</label>
            <input value={nome} onChange={(e) => setNome(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && criar()} placeholder="ex.: costa-doce" className={campo} />
          </div>
          <input type="color" value={cor} onChange={(e) => setCor(e.target.value)} className="h-9 w-10 cursor-pointer rounded-lg border border-line bg-surface2" title="Cor da tag" />
          <Button onClick={criar} loading={salvando}>Criar</Button>
        </div>
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {lista.length === 0 && <p className="py-4 text-center text-sm text-subtle">Nenhuma tag ainda.</p>}
          {lista.map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-lg border border-line bg-surface2 px-3 py-2">
              <span className="inline-flex items-center gap-2">
                <span className="rounded-full border px-2 py-0.5 text-xs font-medium" style={estiloTag(t.cor)}>{t.nome}</span>
                <span className="text-xs text-muted">{t.total} contato{t.total === 1 ? '' : 's'}</span>
              </span>
              <button onClick={() => remover(t.id)} className="text-muted hover:text-rose-400" title="Excluir tag"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

// mini-dropdown p/ adicionar uma tag existente a um contato
function AdicionarTag({ tags, jaTem, onAplicar }: { tags: TagResumo[]; jaTem: string[]; onAplicar: (tagId: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const disponiveis = tags.filter((t) => !jaTem.includes(t.id))
  return (
    <span className="relative inline-block">
      <button onClick={() => setAberto((v) => !v)} className="grid h-5 w-5 place-items-center rounded-full border border-dashed border-line text-muted hover:border-indigo-500/50 hover:text-content" title="Adicionar tag">
        <Plus className="h-3 w-3" />
      </button>
      {aberto && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setAberto(false)} />
          <div className="absolute left-0 top-6 z-20 max-h-52 w-44 overflow-y-auto rounded-xl border border-line bg-elevated p-1 shadow-xl">
            {disponiveis.length === 0 ? (
              <p className="px-2 py-2 text-xs text-subtle">Sem tags disponíveis.</p>
            ) : (
              disponiveis.map((t) => (
                <button key={t.id} onClick={() => { onAplicar(t.id); setAberto(false) }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.cor || '#6366f1' }} />
                  <span className="text-content">{t.nome}</span>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </span>
  )
}

// Modal "Perfil (DNA) do contato": conhecimento sobre a PESSOA (perfil/comunicação/histórico/
// observações). Personalização — a IA usa pra ajustar o tom, mas não autoriza inventar fato.
function PerfilContatoModal({ contatoId, nome, onFechar }: { contatoId: string; nome: string | null; onFechar: () => void }) {
  const [dna, setDna] = useState<DnaContato | null>(null)
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    api.contatos
      .obter(contatoId)
      .then((c) => setDna(c.dna ?? {}))
      .catch((e) => { toast((e as Error).message, 'erro'); onFechar() })
  }, [contatoId, onFechar])

  const salvar = async () => {
    if (!dna) return
    setSalvando(true)
    try {
      const payload = Object.fromEntries(
        CATEGORIAS_DNA_CONTATO.map((c) => [c.chave, dna[c.chave]?.trim() || '']),
      ) as DnaContato
      await api.contatos.salvarDna(contatoId, payload)
      toast('Perfil salvo — a IA personaliza já no próximo turno.', 'ok')
      onFechar()
    } catch (e) {
      toast((e as Error).message, 'erro')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-lg p-6">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-semibold text-content"><IdCard className="h-5 w-5 text-indigo-700 dark:text-indigo-300" /> Perfil (DNA) do contato</h3>
          <button onClick={onFechar} className="text-subtle hover:text-content"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 text-xs text-muted"><b className="text-content">{nome ?? 'Sem nome'}</b> — o que a IA sabe sobre a pessoa pra personalizar. Preencha só o que ajudar; é personalização, não autoriza inventar preço/fato.</p>
        {dna === null ? (
          <div className="grid place-items-center py-8"><Spinner className="h-5 w-5" /></div>
        ) : (
          <>
            <div className="space-y-3">
              {CATEGORIAS_DNA_CONTATO.map((c) => (
                <div key={c.chave}>
                  <label className="mb-1 block text-xs font-medium text-content">{c.titulo}</label>
                  <textarea
                    value={dna[c.chave] ?? ''}
                    onChange={(e) => setDna((d) => ({ ...(d ?? {}), [c.chave]: e.target.value }))}
                    rows={2}
                    maxLength={4000}
                    placeholder={c.dica}
                    className={cn(campo, 'resize-none text-[13px]')}
                  />
                </div>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={onFechar}>Cancelar</Button>
              <Button onClick={salvar} loading={salvando}>Salvar perfil</Button>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}

export function Contatos() {
  const [contatos, setContatos] = useState<ContatoResumo[] | null>(null)
  const [perfil, setPerfil] = useState<{ id: string; nome: string | null } | null>(null)
  const [tags, setTags] = useState<TagResumo[]>([])
  const [busca, setBusca] = useState('')
  const [filtroTag, setFiltroTag] = useState<string | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [modal, setModal] = useState<'novo' | 'whatsapp' | 'tags' | null>(null)
  const [maisOpcoes, setMaisOpcoes] = useState(false)
  const [erroLista, setErroLista] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const carregar = () =>
    Promise.all([api.contatos.listar(), api.tags.listar()])
      .then(([cs, ts]) => { setContatos(cs); setTags(ts); setErroLista(null) })
      .catch((e) => setErroLista((e as Error).message))
  useEffect(() => { carregar() }, [])

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const digitos = q.replace(/\D/g, '')
    return (contatos ?? []).filter((c) => {
      if (filtroTag && !c.tags.some((t) => t.id === filtroTag)) return false
      if (!q) return true
      return (c.nome ?? '').toLowerCase().includes(q) || (digitos.length > 0 && c.telefone.includes(digitos))
    })
  }, [contatos, busca, filtroTag])

  // atualização otimista de uma linha (evita recarregar tudo ao mexer numa tag)
  const patchContato = (id: string, novasTags: Tag[]) =>
    setContatos((cs) => (cs ?? []).map((c) => (c.id === id ? { ...c, tags: novasTags } : c)))

  const aplicarTagNoContato = async (contatoId: string, tagId: string) => {
    const tag = tags.find((t) => t.id === tagId)
    if (!tag) return
    const alvo = (contatos ?? []).find((c) => c.id === contatoId)
    if (!alvo || alvo.tags.some((t) => t.id === tagId)) return
    patchContato(contatoId, [...alvo.tags, { id: tag.id, nome: tag.nome, cor: tag.cor }])
    try {
      await api.contatos.aplicarTag(contatoId, tagId)
    } catch (e) {
      toast((e as Error).message, 'erro'); carregar()
    }
  }
  const removerTagDoContato = async (contatoId: string, tagId: string) => {
    const alvo = (contatos ?? []).find((c) => c.id === contatoId)
    if (!alvo) return
    patchContato(contatoId, alvo.tags.filter((t) => t.id !== tagId))
    try {
      await api.contatos.removerTag(contatoId, tagId)
    } catch (e) {
      toast((e as Error).message, 'erro'); carregar()
    }
  }

  const aplicarEmLote = async (tagId: string) => {
    if (sel.size === 0) return
    try {
      const r = await api.tags.aplicarEmLote(tagId, [...sel])
      toast(`Tag aplicada a ${r.aplicados} contato${r.aplicados === 1 ? '' : 's'}.`, 'ok')
      setSel(new Set())
      carregar()
    } catch (e) {
      toast((e as Error).message, 'erro')
    }
  }

  const toggleSel = (id: string) =>
    setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleTodos = () =>
    setSel((s) => (s.size === visiveis.length ? new Set() : new Set(visiveis.map((c) => c.id))))

  const onCSV = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const linhas = parseCSV(await file.text())
      if (linhas.length === 0) return toast('Nenhum telefone válido no arquivo.', 'erro')
      const r = await api.contatos.importar(linhas)
      toast(`CSV importado: ${r.criados} novos, ${r.atualizados} atualizados, ${r.ignorados} ignorados.`, 'ok')
      carregar()
    } catch (err) {
      toast((err as Error).message, 'erro')
    }
  }

  const exportar = async () => {
    try {
      const csv = await api.contatos.exportarCSV()
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'contatos.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast((e as Error).message, 'erro')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2 rounded-xl border border-line bg-surface2 px-3 py-2 min-w-[220px]">
          <Search className="h-4 w-4 text-muted" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar contato" type="search" placeholder="Buscar por nome ou telefone…" className="flex-1 bg-transparent text-sm text-content placeholder:text-subtle focus:outline-none" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setModal('novo')}><Plus className="h-4 w-4" /> Novo contato</Button>
          {/* importar, exportar e etiquetas ficam recolhidos: o dia a dia é buscar e adicionar */}
          <Button variant="ghost" onClick={() => setMaisOpcoes((v) => !v)} aria-expanded={maisOpcoes} aria-controls="contatos-mais-opcoes">
            Mais opções
          </Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" onChange={onCSV} className="hidden" aria-label="Arquivo CSV de contatos" />
        </div>
      </div>
      {maisOpcoes && (
        <div id="contatos-mais-opcoes" className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => setModal('whatsapp')}><Smartphone className="h-4 w-4" /> Trazer do WhatsApp</Button>
          <Button variant="ghost" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Importar planilha (CSV)</Button>
          <Button variant="ghost" onClick={exportar}><Download className="h-4 w-4" /> Exportar</Button>
          <Button variant="ghost" onClick={() => setModal('tags')}><TagIcon className="h-4 w-4" /> Gerenciar tags</Button>
        </div>
      )}

      {/* filtro por tag */}
      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => setFiltroTag(null)} className={`rounded-full border px-3 py-1 text-xs font-medium ${filtroTag === null ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' : 'border-line bg-surface2 text-muted hover:text-content'}`}>Todas</button>
          {tags.map((t) => (
            <button
              key={t.id}
              onClick={() => setFiltroTag(filtroTag === t.id ? null : t.id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${filtroTag === t.id ? '' : 'border-line bg-surface2 text-muted hover:text-content'}`}
              style={filtroTag === t.id ? estiloTag(t.cor) : undefined}
            >
              {t.nome} <span className="opacity-60">{t.total}</span>
            </button>
          ))}
        </div>
      )}

      {/* barra de ação em massa */}
      {sel.size > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-indigo-500/30 bg-indigo-500/5 px-4 py-2.5">
          <span className="text-sm text-content">{sel.size} selecionado{sel.size === 1 ? '' : 's'}</span>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Aplicar tag:</span>
            {tags.length === 0 ? (
              <button onClick={() => setModal('tags')} className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">criar tag</button>
            ) : (
              tags.map((t) => (
                <button key={t.id} onClick={() => aplicarEmLote(t.id)} className="rounded-full border px-2.5 py-0.5 text-xs font-medium" style={estiloTag(t.cor)}>{t.nome}</button>
              ))
            )}
            <button onClick={() => setSel(new Set())} aria-label="Limpar seleção" className="ml-1 text-muted hover:text-content"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </Card>
      )}

      {contatos === null && erroLista ? (
        <ErroAoCarregar mensagem={erroLista} onTentar={carregar} />
      ) : contatos === null ? (
        <Carregando texto="Carregando os contatos…" />
      ) : contatos.length === 0 ? (
        <EmptyState icon={<Users className="h-6 w-6" />} titulo="Nenhum contato ainda" texto="Adicione um contato, importe do WhatsApp ou suba um CSV." acao={<Button onClick={() => setModal('novo')}><Plus className="h-4 w-4" /> Novo contato</Button>} />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-3 w-8">
                  <input type="checkbox" aria-label="Selecionar todos" checked={visiveis.length > 0 && sel.size === visiveis.length} onChange={toggleTodos} className="cursor-pointer accent-indigo-500" />
                </th>
                <th className="px-4 py-3 font-medium">Contato</th>
                {/* no celular só a coluna Contato (o telefone vai embaixo do nome); o resto aparece de 640 px para cima */}
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Tags</th>
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Telefone</th>
                <th className="hidden px-4 py-3 text-center font-medium md:table-cell">Missões</th>
                <th className="hidden px-4 py-3 text-right font-medium md:table-cell">Criado</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">Nenhum contato encontrado.</td></tr>
              )}
              {visiveis.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-0 hover:bg-surface2">
                  <td className="px-4 py-3">
                    <input type="checkbox" aria-label={`Selecionar ${c.nome ?? '+' + c.telefone}`} checked={sel.has(c.id)} onChange={() => toggleSel(c.id)} className="cursor-pointer accent-indigo-500" />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="grid h-8 w-8 place-items-center rounded-lg bg-surface2 text-xs font-semibold text-content">
                        {(c.nome ?? '#').slice(0, 2).toUpperCase()}
                      </div>
                      <button onClick={() => setPerfil({ id: c.id, nome: c.nome })} className="group flex min-w-0 flex-col items-start text-left" title="Abrir o perfil do contato">
                        <span className="flex items-center gap-1.5 font-medium text-content group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                          {c.nome ?? <span className="text-muted">sem nome</span>}
                          <IdCard className="h-3.5 w-3.5 text-subtle opacity-0 transition group-hover:opacity-100" aria-hidden />
                        </span>
                        <span className="text-xs tabular-nums text-muted sm:hidden">+{c.telefone}</span>
                      </button>
                      {c.optOut && <span className="rounded bg-rose-500/15 px-1.5 text-xs font-medium text-rose-700 dark:text-rose-300" title="Pediu para não receber mensagens">não quer receber</span>}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <div className="flex flex-wrap items-center gap-1">
                      {c.tags.map((t) => (
                        <span key={t.id} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium" style={estiloTag(t.cor)}>
                          {t.nome}
                          <button onClick={() => removerTagDoContato(c.id, t.id)} aria-label={`Tirar a tag ${t.nome}`} className="opacity-60 hover:opacity-100"><X className="h-2.5 w-2.5" aria-hidden /></button>
                        </span>
                      ))}
                      <AdicionarTag tags={tags} jaTem={c.tags.map((t) => t.id)} onAplicar={(tagId) => aplicarTagNoContato(c.id, tagId)} />
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 tabular-nums text-content sm:table-cell">+{c.telefone}</td>
                  <td className="hidden px-4 py-3 text-center tabular-nums text-content md:table-cell">{c.totalMissoes}</td>
                  <td className="hidden px-4 py-3 text-right text-xs text-muted md:table-cell">{tempoRelativo(c.criadoEm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {modal === 'novo' && <NovoContatoModal onFechar={(criou) => { setModal(null); if (criou) carregar() }} />}
      {modal === 'whatsapp' && <ImportarWhatsAppModal onFechar={(imp) => { setModal(null); if (imp) carregar() }} />}
      {modal === 'tags' && <TagsModal tags={tags} onFechar={(mudou) => { setModal(null); if (mudou) carregar() }} />}
      {perfil && <PerfilContatoModal contatoId={perfil.id} nome={perfil.nome} onFechar={() => setPerfil(null)} />}
    </div>
  )
}
