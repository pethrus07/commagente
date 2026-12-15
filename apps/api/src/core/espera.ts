// Espera "de ritmo humano" (digitando…, pausa entre bolhas). Fica atrás de uma função só para
// os testes poderem zerar o relógio (`ritmo.fator = 0`) sem mexer na regra de cada espera.
export const ritmo = { fator: 1 }

export function esperar(ms: number): Promise<void> {
  const t = Math.round(ms * ritmo.fator)
  if (t <= 0) return Promise.resolve()
  return new Promise((r) => setTimeout(r, t))
}
