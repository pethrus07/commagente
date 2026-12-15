-- Senha: troca obrigatória no primeiro acesso e sessão que cai quando a senha muda.
-- Só acrescenta colunas com padrão; não mexe em linha existente.
ALTER TABLE "usuarios"
  ADD COLUMN "precisa_trocar_senha" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "token_versao" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "senha_trocada_em" TIMESTAMP(3);
