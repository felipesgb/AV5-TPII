import assert from 'node:assert/strict';
import { criarModelosPadrao } from '../src/domain/factories.ts';
import { ProjetoEspecializado } from '../src/domain/projects.ts';
import { OrquestradorPadrao } from '../src/domain/orchestrator.ts';
import { Profissional, evento } from '../src/domain/model.ts';
import { profissionaisDemo, profissionaisFamiliasDemo, produtorDemo } from '../src/infrastructure/seed.ts';

const modelos = criarModelosPadrao();
const pessoas = [...profissionaisDemo, ...profissionaisFamiliasDemo];
for (const { nome } of modelos.listar()) {
  const projeto = modelos.criar(nome, { produtorId: produtorDemo, inicio: '2027-09-01', prazo: '2027-09-30' });
  assert.ok(projeto instanceof ProjetoEspecializado);
  const familia = projeto.criarFabrica();
  projeto.equipe = new OrquestradorPadrao(familia).orquestrar(projeto.dados, pessoas);
  projeto.profissionais = pessoas.filter((f) => projeto.equipe.membros.some((m) => m.profissionalId === f.id)).map((f) => new Profissional(f));
  assert.equal(projeto.equipe.status, 'SUGERIDA');
  assert.deepEqual(projeto.aceitar(familia.criarValidador()), []);
  const pesoOriginal = modelos.clonar(nome).dados.requisitos[0]!.peso;
  projeto.dados.requisitos[0]!.peso = 99;
  assert.equal(modelos.clonar(nome).dados.requisitos[0]!.peso, pesoOriginal);
  projeto.dados.requisitos[0]!.peso = pesoOriginal;
  console.log(`\n=== ${nome.toUpperCase()} ===`);
  console.log(projeto.aceitar(familia.criarRelatorio()));
  await familia.criarNotificador(async (e) => console.log(e.dados.notificacao)).atualizar(evento('RECOMENDACAO_GERADA', {
    atorId: produtorDemo, destinatarios: projeto.equipe.membros.map((m) => m.profissionalId), projetoId: projeto.dados.id, tipoProjeto: nome,
  }));
}
console.log('\nTrês famílias executadas; clones independentes, papéis essenciais e validações aprovados.');
