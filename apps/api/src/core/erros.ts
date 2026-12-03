// Erro de domínio/aplicação com status HTTP — o handler do Fastify (app.ts) lê o statusCode.
// `codigo` é um identificador estável para o painel reagir (ex.: 'troca_de_senha_obrigatoria');
// a `message` é o texto em português que a pessoa lê.
export class ErroHttp extends Error {
  statusCode: number
  codigo?: string
  constructor(statusCode: number, mensagem: string, codigo?: string) {
    super(mensagem)
    this.statusCode = statusCode
    this.codigo = codigo
    this.name = 'ErroHttp'
  }
}
