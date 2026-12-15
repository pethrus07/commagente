/**
 * 🖥️ Entrada do processo. A fábrica do app está em `app.ts`; aqui fica só o que é de PROCESSO:
 * rede de segurança, escutar a porta, o seed e os workers (fila de envio, agendador de
 * programadas, reconciliador de chips, vigia de turnos, retenção).
 * Os workers vivem NESTE processo, de propósito: um deploy só, e a fila fica transacional
 * com o resto do banco (ver docs/ARQUITETURA.md §1 e §6).
 */
import { criarApp } from './app.js'
import { config } from './core/config.js'
import { db } from './core/db.js'
import { seedInicial } from './core/seed.js'
import { iniciarAgendador } from './features/agendamentos/agendamentos.worker.js'
import { iniciarVigiaDeTurnos } from './features/conversa/turnos.vigia.js'
import { iniciarRetencao } from './features/privacidade/retencao.worker.js'
import { iniciarWorker } from './features/fila/fila.worker.js'
import { iniciarReconciliadorNumeros } from './features/numeros/numeros.reconciliador.js'

const app = await criarApp()

// Rede de segurança: nunca deixe uma promise rejeitada/erro solto derrubar o processo
// (o worker roda a cada 3s; um erro transitório não pode tirar o serviço do ar).
process.on('unhandledRejection', (motivo) => app.log.error({ motivo }, 'unhandledRejection'))
process.on('uncaughtException', (err) => app.log.error({ err }, 'uncaughtException'))

try {
  const addr = await app.listen({ port: config.porta, host: '0.0.0.0' })
  app.log.info(`Commagente API em ${addr} (versão ${config.versao})`)
  await seedInicial() // garante tenant padrão + super-admin
  iniciarWorker() // motor anti-bloqueio: consome a fila_envio no ritmo humano
  iniciarAgendador() // missões programadas: dispara o que "vence hoje"
  iniciarReconciliadorNumeros() // backstop: detecta chip caído (status real da Evolution)
  iniciarVigiaDeTurnos() // cliente esperando a IA (turno perdido em reinício/queda) é reagendado ou escalado
  iniciarRetencao() // LGPD: apaga mensagens antigas de conversas encerradas (só com RETENCAO_MENSAGENS_DIAS > 0)
} catch (err) {
  app.log.error(err)
  process.exit(1)
}

// Desligamento limpo (pm2/systemd mandam SIGTERM no deploy): para de aceitar requisição,
// fecha o banco e sai. O que estava "enviando" na fila é recuperado pelo reaper no próximo boot.
let saindo = false
async function desligar(sinal: string) {
  if (saindo) return
  saindo = true
  app.log.info(`${sinal} recebido, desligando`)
  try {
    await app.close()
    await db.$disconnect()
  } finally {
    process.exit(0)
  }
}
process.on('SIGTERM', () => void desligar('SIGTERM'))
process.on('SIGINT', () => void desligar('SIGINT'))
