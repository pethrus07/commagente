import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comPrazo } from './saude.js'

test('comPrazo: devolve o resultado quando a promessa chega antes do prazo', async () => {
  assert.equal(await comPrazo(Promise.resolve(42), 1000), 42)
})

test('comPrazo: rejeita no prazo quando a promessa fica pendurada (banco que não responde)', async () => {
  const inicio = Date.now()
  await assert.rejects(comPrazo(new Promise(() => {}), 50), /sem resposta em 50 ms/)
  const levou = Date.now() - inicio
  assert.ok(levou < 1000, `levou ${levou} ms`)
})

test('comPrazo: o erro original passa adiante', async () => {
  await assert.rejects(comPrazo(Promise.reject(new Error('conexão recusada')), 1000), /conexão recusada/)
})
