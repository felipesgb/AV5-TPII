import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarApp } from '../src/http/app.ts';
import { criarModelosPadrao, RegistroFabricas } from '../src/domain/factories.ts';
import { profissionaisDemo, profissionaisFamiliasDemo } from '../src/infrastructure/seed.ts';
import { Memoria, produtorId, profissional } from './fixtures.ts';
import type { Recomendacao } from '../src/domain/model.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';

const ajustes = { produtorId, inicio: '2027-05-01', prazo: '2027-05-31', orcamento: 200000, localizacao: 'São Paulo' };

test('API lista modelos e cria clones independentes, com ajustes parciais e novos IDs', async (t) => {
  const repo = new Memoria();
  repo.pessoas = [...profissionaisDemo, ...profissionaisFamiliasDemo];
  const app = criarApp(repo);
  t.after(() => app.close());
  const lista = (await app.inject('/projetos/modelos')).json();
  assert.deepEqual(lista.modelos.map((m: { nome: string }) => m.nome), ['documentario', 'animacao', 'publicitario']);
  for (const modelo of lista.modelos) {
    assert.ok(modelo.requisitos.length > 0);
    assert.equal(modelo.id, undefined);
    const resposta = await app.inject({ method: 'POST', url: `/projetos/modelos/${modelo.nome}`, payload: ajustes });
    assert.equal(resposta.statusCode, 201, resposta.body);
    assert.equal(resposta.json().equipe.status, 'SUGERIDA');
    assert.equal(resposta.json().projeto.tipo, modelo.tipo);
    assert.deepEqual(resposta.json().projeto.requisitos, modelo.requisitos);
  }
  const primeiro = await app.inject({ method: 'POST', url: '/projetos/modelos/animacao', payload: {
    ...ajustes, especificacoes: { software: 'maya' },
  } });
  assert.equal(primeiro.statusCode, 201, primeiro.body);
  assert.equal(primeiro.json().projeto.especificacoes.software, 'maya');
  assert.equal(primeiro.json().projeto.especificacoes.framesPorSegundo, 24);
  const segundo = await app.inject({ method: 'POST', url: '/projetos/modelos/animacao', payload: ajustes });
  assert.equal(segundo.statusCode, 201);
  assert.notEqual(primeiro.json().projeto.id, segundo.json().projeto.id);
  assert.equal(segundo.json().projeto.especificacoes.software, 'blender');
  assert.deepEqual((await app.inject('/projetos/modelos')).json(), lista);
});

test('API de modelos rejeita entrada incompleta, modelo ausente, troca de família e papéis incoerentes', async (t) => {
  const repo = new Memoria(), app = criarApp(repo);
  t.after(() => app.close());
  const post = (nome: string, payload: object) => app.inject({ method: 'POST', url: `/projetos/modelos/${nome}`, payload });
  assert.equal((await post('animacao', { produtorId })).statusCode, 400);
  assert.equal((await post('ausente', ajustes)).statusCode, 404);
  assert.equal((await post('animacao', { ...ajustes, tipo: 'publicitario' })).statusCode, 422);
  assert.equal((await post('animacao', { ...ajustes, especificacoes: { framesPorSegundo: 0 } })).statusCode, 400);
  assert.equal((await post('animacao', { ...ajustes, inicio: '2027-02-30' })).statusCode, 400);
  for (const nome of ['documentario', 'animacao', 'publicitario']) {
    const resposta = await post(nome, { ...ajustes, requisitos: [{ papel: 'DIRETOR', peso: 1, competencias: { direcao: 10 } }] });
    assert.equal(resposta.statusCode, 422, resposta.body);
    assert.match(resposta.body, /exige pelo menos/);
  }
  assert.equal(repo.projetos.size, 0);
  assert.equal(repo.eventos.size, 0);
});

test('registro de modelos protege listagem, restrições e listas contra alteração externa', () => {
  const modelos = criarModelosPadrao();
  modelos.listar()[0]!.requisitos.pop();
  const original = modelos.clonar('documentario');
  original.dados.restricoes = { competenciasObrigatorias: { pesquisa: 3 } };
  modelos.registrar('personalizado', original);
  const clone = modelos.criar('personalizado', { especificacoes: { tema: 'Outro tema' } });
  clone.dados.restricoes!.competenciasObrigatorias!.pesquisa = 10;
  clone.dados.especificacoes!.entrevistados!.push('Pessoa');
  assert.equal(modelos.clonar('personalizado').dados.restricoes!.competenciasObrigatorias!.pesquisa, 3);
  assert.deepEqual(modelos.clonar('personalizado').dados.especificacoes!.entrevistados, []);
  assert.equal(modelos.clonar('documentario').dados.requisitos.length, 2);
});

test('substituição valida todos os papéis essenciais mesmo ao recalcular somente o diretor', async () => {
  const repo = new Memoria();
  repo.pessoas = [...profissionaisDemo, ...profissionaisFamiliasDemo];
  const sistema = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  let estado = await sistema.criarDoModelo('documentario', ajustes);
  const editor = estado.equipe.membros.find((m) => m.papel === 'EDITOR')!;
  const diretor = estado.equipe.membros.find((m) => m.papel === 'DIRETOR')!;
  const outro = repo.pessoas.find((p) => p.papeis.includes('DIRETOR') && p.id !== diretor.profissionalId)!;
  estado = await sistema.decidir(estado.projeto.id, produtorId, estado.versao, 'DIRETOR', 'substituir', outro.id);
  assert.equal(estado.equipe.status, 'SUGERIDA');
  assert.deepEqual(estado.equipe.membros.find((m) => m.papel === 'EDITOR'), editor);
  assert.equal(estado.equipe.membros.find((m) => m.papel === 'DIRETOR')!.profissionalId, outro.id);
});

test('projeto parcial mantém requisitos essenciais durante recusa e reavaliação', async () => {
  const repo = new Memoria();
  repo.pessoas = [profissional(), profissional()]; // Nenhum editor disponível.
  const sistema = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  let estado = await sistema.criarDoModelo('documentario', ajustes);
  assert.equal(estado.equipe.status, 'PARCIAL');
  const convite = estado.convites[0]!;
  estado = await sistema.responder(estado.projeto.id, convite.id, convite.profissionalId, estado.versao, false);
  assert.equal(estado.equipe.status, 'PARCIAL');
  assert.ok(estado.projeto.requisitos.some((r) => r.papel === 'EDITOR'));
  estado = await sistema.reavaliar(estado.projeto.id, produtorId, estado.versao, { orcamento: 150000 });
  assert.equal(estado.equipe.status, 'PARCIAL');
});

test('as três famílias são confirmadas pela API usando o catálogo demonstrativo', async (t) => {
  const repo = new Memoria();
  repo.pessoas = [...profissionaisDemo, ...profissionaisFamiliasDemo];
  const app = criarApp(repo);
  t.after(() => app.close());
  for (const nome of ['documentario', 'animacao', 'publicitario']) {
    const criado = await app.inject({ method: 'POST', url: `/projetos/modelos/${nome}`, payload: ajustes });
    assert.equal(criado.statusCode, 201, criado.body);
    let estado = criado.json<Recomendacao>();
    for (const membro of [...estado.equipe.membros]) {
      const aceite = await app.inject({ method: 'POST', url: `/projetos/${estado.projeto.id}/membros`,
        headers: { 'x-ator-id': produtorId }, payload: { versao: estado.versao, papel: membro.papel, acao: 'aceitar' } });
      assert.equal(aceite.statusCode, 200, aceite.body);
      estado = aceite.json<Recomendacao>();
      const convite = estado.convites.find((c) => c.profissionalId === membro.profissionalId && c.status === 'PENDENTE')!;
      const resposta = await app.inject({ method: 'POST', url: `/projetos/${estado.projeto.id}/convites/${convite.id}/resposta`,
        headers: { 'x-ator-id': membro.profissionalId }, payload: { versao: estado.versao, aceitar: true } });
      assert.equal(resposta.statusCode, 200, resposta.body);
      estado = (await app.inject({ url: `/projetos/${estado.projeto.id}`, headers: { 'x-ator-id': produtorId } })).json();
    }
    assert.equal(estado.equipe.status, 'CONFIRMADA');
    const relatorio = await app.inject({ url: `/projetos/${estado.projeto.id}/relatorio`, headers: { 'x-ator-id': produtorId } });
    assert.equal(relatorio.statusCode, 200);
    assert.deepEqual(relatorio.json().inconsistencias, []);
  }
});
