import { criarBanco } from './infrastructure/database.ts';
import { RepositorioPostgres } from './infrastructure/repository.ts';
import { criarApp } from './http/app.ts';
import { RegistroFabricas } from './domain/factories.ts';
import {
  BarramentoEventos,
  NotificadorEmail,
  NotificadorInterno,
  AuditoriaRecomendacao,
  DespachanteEventos,
  NotificadorPorProjeto,
} from './application/events.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Configure DATABASE_URL.');
const banco = criarBanco(url);
await banco.initialize();
const fabricas = new RegistroFabricas();
const repo = new RepositorioPostgres(banco, fabricas);
const app = criarApp(repo, true, fabricas);
const barramento = new BarramentoEventos();
for (const observador of [
  new NotificadorEmail(repo),
  new NotificadorInterno(repo),
  new NotificadorPorProjeto(repo, fabricas),
  new AuditoriaRecomendacao(repo, (evento) => app.log.info({ evento }, 'Auditoria')),
])
  barramento.adicionarObservador(observador);
const despachante = new DespachanteEventos(repo, barramento);
const timer = setInterval(() => {
  void despachante
    .executar()
    .catch((err) => app.log.error({ err }, 'Falha ao consultar eventos pendentes'));
}, 500);
let encerrando = false;
async function encerrar() {
  if (encerrando) return;
  encerrando = true;
  clearInterval(timer);
  await app.close();
  await despachante
    .fechar()
    .catch((err) =>
      app.log.error({ err }, 'Eventos pendentes serão retomados na próxima inicialização'),
    );
  await banco.destroy();
}
process.once('SIGINT', () => {
  void encerrar().catch((err) => {
    app.log.error(err);
    process.exitCode = 1;
  });
});
process.once('SIGTERM', () => {
  void encerrar().catch((err) => {
    app.log.error(err);
    process.exitCode = 1;
  });
});
try {
  await app.listen({
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? '127.0.0.1',
  });
} catch (err) {
  await encerrar();
  throw err;
}
