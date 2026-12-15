// Trava de produção: o que não pode subir em NODE_ENV=production.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { montarConfig, problemasDeProducao } from './config.js'

const bom = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app:uma-senha-bem-comprida-123@db:5432/commagente',
  JWT_SECRET: 'x'.repeat(40),
  SUPER_ADMIN_SENHA: 'Uma-Senha-Forte-2026',
  WEBHOOK_SECRET: 'w'.repeat(24),
  CORS_ORIGIN: 'https://painel.exemplo.com',
  IA_PROVIDER: 'openai',
  OPENAI_API_KEY: 'k'.repeat(30),
  WHATSAPP_PROVIDER: 'evolution',
  EVOLUTION_API_KEY: 'e'.repeat(24),
}

test('configuração completa passa na trava', () => {
  assert.deepEqual(problemasDeProducao(bom), [])
})

test('IA_PROVIDER ausente, errado ou dublê é recusado em produção', () => {
  for (const v of [undefined, 'opena1', 'duble']) {
    const p = problemasDeProducao({ ...bom, IA_PROVIDER: v })
    assert.equal(p.filter((x) => x.includes('IA_PROVIDER')).length, 1, `IA_PROVIDER=${v}`)
  }
})

test('openai sem chave é recusado', () => {
  assert.ok(problemasDeProducao({ ...bom, OPENAI_API_KEY: '' }).some((x) => x.includes('OPENAI_API_KEY')))
})

test('WhatsApp dublê e senha padrão do banco são recusados', () => {
  assert.ok(problemasDeProducao({ ...bom, WHATSAPP_PROVIDER: 'duble' }).some((x) => x.includes('WHATSAPP_PROVIDER')))
  const p = problemasDeProducao({ ...bom, DATABASE_URL: 'postgresql://zapagente:zapagente@db:5432/zapagente' })
  assert.ok(p.some((x) => x.includes('DATABASE_URL')))
})

test('segredos padrão do repositório são recusados', () => {
  const p = problemasDeProducao({ ...bom, JWT_SECRET: 'troque-por-um-segredo-forte-em-producao', SUPER_ADMIN_SENHA: 'zapagente123', EVOLUTION_API_KEY: 'zapagente-dev-key', WEBHOOK_SECRET: '', CORS_ORIGIN: '' })
  assert.equal(p.length, 5)
})

test('tenant de demonstração só nasce com SEED_DEMO=1 e nunca em produção', () => {
  const base = { DATABASE_URL: 'postgresql://a:b@c/d' }
  assert.equal(montarConfig({ ...base }).seedDemo, false)
  assert.equal(montarConfig({ ...base, SEED_DEMO: '1' }).seedDemo, true)
  assert.equal(montarConfig({ ...base, SEED_DEMO: '1', NODE_ENV: 'production' }).seedDemo, false)
})

test('TRUST_PROXY: vazio não confia; número vira saltos; nome passa adiante', () => {
  const base = { DATABASE_URL: 'postgresql://a:b@c/d' }
  assert.equal(montarConfig({ ...base }).trustProxy, false)
  const umSalto = montarConfig({ ...base, TRUST_PROXY: '1' }).trustProxy
  assert.ok(typeof umSalto === 'function')
  assert.equal(umSalto('10.0.0.1', 0), true, 'o proxy logo à frente é de confiança')
  assert.equal(umSalto('10.0.0.1', 1), false, 'o que vem antes dele não é')
  assert.equal(montarConfig({ ...base, TRUST_PROXY: 'loopback' }).trustProxy, 'loopback')
})
