/**
 * A tela de entrada. Guarda o token e o usuário na sessão do painel; o resto do app só é
 * montado depois disso (ver App.tsx). O erro aparece na própria tela, ao lado do formulário
 * (não só num aviso que some), e diz o que fazer.
 */
import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, LogIn, Zap } from 'lucide-react'
import { api } from '../lib/api'
import { auth, type UsuarioSessao } from '../lib/auth'
import { Aviso, Button, Campo } from '../lib/ui'

export function Login({ onEntrar }: { onEntrar: (u: UsuarioSessao) => void }) {
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [verSenha, setVerSenha] = useState(false)
  const [entrando, setEntrando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const entrar = async (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !senha) return setErro('Preencha o e-mail e a senha.')
    setEntrando(true)
    setErro(null)
    try {
      const { token, usuario } = await api.login(email.trim(), senha)
      auth.entrar(token, usuario)
      onEntrar(usuario)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setEntrando(false)
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-500/30" aria-hidden>
            <Zap className="h-7 w-7 text-white" fill="currentColor" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-content">Commagente</h1>
            <p className="text-sm text-muted">Seu atendente de WhatsApp com IA</p>
          </div>
        </div>

        <form onSubmit={entrar} noValidate className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-xl shadow-black/5">
          <Campo rotulo="E-mail" type="email" name="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com" autoFocus />
          <Campo
            rotulo="Senha"
            type={verSenha ? 'text' : 'password'}
            name="senha"
            autoComplete="current-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            depois={
              <button
                type="button"
                onClick={() => setVerSenha((v) => !v)}
                aria-label={verSenha ? 'Esconder a senha' : 'Mostrar a senha'}
                aria-pressed={verSenha}
                className="grid h-10 w-10 place-items-center rounded-lg text-muted transition hover:text-content"
              >
                {verSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            }
          />
          {/* a altura fica reservada: a mensagem aparece sem empurrar o botão */}
          <div className="min-h-12" aria-live="assertive">
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </div>
          <Button type="submit" className="w-full" loading={entrando}>
            <LogIn className="h-4 w-4" /> Entrar
          </Button>
          <p className="text-center text-xs text-muted">Esqueceu a senha? Peça uma nova para quem cuida da sua conta.</p>
        </form>
      </div>
    </main>
  )
}
