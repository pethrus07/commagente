/**
 * 🔌 Configuração — o ÚNICO lugar que lê `process.env`. Toda feature importa `config`, nunca
 * a variável crua: assim o nome de cada segredo aparece num arquivo só, os defaults de dev
 * ficam visíveis e ninguém precisa caçar env espalhada pelo código.
 * `montarConfig` e `problemasDeProducao` são funções puras (recebem o env) para dar para testar.
 * No fim do arquivo mora a TRAVA DE PRODUÇÃO (fail-fast).
 */
import 'dotenv/config'

type Env = Record<string, string | undefined>

function obrigatorio(env: Env, nome: string): string {
  const v = env[nome]
  if (!v) throw new Error(`Variável de ambiente ausente: ${nome}`)
  return v
}

function inteiro(v: string | undefined, padrao: number): number {
  const n = Number(v)
  return Number.isFinite(n) && v !== undefined && v !== '' ? n : padrao
}

// TRUST_PROXY: vazio = não confia em proxy (IP = o da conexão). Atrás do Caddy na mesma
// máquina use "loopback"; número = quantidade de saltos; "true" = confia em todos (evite).
// TRUST_PROXY: `true`/`false`, uma lista de IPs/redes ("127.0.0.1, 172.16.0.0/12") ou um número
// de saltos ("1" = confia só no proxy imediatamente à frente, o Caddy).
type ConfiancaNoProxy = boolean | string | ((endereco: string, salto: number) => boolean)
function lerTrustProxy(v: string | undefined): ConfiancaNoProxy {
  if (!v) return false
  if (v === 'true') return true
  if (v === 'false') return false
  if (/^\d+$/.test(v)) {
    const saltos = Number(v)
    return (_endereco, salto) => salto < saltos
  }
  return v
}

const PROVEDORES_IA = ['duble', 'openai'] as const
const PROVEDORES_WHATSAPP = ['evolution', 'cloud', 'duble'] as const

export function montarConfig(env: Env) {
  const iaProvider = env.IA_PROVIDER ?? 'duble'
  const padraoDerivado = iaProvider === 'openai' ? 'openai' : 'duble'
  return {
    ambiente: env.NODE_ENV ?? 'development',
    producao: env.NODE_ENV === 'production',
    databaseUrl: obrigatorio(env, 'DATABASE_URL'),
    porta: inteiro(env.PORT, 3000),
    tz: env.TZ ?? 'America/Sao_Paulo',
    // commit/versão no ar (preenchido no deploy) — aparece em /health
    versao: env.APP_VERSAO ?? env.GIT_COMMIT ?? 'dev',
    trustProxy: lerTrustProxy(env.TRUST_PROXY),
    logLevel: env.LOG_LEVEL ?? 'info',

    // Provedores (provider-agnostic). Os índices de core/ia, core/evolution, core/transcricao e
    // core/embeddings escolhem o adapter por aqui.
    iaProvider,
    whatsappProvider: env.WHATSAPP_PROVIDER ?? 'evolution',
    transcritorProvider: env.TRANSCRITOR_PROVIDER ?? padraoDerivado,
    embeddingsProvider: env.EMBEDDINGS_PROVIDER ?? padraoDerivado,

    // Ponte WhatsApp (Evolution, não-oficial)
    evolution: {
      url: env.EVOLUTION_URL ?? 'http://localhost:8080',
      apiKey: env.EVOLUTION_API_KEY ?? '', // exigida na trava de produção quando o provider é evolution
    },

    // WhatsApp Cloud API oficial (Meta) — degrau 1 da escada (docs/escada-api-oficial.md).
    // Só usado quando WHATSAPP_PROVIDER=cloud.
    cloud: {
      token: env.CLOUD_API_TOKEN ?? '',
      phoneNumberId: env.CLOUD_API_PHONE_ID ?? '',
      verifyToken: env.CLOUD_API_VERIFY_TOKEN ?? '',
      graphVersion: env.CLOUD_API_GRAPH_VERSION ?? 'v20.0',
    },

    // IA — só necessária se IA_PROVIDER=openai
    openaiKey: env.OPENAI_API_KEY ?? '',
    openaiModelo: env.OPENAI_MODEL ?? 'gpt-4o-mini',
    transcritorModelo: env.TRANSCRITOR_MODELO ?? 'whisper-1',
    transcritorIdioma: env.TRANSCRITOR_IDIOMA ?? 'pt',
    embeddingsModelo: env.EMBEDDINGS_MODEL ?? 'text-embedding-3-small',
    // teto de custo de IA por tenant (R$): acima disso o super-admin vê o alerta (não corta)
    custoAlertaBrl: Number(env.CUSTO_ALERTA_BRL) || 50,

    // URL que a Evolution (no Docker) usa pra chamar nosso webhook.
    // Em PRODUÇÃO, inclua o segredo no caminho: .../webhook/<WEBHOOK_SECRET>
    webhookUrl: env.WEBHOOK_URL ?? 'http://host.docker.internal:3000/webhook',
    // Segredo do webhook: se definido, só aceita POST /webhook/<segredo>.
    webhookSecret: env.WEBHOOK_SECRET ?? '',
    // CORS: origem(ns) do painel permitidas em produção (separadas por vírgula).
    corsOrigin: env.CORS_ORIGIN ?? '',

    // Autenticação (JWT). Em produção defina JWT_SECRET forte no .env.
    jwtSecret: env.JWT_SECRET ?? 'dev-secret-zapagente-troque-em-producao',
    // validade do token de sessão do painel
    jwtValidade: env.JWT_VALIDADE ?? '7d',

    // Super-admin semeado no boot (login inicial do painel).
    superAdmin: {
      email: env.SUPER_ADMIN_EMAIL ?? 'admin@zapagente.local',
      senha: env.SUPER_ADMIN_SENHA ?? 'zapagente123',
    },
    // Tenant de demonstração com senha pública: só nasce quando pedido de forma explícita
    // (SEED_DEMO=1) e nunca em produção.
    seedDemo: env.SEED_DEMO === '1' && env.NODE_ENV !== 'production',

    // Proteção do login: bloqueio temporário depois de N senhas erradas seguidas.
    login: {
      maxTentativas: inteiro(env.LOGIN_MAX_TENTATIVAS, 5),
      bloqueioMin: inteiro(env.LOGIN_BLOQUEIO_MIN, 15),
      // teto de tentativas de login por IP por minuto (lista de e-mails testada do mesmo lugar)
      maxPorIpMin: inteiro(env.LOGIN_MAX_POR_IP_MIN, 30),
    },

    // LGPD — retenção: apaga mensagens mais antigas que N dias. 0 = desligado (guarda tudo).
    retencaoMensagensDias: inteiro(env.RETENCAO_MENSAGENS_DIAS, 0),

    // Vigia de turnos: cliente esperando resposta há mais que isto (segundos) tem o turno
    // reagendado; depois de `alertaMin` minutos sem resposta aparece no painel.
    vigiaTurnos: {
      esperaSeg: inteiro(env.VIGIA_TURNO_ESPERA_SEG, 45),
      alertaMin: inteiro(env.ALERTA_SEM_RESPOSTA_MIN, 5),
    },
  }
}

export type Config = ReturnType<typeof montarConfig>

// 🔒 Trava de produção (fail-fast): em NODE_ENV=production, RECUSA subir com segredo
// ausente/fraco/default ou com provedor de mentira. Fecha a classe "inseguro por default".
const DEFAULTS_INSEGUROS = new Set([
  'dev-secret-zapagente-troque-em-producao',
  'troque-por-um-segredo-forte-em-producao',
  'zapagente123',
  'demo123',
  'zapagente-dev-key',
  'zapagente',
  'evolution',
])

function senhaDaUrl(url: string | undefined): string {
  try {
    return decodeURIComponent(new URL(url ?? '').password)
  } catch {
    return ''
  }
}

export function problemasDeProducao(env: Env): string[] {
  const fraco = (v: string | undefined, min: number) => !v || v.length < min || DEFAULTS_INSEGUROS.has(v)
  const problemas: string[] = []
  if (fraco(env.JWT_SECRET, 32)) problemas.push('JWT_SECRET ausente/fraco/default (>=32 chars)')
  if (fraco(env.SUPER_ADMIN_SENHA, 10)) problemas.push('SUPER_ADMIN_SENHA ausente/fraca/default (>=10 chars)')
  if (fraco(env.WEBHOOK_SECRET, 16)) problemas.push('WEBHOOK_SECRET ausente/fraco (>=16 chars)')
  if (!env.CORS_ORIGIN) problemas.push('CORS_ORIGIN ausente (não deixe liberado geral em produção)')
  if (fraco(senhaDaUrl(env.DATABASE_URL), 12))
    problemas.push('DATABASE_URL com senha ausente/fraca/default (>=12 chars)')

  const ia = env.IA_PROVIDER
  if (!ia || !(PROVEDORES_IA as readonly string[]).includes(ia))
    problemas.push(`IA_PROVIDER ausente ou desconhecido (use: ${PROVEDORES_IA.join(' | ')})`)
  else if (ia === 'duble') problemas.push('IA_PROVIDER=duble não pode ir para produção (o cliente receberia frase de teste)')
  else if (ia === 'openai' && fraco(env.OPENAI_API_KEY, 20)) problemas.push('OPENAI_API_KEY ausente (IA_PROVIDER=openai)')

  const wa = env.WHATSAPP_PROVIDER ?? 'evolution'
  if (!(PROVEDORES_WHATSAPP as readonly string[]).includes(wa))
    problemas.push(`WHATSAPP_PROVIDER desconhecido (use: evolution | cloud)`)
  else if (wa === 'duble') problemas.push('WHATSAPP_PROVIDER=duble não pode ir para produção (nada seria enviado)')
  else if (wa === 'evolution' && fraco(env.EVOLUTION_API_KEY, 16))
    problemas.push('EVOLUTION_API_KEY ausente/fraca/default (>=16 chars)')
  else if (wa === 'cloud' && (fraco(env.CLOUD_API_TOKEN, 20) || !env.CLOUD_API_PHONE_ID || fraco(env.CLOUD_API_VERIFY_TOKEN, 16)))
    problemas.push('CLOUD_API_TOKEN / CLOUD_API_PHONE_ID / CLOUD_API_VERIFY_TOKEN ausentes ou fracos (WHATSAPP_PROVIDER=cloud)')
  return problemas
}

export const config = montarConfig(process.env)

if (config.producao) {
  const problemas = problemasDeProducao(process.env)
  if (problemas.length > 0) {
    throw new Error(
      'CONFIG DE PRODUÇÃO INSEGURA — ajuste o .env antes de subir:\n  - ' + problemas.join('\n  - '),
    )
  }
}
