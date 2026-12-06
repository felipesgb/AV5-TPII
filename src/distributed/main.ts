import { startTelemetry, stopTelemetry, instrument, log, span, traceFetch } from '../observability/telemetry.ts';
import { applyConfig } from '../observability/config.ts';
import { collectBusiness } from '../observability/business.ts';
startTelemetry();
import { criarPool, preparar, despachar } from './db.ts';
import { Mensageria } from './mq.ts';
import { api, profissionais, projetos, notificacoes } from './services.ts';

const nome = process.env.SERVICO ?? 'api';
const portas: Record<string, number> = { api: 3000, profissionais: 3001, projetos: 3002, notificacoes: 3003 };
if (!(nome in portas)) throw new Error('SERVICO inválido.');
if (!process.env.DATABASE_URL || !process.env.AMQP_URL) throw new Error('Configure DATABASE_URL e AMQP_URL.');
const banco = criarPool(process.env.DATABASE_URL);
banco.on('error', e => log.error({ err: e }, 'PostgreSQL indisponível'));
await preparar(banco, nome);
const mq = new Mensageria();
await mq.iniciar(process.env.AMQP_URL);
const app = nome === 'api' ? api(banco, mq) : await ({ profissionais, projetos, notificacoes }[nome]!)(banco, mq);
instrument(app, () => collectBusiness(banco, nome));
await mq.configuracoes(nome, async mensagem => {
  if (applyConfig(mensagem.config)) log.info({ action: mensagem.action, version: mensagem.config.version }, 'Configuração aplicada');
});
try {
  const r = await traceFetch(process.env.GOVERNANCE_URL ?? 'http://cinebridge-governanca:3004/config');
  if (r.ok) applyConfig(await r.json() as any);
} catch { log.info('Governança ainda iniciando; usando configuração padrão até a primeira transmissão'); }
app.get('/config', () => import('../observability/config.ts').then(m => m.runtime.config));
let executando = false;
let encerrando = false;
const timer = setInterval(() => {
  if (executando || encerrando) return;
  if (!mq.pronta) { void encerrar(1); return; }
  executando = true;
  void despachar(banco, mq).catch(e => app.log.error({ err: e }, 'Outbox será retomada')).finally(() => { executando = false; });
}, 500);
async function encerrar(codigo = 0) {
  if (encerrando) return;
  encerrando = true; clearInterval(timer);
  const limite = setTimeout(() => process.exit(codigo || 1), 10000); limite.unref();
  await app.close(); await mq.fechar(); await banco.end(); await stopTelemetry(); process.exitCode = codigo;
}
process.once('SIGTERM', () => { void encerrar(); });
process.once('SIGINT', () => { void encerrar(); });
await app.listen({ port: Number(process.env.PORT ?? portas[nome]), host: process.env.HOST ?? '0.0.0.0' });
