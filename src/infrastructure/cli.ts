import { criarBanco } from './database.ts';
import { RepositorioPostgres } from './repository.ts';
import { profissionaisDemo, profissionaisFamiliasDemo } from './seed.ts';
import { evento } from '../domain/model.ts';
const banco = criarBanco(
  process.env.DATABASE_URL ?? 'postgres://cinebridge:cinebridge@localhost:5432/cinebridge_atvi',
);
await banco.initialize();
try {
  if (process.argv[2] === 'migrate') {
    await banco.runMigrations();
    console.log('Migrações aplicadas.');
  } else if (process.argv[2] === 'seed') {
    const repo = new RepositorioPostgres(banco);
    const pessoas = [...profissionaisDemo, ...profissionaisFamiliasDemo];
    for (const p of pessoas)
      await repo.salvarProfissional(
        p,
        evento('PROFISSIONAL_CADASTRADO', { atorId: 'seed', destinatarios: [p.id] }),
      );
    console.log(`${pessoas.length} profissionais de demonstração cadastrados (ATVI e ATVII).`);
  } else throw new Error('Use migrate ou seed.');
} finally {
  await banco.destroy();
}
