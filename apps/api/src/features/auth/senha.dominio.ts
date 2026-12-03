// 💎 Domínio — regra de senha (pura, sem banco).
// Acabou o padrão "<NomeDoTenant>@2026": senha nenhuma pode ser montada com o nome do negócio
// ou com o e-mail, e conta nova nasce com senha temporária ALEATÓRIA que precisa ser trocada.
import { randomInt } from 'node:crypto'

export const SENHA_MIN = 10
export const SENHA_MAX = 200

// as mais comuns que passariam pelo tamanho mínimo
const OBVIAS = new Set([
  '1234567890', '12345678910', '0123456789', '0987654321', 'qwertyuiop', 'senha12345', 'senha123456', '1q2w3e4r5t',
  'password123', 'password1234', 'admin123456', 'abcdefghij', 'mudar123456', 'trocar12345', 'whatsapp123',
])

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const soLetrasENumeros = (s: string) => semAcento(s).replace(/[^a-z0-9]/g, '')

// Palavras que identificam a pessoa ou o negócio: nome do tenant inteiro, cada palavra dele com
// 4 letras ou mais, e a parte do e-mail antes e depois do @.
function pistas(contexto: { email?: string | null; nomeTenant?: string | null }): string[] {
  const lista: string[] = []
  if (contexto.nomeTenant) {
    lista.push(soLetrasENumeros(contexto.nomeTenant))
    for (const palavra of semAcento(contexto.nomeTenant).split(/[^a-z0-9]+/)) lista.push(palavra)
  }
  if (contexto.email) {
    const [antes, depois = ''] = semAcento(contexto.email).split('@')
    lista.push(soLetrasENumeros(antes))
    lista.push(soLetrasENumeros(depois.split('.')[0] ?? ''))
  }
  return [...new Set(lista.filter((p) => p.length >= 4))]
}

/** Devolve o motivo (frase simples) de a senha não servir, ou null se serve. */
export function problemaDaSenha(senha: string, contexto: { email?: string | null; nomeTenant?: string | null } = {}): string | null {
  if (senha.length < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`
  if (senha.length > SENHA_MAX) return `A senha pode ter no máximo ${SENHA_MAX} caracteres.`
  const limpa = soLetrasENumeros(senha)
  if (new Set(senha).size < 5) return 'Use uma senha com mais variedade de caracteres.'
  if (OBVIAS.has(semAcento(senha)) || OBVIAS.has(limpa)) return 'Essa senha é muito comum. Escolha outra.'
  for (const pista of pistas(contexto)) {
    if (limpa.includes(pista)) return 'A senha não pode conter o nome do negócio nem o seu e-mail.'
  }
  return null
}

// Letras e números que não se confundem ao ler e digitar (sem 0/O, 1/l/I).
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789'

/** Senha temporária aleatória, em três grupos fáceis de ditar: `k7mq-x2pd-9hwf-t4vn`. */
export function gerarSenhaTemporaria(): string {
  const grupo = () => Array.from({ length: 4 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('')
  return [grupo(), grupo(), grupo(), grupo()].join('-')
}
