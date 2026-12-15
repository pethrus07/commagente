/**
 * Criar ou trocar a senha. Dois usos:
 *  - obrigatório no primeiro acesso (a conta nasce com senha temporária): tela cheia, sem menu;
 *  - quando a pessoa quiser, pelo menu (aí vem dentro de uma janela, com `onCancelar`).
 * A regra de senha é conferida no servidor; aqui só adiantamos o que dá para ver na hora.
 */
import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { api } from '../lib/api'
import { auth, type UsuarioSessao } from '../lib/auth'
import { toast } from '../lib/toast'
import { Aviso, Button, Campo } from '../lib/ui'

const MINIMO = 10

export function FormularioDeSenha({
  obrigatoria,
  onTrocar,
  onCancelar,
}: {
  obrigatoria: boolean
  onTrocar: (u: UsuarioSessao) => void
  onCancelar?: () => void
}) {
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [repete, setRepete] = useState('')
  const [ver, setVer] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const curta = nova.length > 0 && nova.length < MINIMO
  const diferente = repete.length > 0 && repete !== nova

  const salvar = async (e: FormEvent) => {
    e.preventDefault()
    if (!atual || !nova) return setErro('Preencha a senha atual e a nova.')
    if (nova.length < MINIMO) return setErro(`A senha nova precisa ter pelo menos ${MINIMO} caracteres.`)
    if (nova !== repete) return setErro('As duas senhas novas não são iguais.')
    setSalvando(true)
    setErro(null)
    try {
      const { token, usuario } = await api.trocarSenha(atual, nova)
      auth.entrar(token, usuario) // o token antigo deixou de valer
      toast('Senha trocada.', 'ok')
      onTrocar(usuario)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  const tipo = ver ? 'text' : 'password'
  return (
    <form onSubmit={salvar} noValidate className="space-y-4">
      <Campo
        rotulo={obrigatoria ? 'Senha que você recebeu' : 'Senha atual'}
        type={tipo}
        autoComplete="current-password"
        value={atual}
        onChange={(e) => setAtual(e.target.value)}
        autoFocus
      />
      <Campo
        rotulo="Senha nova"
        type={tipo}
        autoComplete="new-password"
        value={nova}
        onChange={(e) => setNova(e.target.value)}
        erro={curta ? `Faltam ${MINIMO - nova.length} caracteres.` : null}
        ajuda={`Pelo menos ${MINIMO} caracteres. Não use o nome do negócio nem o seu e-mail. Uma frase curta funciona bem.`}
      />
      <Campo
        rotulo="Repita a senha nova"
        type={tipo}
        autoComplete="new-password"
        value={repete}
        onChange={(e) => setRepete(e.target.value)}
        erro={diferente ? 'Ainda não está igual à senha nova.' : null}
      />
      <button type="button" onClick={() => setVer((v) => !v)} aria-pressed={ver} className="inline-flex min-h-10 items-center gap-2 rounded-lg text-sm text-muted transition hover:text-content">
        {ver ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {ver ? 'Esconder as senhas' : 'Mostrar as senhas'}
      </button>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {onCancelar && (
          <Button type="button" variant="ghost" onClick={onCancelar} disabled={salvando}>
            {obrigatoria ? 'Sair' : 'Cancelar'}
          </Button>
        )}
        <Button type="submit" loading={salvando}>
          Salvar senha nova
        </Button>
      </div>
    </form>
  )
}

/** Tela cheia do primeiro acesso: nada do painel aparece antes de a pessoa criar a própria senha. */
export function TrocaObrigatoria({ onTrocar, onSair }: { onTrocar: (u: UsuarioSessao) => void; onSair: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl shadow-black/5">
        <div className="mb-5 flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300" aria-hidden>
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-content">Crie a sua senha</h1>
            <p className="mt-1 text-sm text-muted">A senha que você recebeu é temporária. Troque por uma que só você saiba para começar a usar.</p>
          </div>
        </div>
        <FormularioDeSenha obrigatoria onTrocar={onTrocar} onCancelar={onSair} />
      </div>
    </main>
  )
}
