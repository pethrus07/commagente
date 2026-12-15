// ⚙️ Aplicação — PRIVACIDADE (LGPD mínima): o titular pode pedir uma cópia dos dados e pedir
// para apagar; e mensagem não precisa ficar guardada para sempre.
//  - exportarDadosDoContato: tudo o que o sistema guarda sobre a pessoa, num arquivo só;
//  - apagarContato: remove a pessoa e as conversas dela. Fica um registro de que houve o
//    apagamento (quem, quando, quanto), sem nome nem telefone;
//  - aplicarRetencao: apaga mensagens antigas de conversas já encerradas (RETENCAO_MENSAGENS_DIAS).
// O que NÃO alcança: a cópia que a ponte de WhatsApp guarda no banco dela, e o próprio WhatsApp
// do celular. Ver a seção "Privacidade" em docs/ARQUITETURA.md.
import { Prisma, type EstadoMissao } from '@prisma/client'
import { config } from '../../core/config.js'
import { conferirDono, contexto } from '../../core/contexto.js'
import { db } from '../../core/db.js'
import { ErroHttp } from '../../core/erros.js'

async function contatoDoTenant(id: string) {
  const c = await db.contato.findUnique({ where: { id } })
  if (!c) throw new ErroHttp(404, 'Recurso não encontrado')
  await conferirDono(c.tenantId)
  return c
}

export async function exportarDadosDoContato(id: string) {
  const c = await contatoDoTenant(id)
  const [tags, missoes, mensagensSoltas, agendamentos] = await Promise.all([
    db.contatoTag.findMany({ where: { contatoId: id }, select: { tag: { select: { nome: true } } } }),
    db.missao.findMany({
      where: { contatoId: id },
      orderBy: { criadoEm: 'asc' },
      select: {
        id: true, tipo: true, objetivo: true, estado: true, resultado: true, categoriaResultado: true, resumo: true, fatos: true,
        criadoEm: true, iniciadaEm: true, concluidaEm: true,
        mensagens: { orderBy: { criadaEm: 'asc' }, select: { direcao: true, conteudo: true, statusEnvio: true, criadaEm: true, enviadaEm: true } },
      },
    }),
    db.mensagem.findMany({
      where: { contatoId: id, missaoId: null },
      orderBy: { criadaEm: 'asc' },
      select: { direcao: true, conteudo: true, statusEnvio: true, criadaEm: true, enviadaEm: true },
    }),
    db.agendamento.findMany({
      where: { contatoId: id },
      select: { tipo: true, objetivo: true, recorrencia: true, mensagemFixa: true, rotulo: true, ativo: true, ultimoDisparoEm: true, criadoEm: true },
    }),
  ])
  const mensagem = (m: (typeof mensagensSoltas)[number]) => ({
    de: m.direcao === 'in' ? 'contato' : 'empresa',
    texto: m.conteudo,
    situacao: m.statusEnvio,
    em: m.criadaEm,
    enviadaEm: m.enviadaEm,
  })
  return {
    geradoEm: new Date(),
    contato: {
      id: c.id,
      telefone: c.telefone,
      nome: c.nome,
      origem: c.origem,
      dados: c.dados,
      memoria: c.memoria,
      perfil: c.dna,
      naoQuerReceber: c.optOut,
      pediuParaNaoReceberEm: c.optOutEm,
      consentimentoEm: c.optInEm,
      consentimentoOrigem: c.optInOrigem,
      criadoEm: c.criadoEm,
    },
    tags: tags.map((t) => t.tag.nome),
    conversas: missoes.map(({ mensagens, ...m }) => ({ ...m, mensagens: mensagens.map(mensagem) })),
    mensagensForaDeConversa: mensagensSoltas.map(mensagem),
    agendamentos,
  }
}

export async function apagarContato(id: string) {
  const c = await contatoDoTenant(id)
  const por = contexto.atual()?.usuarioId ?? null
  // Quem pediu para não receber continua bloqueado: fica um registro mínimo (telefone + bloqueio),
  // senão uma importação futura da mesma lista voltaria a mandar mensagem para a pessoa.
  const bloqueioMantido = c.optOut

  const apagado = await db.$transaction(async (tx) => {
    const missoes = (await tx.missao.findMany({ where: { contatoId: id }, select: { id: true } })).map((m) => m.id)
    await tx.filaEnvio.deleteMany({ where: { contatoId: id } })
    const { count: mensagens } = await tx.mensagem.deleteMany({ where: { contatoId: id } })
    await tx.evento.deleteMany({ where: { missaoId: { in: missoes } } })
    // o que a IA aprendeu numa conversa é conhecimento do negócio: fica, sem apontar para ela
    await tx.conhecimento.updateMany({ where: { missaoId: { in: missoes } }, data: { missaoId: null } })
    const { count: programadas } = await tx.agendamento.deleteMany({ where: { contatoId: id } })
    await tx.missao.deleteMany({ where: { contatoId: id } })
    await tx.contatoTag.deleteMany({ where: { contatoId: id } })
    if (bloqueioMantido) {
      await tx.contato.update({
        where: { id },
        data: { nome: null, dados: Prisma.DbNull, memoria: Prisma.DbNull, dna: Prisma.DbNull, origem: 'apagado', optInEm: null, optInOrigem: null },
      })
    } else {
      await tx.contato.delete({ where: { id } })
    }
    const resumo = { conversas: missoes.length, mensagens, programadas }
    // registro do apagamento: quem, quando e quanto. Sem nome e sem telefone.
    await tx.evento.create({ data: { tenantId: c.tenantId, tipo: 'contato_apagado', dados: { ...resumo, por, bloqueioMantido } } })
    return resumo
  })
  return { ok: true, apagado, bloqueioMantido }
}

// Conversa encerrada: não vai mais receber resposta. As demais continuam em uso.
const ENCERRADAS: EstadoMissao[] = ['concluida', 'descartada', 'sem_resposta', 'arquivada']

/** Apaga mensagens mais antigas que `dias` em conversas encerradas. 0 = desligado. */
export async function aplicarRetencao(dias = config.retencaoMensagensDias, agora = new Date()) {
  if (!dias || dias <= 0) return { mensagens: 0, fila: 0 }
  const corte = new Date(agora.getTime() - dias * 86_400_000)
  const { count: mensagens } = await db.mensagem.deleteMany({
    where: { criadaEm: { lt: corte }, OR: [{ missaoId: null }, { missao: { estado: { in: ENCERRADAS } } }] },
  })
  // item de fila já resolvido guarda o texto da mensagem no payload: sai junto
  const { count: fila } = await db.filaEnvio.deleteMany({ where: { criadoEm: { lt: corte }, status: { in: ['ok', 'erro'] } } })
  if (mensagens || fila) console.log(`[retencao] apagadas ${mensagens} mensagem(ns) e ${fila} item(ns) de fila com mais de ${dias} dias`)
  return { mensagens, fila }
}

/** O que o painel mostra no aviso de privacidade. */
export function politicaDePrivacidade() {
  return { retencaoMensagensDias: config.retencaoMensagensDias }
}
