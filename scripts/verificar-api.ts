import { executarDemoAv3 } from './demo-api-av3.ts';
import { criarBanco } from '../src/infrastructure/database.ts';
import { RepositorioPostgres } from '../src/infrastructure/repository.ts';
import { criarApp } from '../src/http/app.ts';
import { BarramentoEventos, DespachanteEventos, NotificadorPorProjeto } from '../src/application/events.ts';
import { profissionaisDemo, profissionaisFamiliasDemo, produtorDemo } from '../src/infrastructure/seed.ts';
import { evento } from '../src/domain/model.ts';
import { executarDemoFamilias } from './demo-api-familias.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Informe TEST_DATABASE_URL com um banco descartável terminado em _test.');
const banco = criarBanco(url);
await banco.initialize();
const repo = new RepositorioPostgres(banco);
const app = criarApp(repo);
const bus = new BarramentoEventos();
bus.adicionarObservador(new NotificadorPorProjeto(repo));
const worker = new DespachanteEventos(repo, bus);
let timer: ReturnType<typeof setInterval> | undefined;
try {
  await banco.runMigrations();
  for (const p of [...profissionaisDemo, ...profissionaisFamiliasDemo])
    await repo.salvarProfissional(p, evento('PROFISSIONAL_CADASTRADO', { atorId: produtorDemo, destinatarios: [p.id] }));
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  timer = setInterval(() => { void worker.executar().catch(console.error); }, 100);
  await executarDemoFamilias(base);
  await executarDemoFamilias(base); // Repetição não cria reservas ou convites duplicados.
  await executarDemoAv3(base);
  await executarDemoAv3(base);
  console.log('API real: três famílias confirmadas e segunda execução retomada com sucesso.');
} finally {
  if (timer) clearInterval(timer);
  await worker.fechar();
  await app.close();
  await banco.destroy();
}
