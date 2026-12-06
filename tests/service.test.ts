import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import { Memoria, projeto, profissional, produtorId } from './fixtures.ts';

function contexto() {
  const repo = new Memoria();
  const catalogo = new CatalogoResiliente(repo);
  return { repo, catalogo, s: new SistemaRecomendacao(repo, catalogo) };
}
test('ciclo completo: criação, aceite bilateral, confirmação e relatório', async () => {
  const { repo, s } = contexto();
  let e = await s.criar(projeto());
  assert.equal(e.equipe.status, 'SUGERIDA');
  for (const m of [...e.equipe.membros]) {
    e = await s.decidir(e.projeto.id, produtorId, e.versao, m.papel, 'aceitar');
    const convite = e.convites.find((c) => c.profissionalId === m.profissionalId)!;
    e = await s.responder(e.projeto.id, convite.id, m.profissionalId, e.versao, true);
  }
  assert.equal(e.equipe.status, 'CONFIRMADA');
  assert.ok(e.equipe.dataFormacao);
  assert.equal(
    [...repo.eventos.values()].filter((r) => r.evento.tipo === 'EQUIPE_CONFIRMADA').length,
    1,
  );
  const relatorio = await s.relatorio(e.projeto.id, produtorId);
  assert.equal(relatorio.compatibilidade, 1);
  assert.deepEqual(relatorio.inconsistencias, []);
  assert.equal((await repo.metricas(produtorId)).taxaAceitacao, 1);
  await assert.rejects(s.reavaliar(e.projeto.id, produtorId, e.versao, {}), /confirmada/);
});
test('rejeitar e substituir recalculam um papel mantendo escolhas e convites restantes', async () => {
  const { s } = contexto();
  let e = await s.criar(projeto());
  const editor = e.equipe.membros.find((m) => m.papel === 'EDITOR')!;
  const diretor = e.equipe.membros.find((m) => m.papel === 'DIRETOR')!;
  const conviteAntigo = e.convites.find((c) => c.profissionalId === diretor.profissionalId)!;
  e = await s.decidir(e.projeto.id, produtorId, e.versao, 'DIRETOR', 'rejeitar');
  assert.deepEqual(
    e.equipe.membros.find((m) => m.papel === 'EDITOR'),
    editor,
  );
  assert.notEqual(
    e.equipe.membros.find((m) => m.papel === 'DIRETOR')!.profissionalId,
    diretor.profissionalId,
  );
  await assert.rejects(
    s.responder(e.projeto.id, conviteAntigo.id, diretor.profissionalId, e.versao, true),
    /cancelado/,
  );
  e = await s.decidir(e.projeto.id, produtorId, e.versao, 'DIRETOR', 'substituir');
  assert.equal(e.equipe.status, 'PARCIAL');
  await assert.rejects(
    s.decidir(e.projeto.id, produtorId, e.versao, 'DIRETOR', 'aceitar'),
    /sem membro/,
  );
});
test('substituição explícita valida preço, papel, exclusão e duplicação', async () => {
  const { s, repo } = contexto();
  let e = await s.criar(projeto());
  await assert.rejects(
    s.decidir(e.projeto.id, produtorId, e.versao, 'DIRETOR', 'substituir', randomUUID()),
    /Substituto/,
  );
  e = await s.decidir(
    e.projeto.id,
    produtorId,
    e.versao,
    'DIRETOR',
    'substituir',
    repo.pessoas[1]!.id,
  );
  assert.equal(e.equipe.membros.find((m) => m.papel === 'DIRETOR')!.aceitoProdutor, true);
  assert.equal(
    e.convites.filter((c) => c.profissionalId === repo.pessoas[1]!.id && c.status === 'PENDENTE')
      .length,
    1,
  );
});
test('recusa de convite notifica produtor e gera alternativa', async () => {
  const { s, repo } = contexto();
  let e = await s.criar(projeto());
  const c = e.convites[0]!;
  e = await s.responder(e.projeto.id, c.id, c.profissionalId, e.versao, false);
  assert.equal(e.convites.find((x) => x.id === c.id)!.status, 'RECUSADO');
  assert.ok(!e.equipe.membros.some((m) => m.profissionalId === c.profissionalId));
  assert.ok([...repo.eventos.values()].some((r) => r.evento.tipo === 'CONVITE_RECUSADO'));
});
test('reavaliação invalida convites e aplica novo orçamento e algoritmo', async () => {
  const { s } = contexto();
  let e = await s.criar(projeto());
  const anteriores = e.convites.map((c) => c.id);
  e = await s.reavaliar(e.projeto.id, produtorId, e.versao, {
    orcamento: 10000,
    estrategia: 'orcamento',
  });
  assert.equal(e.equipe.status, 'PARCIAL');
  assert.ok(
    e.convites.filter((c) => anteriores.includes(c.id)).every((c) => c.status === 'CANCELADO'),
  );
  assert.ok(e.equipe.membros.reduce((s, m) => s + m.custo, 0) <= 10000);
});
test('versão impede sobrescrita e o responsável informado precisa corresponder ao projeto', async () => {
  const { s } = contexto();
  const e = await s.criar(projeto());
  await assert.rejects(s.criar(e.projeto), /já cadastrado/);
  await assert.rejects(s.obter(randomUUID(), produtorId), /não encontrado/);
  await assert.rejects(s.obter(e.projeto.id, 'outro'), /outro produtor/);
  await assert.rejects(s.reavaliar(randomUUID(), produtorId, 1, {}), /não encontrado/);
  await assert.rejects(s.reavaliar(e.projeto.id, 'outro', 1, {}), /outro produtor/);
  await assert.rejects(s.responder(e.projeto.id, randomUUID(), 'outro', 1, true), /não encontrado/);
  await assert.rejects(
    s.responder(e.projeto.id, e.convites[0]!.id, 'outro', 1, true),
    /outro profissional/,
  );
  const resultados = await Promise.allSettled([
    s.reavaliar(e.projeto.id, produtorId, 1, {}),
    s.reavaliar(e.projeto.id, produtorId, 1, {}),
  ]);
  assert.equal(resultados.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(resultados.filter((r) => r.status === 'rejected').length, 1);
});
test('fallback gera parcial e confirmação falha sem corromper estado quando catálogo cai', async () => {
  const { s, repo, catalogo } = contexto();
  repo.falharCatalogo = true;
  const parcial = await s.criar(projeto());
  assert.equal(parcial.equipe.status, 'PARCIAL');
  assert.equal(parcial.avisos.length, 2);
  repo.falharCatalogo = false;
  catalogo.invalidar();
  let e = await s.criar(projeto());
  for (const m of [...e.equipe.membros])
    e = await s.decidir(e.projeto.id, produtorId, e.versao, m.papel, 'aceitar');
  const c1 = e.convites[0]!,
    c2 = e.convites[1]!;
  e = await s.responder(e.projeto.id, c1.id, c1.profissionalId, e.versao, true);
  repo.falharCatalogo = true;
  await assert.rejects(
    s.responder(e.projeto.id, c2.id, c2.profissionalId, e.versao, true),
    /indisponível/,
  );
  assert.equal(
    (await s.obter(e.projeto.id, produtorId)).convites.find((c) => c.id === c2.id)!.status,
    'PENDENTE',
  );
  catalogo.invalidar();
  await assert.rejects(
    s.decidir(e.projeto.id, produtorId, e.versao, c2.papel, 'substituir', randomUUID()),
    /agora/,
  );
  repo.falharCatalogo = false;
  repo.pessoas = repo.pessoas.filter((f) => f.id !== c2.profissionalId);
  await assert.rejects(
    s.responder(e.projeto.id, c2.id, c2.profissionalId, e.versao, true),
    /ausente/,
  );
});
test('cadastro validado grava evento e convite sem membro é rejeitado', async () => {
  const { s, repo } = contexto();
  const f = profissional();
  assert.equal((await s.cadastrar(f, produtorId)).id, f.id);
  await assert.rejects(s.cadastrar(profissional({ precoMinimo: 999999 }), produtorId));
  const e = await s.criar(projeto());
  const salvo = repo.projetos.get(e.projeto.id)!;
  salvo.equipe.membros = [];
  await assert.rejects(
    s.responder(e.projeto.id, e.convites[0]!.id, e.convites[0]!.profissionalId, e.versao, true),
    /desatualizado/,
  );
});

test('redução pequena do orçamento reavalia a equipe e invalida o convite anterior', async () => {
  const { s, repo } = contexto();
  repo.pessoas = [profissional({ precoMinimo: 10000, precoMedio: 10000, precoMaximo: 10000 })];
  const original = await s.criar(
    projeto({
      orcamento: 10000,
      requisitos: [{ papel: 'DIRETOR', peso: 1, competencias: { direcao: 10 } }],
    }),
  );
  const novo = await s.reavaliar(original.projeto.id, produtorId, original.versao, {
    orcamento: 9900,
  });
  assert.equal(novo.equipe.status, 'PARCIAL');
  assert.equal(novo.equipe.membros.length, 0);
  await assert.rejects(
    s.responder(novo.projeto.id, original.convites[0]!.id, repo.pessoas[0]!.id, novo.versao, true),
    /cancelado/,
  );
});
