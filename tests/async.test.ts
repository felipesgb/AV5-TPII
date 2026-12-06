import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as esperar } from 'node:timers/promises';
import { CatalogoResiliente } from '../src/application/ports.ts';
import {
  BarramentoEventos,
  DespachanteEventos,
  NotificadorInterno,
} from '../src/application/events.ts';
import { comPrazo } from '../src/application/timeout.ts';
import { evento } from '../src/domain/model.ts';
import type { DadosProfissional } from '../src/domain/model.ts';
import { Memoria, profissional, produtorId } from './fixtures.ts';

const e = () => evento('TESTE', { atorId: produtorId, destinatarios: [produtorId] });

test('catálogo travado retorna fallback, permite nova consulta e ignora resposta antiga', async () => {
  const repo = new Memoria();
  let agora = 10000;
  const catalogo = new CatalogoResiliente(repo, () => agora, 10);
  const original = await catalogo.listar();
  agora += 6000;
  let liberar!: (dados: DadosProfissional[]) => void;
  repo.profissionais = () =>
    new Promise((resolve) => {
      liberar = resolve;
    });
  assert.deepEqual(await catalogo.listar(), { ...original, degradado: true });
  const novo = [profissional({ nome: 'Novo' })];
  repo.profissionais = async () => novo;
  assert.deepEqual((await catalogo.listar()).profissionais, novo);
  liberar(original.profissionais);
  await esperar(1);
  assert.deepEqual((await catalogo.listar()).profissionais, novo);
});

test('primeira consulta travada retorna parcial; cache vencido não é usado', async () => {
  const repo = new Memoria();
  let agora = 10000;
  const catalogo = new CatalogoResiliente(repo, () => agora, 5);
  await catalogo.listar();
  agora += 300001;
  repo.profissionais = () => new Promise(() => {});
  assert.deepEqual(await catalogo.listar(), { profissionais: [], degradado: true });
  assert.deepEqual(await new CatalogoResiliente(repo, Date.now, 5).listar(), {
    profissionais: [],
    degradado: true,
  });
});

test('invalidação durante leitura não devolve cadastro anterior nem apaga consulta nova', async () => {
  const repo = new Memoria();
  let liberar!: (dados: DadosProfissional[]) => void;
  repo.profissionais = () =>
    new Promise((resolve) => {
      liberar = resolve;
    });
  const catalogo = new CatalogoResiliente(repo);
  const pendente = catalogo.listar();
  await esperar(1);
  catalogo.invalidar();
  const novo = [profissional({ nome: 'Atualizado' })];
  repo.profissionais = async () => novo;
  const atual = await catalogo.listar();
  liberar([profissional({ nome: 'Antigo' })]);
  assert.deepEqual(await pendente, atual);
  assert.deepEqual(atual.profissionais, novo);
});

test('observador travado tem prazo próprio e não impede os demais', async () => {
  const bus = new BarramentoEventos(10);
  let sinal: AbortSignal | undefined,
    saudavel = false;
  bus.adicionarObservador({
    nome: 'travado',
    atualizar: async (_evento, signal) => {
      sinal = signal;
      await new Promise(() => {});
    },
  });
  bus.adicionarObservador({
    nome: 'saudavel',
    atualizar: async () => {
      saudavel = true;
    },
  });
  await assert.rejects(bus.publicar(e()), AggregateError);
  assert.equal(saudavel, true);
  assert.equal(sinal?.aborted, true);
});

test('throws síncronos e rejeições tardias ficam observados após timeout', async () => {
  const bus = new BarramentoEventos(5);
  bus.adicionarObservador({
    nome: 'sincrono',
    atualizar: () => {
      throw new Error('erro imediato');
    },
  });
  bus.adicionarObservador({
    nome: 'tardio',
    atualizar: async () => {
      await esperar(20);
      throw new Error('erro tardio');
    },
  });
  await assert.rejects(bus.publicar(e()), AggregateError);
  await esperar(30);
});

test('worker reagenda evento travado, avança para o próximo e fecha sem consumir novo lote', async () => {
  const repo = new Memoria(),
    bus = new BarramentoEventos(5);
  const primeiro = e(),
    segundo = e();
  repo.adicionar(primeiro);
  repo.adicionar(segundo);
  bus.adicionarObservador(new NotificadorInterno(repo));
  bus.adicionarObservador({
    nome: 'externo',
    atualizar: async (evento) => {
      if (evento.id === primeiro.id) await new Promise(() => {});
    },
  });
  const worker = new DespachanteEventos(repo, bus);
  await worker.executar();
  assert.equal(repo.eventos.get(primeiro.id)!.concluido, false);
  assert.equal(repo.eventos.get(primeiro.id)!.tentativas, 1);
  assert.equal(repo.eventos.get(segundo.id)!.concluido, true);
  await worker.fechar();
  const terceiro = e();
  repo.adicionar(terceiro);
  await worker.executar();
  assert.equal(repo.eventos.get(terceiro.id)!.concluido, false);
});

test('encerramento espera somente o evento em curso e preserva os seguintes', async () => {
  const repo = new Memoria(),
    bus = new BarramentoEventos(5);
  const primeiro = e(),
    segundo = e();
  repo.adicionar(primeiro);
  repo.adicionar(segundo);
  bus.adicionarObservador({ nome: 'travado', atualizar: () => new Promise(() => {}) });
  const worker = new DespachanteEventos(repo, bus);
  const pendente = worker.executar();
  await esperar(1);
  await Promise.all([worker.fechar(), pendente, worker.executar()]);
  assert.equal(repo.eventos.get(primeiro.id)!.tentativas, 1);
  assert.equal(repo.eventos.get(segundo.id)!.tentativas, 0);
});

test('prazos inválidos são rejeitados e observador cancelado não persiste efeitos', async () => {
  const repo = new Memoria();
  assert.throws(() => new BarramentoEventos(0));
  assert.throws(() => new CatalogoResiliente(repo, Date.now, NaN));
  await assert.rejects(comPrazo(async () => 1, -1));
  await assert.rejects(new NotificadorInterno(repo).atualizar(e(), AbortSignal.abort()));
  assert.equal(repo.mensagens.length, 0);
});
