// Pré-carregado antes de TODO teste (`--import ./src/teste/ambiente.ts`).
// Garante que teste nenhum fala com serviço de verdade nem com o banco de desenvolvimento:
//  - IA, WhatsApp, transcrição e embeddings no dublê;
//  - DATABASE_URL = DATABASE_URL_TESTE (nunca o .env do dev). Sem ela, os testes de
//    integração são PULADOS com aviso e os unitários rodam normalmente.
// O dotenv não sobrescreve variável já definida, então o que é posto aqui vence o .env.
const banco = process.env.DATABASE_URL_TESTE
process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = banco || 'postgresql://sem-banco:sem-banco@127.0.0.1:9/sem_banco_de_teste'
process.env.IA_PROVIDER = 'duble'
process.env.WHATSAPP_PROVIDER = 'duble'
process.env.TRANSCRITOR_PROVIDER = 'duble'
process.env.EMBEDDINGS_PROVIDER = 'duble'
process.env.OPENAI_API_KEY = ''
process.env.EVOLUTION_URL = 'http://127.0.0.1:9'
process.env.EVOLUTION_API_KEY = ''
process.env.JWT_SECRET = 'segredo-somente-de-teste-0123456789abcdef'
process.env.WEBHOOK_SECRET = ''
process.env.CORS_ORIGIN = ''
process.env.TRUST_PROXY = ''
process.env.SEED_DEMO = ''
process.env.LOGIN_MAX_TENTATIVAS = '5'
process.env.LOGIN_BLOQUEIO_MIN = '15'
process.env.RETENCAO_MENSAGENS_DIAS = '0'
