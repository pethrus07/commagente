/**
 * O cliente HTTP do painel — a ÚNICA porta de saída para a API. Três responsabilidades que não
 * podem ficar espalhadas pelas páginas: prefixo `/api` (o Vite faz proxy para a :3000, por isso
 * não há CORS em dev), injeção do token e do `x-tenant-id` (impersonação do super-admin), e o
 * tratamento de 401 — token expirado dispara o logout global em vez de deixar a tela em branco.
 */
import { auth, type UsuarioSessao } from './auth'
import type {
  Agendamento,
  CampanhaResumo,
  Conhecimento,
  ContatoResumo,
  EstadoMissao,
  EstiloConversa,
  Historico,
  ImportResultado,
  Missao,
  Numero,
  QrResposta,
  RelatorioCampanha,
  ResultadoDisparo,
  Stats,
  StatusConhecimento,
  Tag,
  TagResumo,
  TenantConfig,
  TenantResumo,
  UsuarioDoTenant,
} from './types'

const BASE = '/api' // proxy do Vite -> API Fastify (:3000)

/** Erro vindo da API: `message` é a frase pronta para a pessoa; `codigo` é estável para o código reagir. */
export class ErroApi extends Error {
  status: number
  codigo?: string
  constructor(mensagem: string, status: number, codigo?: string) {
    super(mensagem)
    this.name = 'ErroApi'
    this.status = status
    this.codigo = codigo
  }
}

async function req<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = auth.token()
  const tenant = auth.tenantSel() // super-admin visualizando um tenant
  let res: Response
  try {
    res = await fetch(BASE + path, {
      headers: {
        // só declara JSON quando há corpo — DELETE/GET sem body + content-type
        // faz o Fastify recusar (400 "body cannot be empty")
        ...(opts.body != null ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(tenant ? { 'x-tenant-id': tenant.id } : {}),
      },
      ...opts,
    })
  } catch {
    throw new ErroApi('Sem conexão com o servidor. Confira sua internet e tente de novo.', 0, 'sem_conexao')
  }
  const texto = await res.text()
  let dados: { erro?: unknown; codigo?: string } | null = null
  try {
    dados = texto ? JSON.parse(texto) : null
  } catch {
    // resposta que não é JSON (ex.: página de erro do proxy quando a API está fora)
    if (!res.ok) throw new ErroApi('O servidor não respondeu. Tente de novo em instantes.', res.status, 'indisponivel')
  }
  if (!res.ok) {
    const codigo = dados?.codigo
    const msg = typeof dados?.erro === 'string' ? dados.erro : 'Não deu certo. Tente de novo.'
    // 401 fora do login = a sessão caiu → volta para a tela de entrada.
    // (No login, 401 é só "e-mail ou senha incorretos": a mensagem da API vai para a tela.)
    if (res.status === 401 && path !== '/auth/login') {
      auth.sair()
      throw new ErroApi('Sua sessão expirou. Entre de novo.', 401, 'nao_autenticado')
    }
    // conta com senha temporária: o App troca para a tela "crie sua senha"
    if (res.status === 403 && codigo === 'troca_de_senha_obrigatoria') auth.exigirTrocaDeSenha()
    throw new ErroApi(msg, res.status, codigo)
  }
  return dados as T
}

type RespostaSessao = { token: string; usuario: UsuarioSessao }

export const api = {
  login: (email: string, senha: string) =>
    req<RespostaSessao>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    }),

  trocarSenha: (senhaAtual: string, novaSenha: string) =>
    req<RespostaSessao & { ok: true }>('/auth/trocar-senha', {
      method: 'POST',
      body: JSON.stringify({ senhaAtual, novaSenha }),
    }),

  aceitarTermos: () =>
    req<{ ok: true; aceitouTermos: true }>('/auth/aceitar-termos', {
      method: 'POST',
      body: '{}',
    }),

  eu: () => req<{ usuario: UsuarioSessao }>('/auth/eu'),

  admin: {
    tenants: () => req<TenantResumo[]>('/admin/tenants'),
    criarTenant: (data: { nome: string; adminEmail: string }) =>
      req<{ id: string; nome: string; adminEmail: string; senhaTemporaria: string }>('/admin/tenants', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    usuarios: (tenantId: string) => req<UsuarioDoTenant[]>(`/admin/tenants/${tenantId}/usuarios`),
    redefinirSenha: (tenantId: string, email: string) =>
      req<{ email: string; senhaTemporaria: string }>(`/admin/tenants/${tenantId}/redefinir-senha`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
  },

  stats: () => req<Stats>('/stats'),
  historico: (dias?: number) =>
    req<Historico>(`/stats/historico${dias ? `?dias=${dias}` : ''}`),

  // configuração do tenant atual — DNA (conhecimento) + persona/voz + estilo de conversa da IA
  tenant: {
    obter: () => req<TenantConfig>('/tenant'),
    salvarPersona: (persona: string | null) =>
      req<TenantConfig>('/tenant', { method: 'PATCH', body: JSON.stringify({ persona }) }),
    // salva persona, estilo e/ou DNA numa tacada (reflete no próximo turno)
    salvar: (dados: { persona?: string | null; estilo?: EstiloConversa; dna?: import('./dna').Dna }) =>
      req<TenantConfig>('/tenant', { method: 'PATCH', body: JSON.stringify(dados) }),
    // salva só o DNA (mescla sobre o atual: categoria ausente = mantém; vazia = limpa)
    salvarDna: (dna: import('./dna').Dna) =>
      req<TenantConfig>('/tenant', { method: 'PATCH', body: JSON.stringify({ dna }) }),
  },

  numeros: {
    listar: () => req<Numero[]>('/numeros'),
    cadastrar: (telefone: string, apelido?: string) =>
      req<Numero>('/numeros', {
        method: 'POST',
        body: JSON.stringify({ telefone, apelido: apelido?.trim() || undefined }),
      }),
    conectar: (id: string) =>
      req<QrResposta>(`/numeros/${id}/conectar`, {
        method: 'POST',
        body: '{}',
      }),
    desconectar: (id: string) =>
      req<{ ok: true; status: 'desconectado' }>(`/numeros/${id}/desconectar`, {
        method: 'POST',
        body: '{}',
      }),
    remover: (id: string) => req<{ ok: true }>(`/numeros/${id}`, { method: 'DELETE' }),
    status: (id: string) =>
      req<{ status: Numero['statusConexao'] }>(`/numeros/${id}/status`),
    editar: (
      id: string,
      patch: {
        apelido?: string | null
        janelaInicio?: string
        janelaFim?: string
        budgetDiario?: number
        aquecimentoEstagio?: number
        maxConversasAtivas?: number
        semLimite?: boolean
        suporteReativo?: boolean
        suporteObjetivo?: string | null
        suporteTom?: string | null
        suporteInformacoes?: string | null
        suporteCriterio?: string | null
        suporteModo?: string
        avisarEscalonamento?: boolean
        numeroAviso?: string | null
      },
    ) =>
      req<Numero>(`/numeros/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    testarAviso: (id: string) =>
      req<{ ok: true; destino: string }>(`/numeros/${id}/testar-aviso`, {
        method: 'POST',
        body: '{}',
      }),
  },

  escalados: () => req<Missao[]>('/escalados'),

  campanhas: {
    listar: () => req<CampanhaResumo[]>('/campanhas'),
    criar: (data: {
      nome: string
      numeroId: string
      tipo?: string
      modo?: string
      objetivo: string
      contexto?: string
      criterioConclusao?: string
      tom?: string
      informacoes?: string
      midiaIds?: string[] // biblioteca curada da campanha (herdada por cada missão)
      dna?: import('./dna').CamadaDna // camada de DNA da campanha (§9 Fase B)
      estilo?: EstiloConversa // perfil de conversa da campanha (herdado por cada missão)
      roteiro?: import('./roteiro').Roteiro | null // sequência guiada (§FactoryHub); null = livre
      contatos?: { telefone: string; nome?: string }[]
      tagId?: string // dispara pra TODOS os contatos da tag (resolvido no servidor)
    }) => req<{ campanha: { id: string }; criadas: number }>('/campanhas', { method: 'POST', body: JSON.stringify(data) }),
    editar: (
      id: string,
      patch: {
        nome?: string
        tipo?: string
        modo?: string
        objetivo?: string
        contexto?: string | null
        criterioConclusao?: string | null
        tom?: string | null
        informacoes?: string | null
        estilo?: EstiloConversa
        dna?: import('./dna').CamadaDna
        roteiro?: import('./roteiro').Roteiro | null // null limpa o roteiro (volta a conversa livre)
        midiaIds?: string[]
      },
    ) => req<{ id: string }>(`/campanhas/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    obter: (id: string) =>
      req<{
        id: string
        nome: string
        tipo: string
        modo: string
        objetivo: string
        contexto: string | null
        criterioConclusao: string | null
        tom: string | null
        informacoes: string | null
        estilo?: EstiloConversa | null
        dna?: import('./dna').CamadaDna | null
        roteiro?: import('./roteiro').Roteiro | null // sequência guiada (§FactoryHub)
        midiaIds?: string[]
      }>(`/campanhas/${id}`),
    adicionarContatos: (
      id: string,
      alvo: { contatos?: { telefone: string; nome?: string }[]; tagId?: string },
    ) => req<{ criadas: number }>(`/campanhas/${id}/contatos`, { method: 'POST', body: JSON.stringify(alvo) }),
    iniciar: (id: string) =>
      req<ResultadoDisparo>(`/campanhas/${id}/iniciar`, { method: 'POST', body: '{}' }),
    duplicar: (id: string) =>
      req<{ id: string; nome: string }>(`/campanhas/${id}/duplicar`, { method: 'POST', body: '{}' }),
    pausar: (id: string, pausada: boolean) =>
      req<{ ok: true; pausada: boolean }>(`/campanhas/${id}/pausar`, { method: 'POST', body: JSON.stringify({ pausada }) }),
    excluir: (id: string) =>
      req<{ ok: true; missoesExcluidas: number }>(`/campanhas/${id}`, { method: 'DELETE' }),
    relatorio: (id: string) => req<RelatorioCampanha>(`/campanhas/${id}/relatorio`),
    sintetizar: (id: string) =>
      req<{ sintese: string }>(`/campanhas/${id}/relatorio/sintetizar`, {
        method: 'POST',
        body: '{}',
      }),
    exportarCsv: async (id: string): Promise<string> => {
      const token = auth.token()
      const tenant = auth.tenantSel()
      const res = await fetch(BASE + `/campanhas/${id}/relatorio/csv`, {
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(tenant ? { 'x-tenant-id': tenant.id } : {}),
        },
      })
      if (!res.ok) throw new Error('Falha ao exportar o relatório.')
      return res.text()
    },
  },

  agendamentos: {
    listar: () => req<Agendamento[]>('/agendamentos'),
    criarLote: (data: {
      numeroId: string
      tipo?: string
      modo?: string
      objetivo?: string
      criterioConclusao?: string
      tom?: string
      informacoes?: string
      recorrencia: string
      diaDoMes?: number
      dataUnica?: string
      intervalo?: number
      diasSemana?: number[]
      horario?: string
      dataInicio?: string
      dataFim?: string
      maxExecucoes?: number
      entrega: 'ia' | 'fixa'
      mensagemFixa?: string
      midiaIds?: string[] // anexos do disparo (ex.: boleto)
      rotulo?: string
      contatos: { telefone: string; nome?: string; dia?: number }[]
    }) => req<{ criados: number; ignorados: number }>('/agendamentos/lote', { method: 'POST', body: JSON.stringify(data) }),
    editar: (id: string, patch: { diaDoMes?: number; ativo?: boolean; mensagemFixa?: string; objetivo?: string; tom?: string; informacoes?: string; midiaIds?: string[]; rotulo?: string }) =>
      req<Agendamento>(`/agendamentos/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    pular: (id: string) => req<Agendamento>(`/agendamentos/${id}/pular`, { method: 'POST', body: '{}' }),
    disparar: (id: string) => req(`/agendamentos/${id}/disparar`, { method: 'POST', body: '{}' }),
    remover: (id: string) => req(`/agendamentos/${id}`, { method: 'DELETE' }),
  },

  contatos: {
    listar: () => req<ContatoResumo[]>('/contatos'),
    obter: (id: string) => req<import('./types').ContatoDetalhe>(`/contatos/${id}`),
    // salva o DNA do contato (mescla sobre o atual: categoria ausente = mantém; vazia = limpa)
    salvarDna: (id: string, dna: import('./dna').DnaContato) =>
      req<{ dna: import('./dna').DnaContato }>(`/contatos/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ dna }),
      }),
    criar: (data: { nome?: string; telefone: string }) =>
      req<ContatoResumo>('/contatos', { method: 'POST', body: JSON.stringify(data) }),
    importar: (contatos: { nome?: string; telefone: string }[]) =>
      req<ImportResultado>('/contatos/importar', {
        method: 'POST',
        body: JSON.stringify({ contatos }),
      }),
    importarWhatsApp: (numeroId: string) =>
      req<ImportResultado>('/contatos/importar-whatsapp', {
        method: 'POST',
        body: JSON.stringify({ numeroId }),
      }),
    exportarCSV: async (): Promise<string> => {
      const token = auth.token()
      const tenant = auth.tenantSel()
      const res = await fetch(BASE + '/contatos/exportar', {
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(tenant ? { 'x-tenant-id': tenant.id } : {}),
        },
      })
      if (!res.ok) throw new Error('Falha ao exportar contatos.')
      return res.text()
    },
    aplicarTag: (contatoId: string, tagId: string) =>
      req(`/contatos/${contatoId}/tags`, { method: 'POST', body: JSON.stringify({ tagId }) }),
    removerTag: (contatoId: string, tagId: string) =>
      req(`/contatos/${contatoId}/tags/${tagId}`, { method: 'DELETE' }),
  },

  tags: {
    listar: () => req<TagResumo[]>('/tags'),
    criar: (data: { nome: string; cor?: string; descricao?: string | null }) =>
      req<Tag>('/tags', { method: 'POST', body: JSON.stringify(data) }),
    editar: (id: string, patch: { nome?: string; cor?: string | null; descricao?: string | null }) =>
      req<Tag>(`/tags/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    remover: (id: string) => req(`/tags/${id}`, { method: 'DELETE' }),
    aplicarEmLote: (id: string, contatoIds: string[]) =>
      req<{ aplicados: number }>(`/tags/${id}/contatos`, { method: 'POST', body: JSON.stringify({ contatoIds }) }),
  },

  conhecimento: {
    listar: () => req<Conhecimento[]>('/conhecimento'),
    criar: (data: { titulo: string; conteudo: string; categoria?: string | null }) =>
      req<Conhecimento>('/conhecimento', { method: 'POST', body: JSON.stringify(data) }),
    importarDocumento: (data: { nomeArquivo: string; mimetype: string; base64: string; categoria?: string | null }) =>
      req<Conhecimento>('/conhecimento/importar-documento', { method: 'POST', body: JSON.stringify(data) }),
    importarUrl: (data: { url: string; categoria?: string | null }) =>
      req<Conhecimento>('/conhecimento/importar-url', { method: 'POST', body: JSON.stringify(data) }),
    status: (id: string, status: Extract<StatusConhecimento, 'aprovado' | 'rejeitado'>) =>
      req<Conhecimento>(`/conhecimento/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      }),
    editar: (id: string, patch: { titulo?: string; conteudo?: string; categoria?: string | null }) =>
      req<Conhecimento>(`/conhecimento/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    excluir: (id: string) => req(`/conhecimento/${id}`, { method: 'DELETE' }),
  },

  // Central de Inteligência (#7) — pergunte qualquer coisa sobre os dados da conta
  inteligencia: {
    perguntar: (pergunta: string) =>
      req<{ resposta: string; uso?: { entrada: number; saida: number } }>('/inteligencia/perguntar', {
        method: 'POST',
        body: JSON.stringify({ pergunta }),
      }),
  },

  // biblioteca de mídia (§8.15) — arquivos que a IA pode enviar
  midia: {
    listar: () => req<import('./types').Midia[]>('/midia'),
    subir: (data: { nome: string; mimetype: string; base64: string }) =>
      req<import('./types').Midia>('/midia', { method: 'POST', body: JSON.stringify(data) }),
    excluir: (id: string) => req(`/midia/${id}`, { method: 'DELETE' }),
  },

  missoes: {
    listar: () => req<Missao[]>('/missoes'),
    obter: (id: string) => req<Missao>(`/missoes/${id}`),
    assumir: (id: string) =>
      req<Missao>(`/missoes/${id}/assumir`, { method: 'POST', body: '{}' }),
    devolverIa: (id: string) =>
      req<Missao>(`/missoes/${id}/devolver-ia`, { method: 'POST', body: '{}' }),
    criar: (data: {
      telefone: string
      numeroId: string
      tipo?: string
      modo?: string
      objetivo: string
      contexto?: string
      criterioConclusao?: string
      tom?: string
      informacoes?: string
      estilo?: EstiloConversa
      nomeContato?: string
    }) => req<Missao>('/missoes', { method: 'POST', body: JSON.stringify(data) }),
    criarLote: (data: {
      numeroId: string
      tipo?: string
      modo?: string
      objetivo: string
      contexto?: string
      criterioConclusao?: string
      tom?: string
      informacoes?: string
      midiaIds?: string[] // biblioteca curada da missão
      dna?: import('./dna').CamadaDna // camada de DNA da missão (§9 Fase C)
      estilo?: EstiloConversa
      contatos?: { telefone: string; nome?: string }[]
      tagId?: string
    }) =>
      req<{ criadas: number; missoes: Missao[] }>('/missoes/lote', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    editar: (
      id: string,
      patch: {
        tipo?: string
        modo?: string
        objetivo?: string
        contexto?: string | null
        criterioConclusao?: string | null
        tom?: string | null
        informacoes?: string | null
        dna?: import('./dna').CamadaDna // camada de DNA da missão (§9 Fase C)
        midiaIds?: string[] // biblioteca curada da missão (§9 Fase A) — editável no detalhe
        nomeContato?: string
      },
    ) =>
      req<Missao>(`/missoes/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    aprovarRascunho: (id: string, texto?: string) =>
      req(`/missoes/${id}/rascunho/aprovar`, {
        method: 'POST',
        body: JSON.stringify(texto != null ? { texto } : {}),
      }),
    descartarRascunho: (id: string) =>
      req(`/missoes/${id}/rascunho/descartar`, { method: 'POST', body: '{}' }),
    mudarEstado: (id: string, estado: EstadoMissao) =>
      req<Missao>(`/missoes/${id}/estado`, {
        method: 'POST',
        body: JSON.stringify({ estado }),
      }),
    iniciar: (id: string) =>
      req(`/missoes/${id}/iniciar`, { method: 'POST', body: '{}' }),
    iniciarLote: (ids: string[]) =>
      req<ResultadoDisparo>('/missoes/iniciar-lote', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
  },

  envio: (data: {
    numeroId: string
    telefone: string
    texto: string
    missaoId?: string
  }) => req('/envio', { method: 'POST', body: JSON.stringify(data) }),
}
