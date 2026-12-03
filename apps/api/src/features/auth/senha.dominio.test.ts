import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gerarSenhaTemporaria, problemaDaSenha } from './senha.dominio.js'

const ctx = { email: 'dona@padariaaurora.com.br', nomeTenant: 'Padaria Aurora' }

test('senha derivada do nome do negócio ou do e-mail é recusada', () => {
  for (const s of ['Aurora@2026!', 'Padaria@2026', 'PadariaAurora1', 'p.a.d.a.r.i.a-99', 'AURORA-forte-88', 'padariaaurora2026', 'Padária Aurora 1']) {
    assert.match(problemaDaSenha(s, ctx) ?? '', /nome do negócio/, s)
  }
  assert.match(problemaDaSenha('dona@padariaaurora', ctx) ?? '', /nome do negócio/)
})

test('senha curta, repetida ou muito comum é recusada', () => {
  assert.match(problemaDaSenha('curta1') ?? '', /pelo menos 10/)
  assert.match(problemaDaSenha('aaaaaaaaaaaa') ?? '', /variedade/)
  assert.match(problemaDaSenha('1234567890') ?? '', /comum/)
  assert.match(problemaDaSenha('Senha12345') ?? '', /comum/)
  assert.match(problemaDaSenha('x'.repeat(201)) ?? '', /no máximo/)
})

test('senha boa passa, com ou sem contexto', () => {
  assert.equal(problemaDaSenha('girassol-verde-71', ctx), null)
  assert.equal(problemaDaSenha('três palavras soltas', ctx), null)
  assert.equal(problemaDaSenha('girassol-verde-71'), null)
})

test('nome de tenant curto (menos de 4 letras) não vira pista', () => {
  assert.equal(problemaDaSenha('janela-azul-2040', { nomeTenant: 'JMS', email: 'a@b.co' }), null)
})

test('senha temporária é aleatória, fácil de ditar e passa na própria regra', () => {
  const vistas = new Set<string>()
  for (let i = 0; i < 200; i++) {
    const s = gerarSenhaTemporaria()
    assert.match(s, /^[a-hj-km-np-z2-9]{4}(-[a-hj-km-np-z2-9]{4}){3}$/)
    assert.equal(problemaDaSenha(s, ctx), null)
    vistas.add(s)
  }
  assert.equal(vistas.size, 200)
})
