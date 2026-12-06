import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Projeto,
  Profissional,
  evento,
  validarProjeto,
  validarProfissional,
} from '../src/domain/model.ts';
import {
  SimilaridadeCosseno,
  FiltragemColaborativa,
  RegrasOrcamento,
  cosseno,
  estrategia,
} from '../src/domain/strategies.ts';
import { OrquestradorEquipe, OrquestradorPadrao } from '../src/domain/orchestrator.ts';
import {
  CalculadorCompatibilidade,
  GeradorRelatorio,
  ValidadorConsistencia,
} from '../src/domain/visitors.ts';
import {
  BarramentoEventos,
  DespachanteEventos,
  NotificadorEmail,
  NotificadorInterno,
  AuditoriaRecomendacao,
} from '../src/application/events.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { projeto, profissional, catalogo, Memoria, produtorId } from './fixtures.ts';
import type { DadosProjeto, Equipe } from '../src/domain/model.ts';
import { profissionaisDemo, projetoDemo } from '../src/infrastructure/seed.ts';

test('dados da demonstração reproduzem a troca de estratégia documentada', () => {
  const o = new OrquestradorPadrao();
  const diretor = (nome: 'cosseno' | 'colaborativa' | 'orcamento') =>
    o
      .orquestrar(projetoDemo, profissionaisDemo, estrategia(nome))
      .membros.find((m) => m.papel === 'DIRETOR')!.profissionalId;
  assert.equal(diretor('cosseno'), profissionaisDemo[0]!.id);
  assert.equal(diretor('colaborativa'), profissionaisDemo[1]!.id);
  assert.equal(diretor('orcamento'), profissionaisDemo[1]!.id);
});

test('Strategy: troca do algoritmo muda o primeiro diretor', () => {
  const p = projeto(),
    pessoas = catalogo();
  assert.equal(
    new SimilaridadeCosseno().recomendar(p, pessoas).get('DIRETOR')![0]!.profissional.nome,
    'Ana',
  );
  assert.equal(
    new FiltragemColaborativa().recomendar(p, pessoas).get('DIRETOR')![0]!.profissional.nome,
    'Bruno',
  );
  assert.equal(
    new RegrasOrcamento().recomendar(p, pessoas).get('DIRETOR')![0]!.profissional.nome,
    'Bruno',
  );
  assert.equal(cosseno({}, {}), 0);
  assert.equal(cosseno({ a: 1 }, { b: 1 }), 0);
  assert.ok(estrategia('cosseno') instanceof SimilaridadeCosseno);
  assert.ok(estrategia('colaborativa') instanceof FiltragemColaborativa);
  assert.ok(estrategia('orcamento') instanceof RegrasOrcamento);
});
test('filtragem usa vizinhos e tem fallback de histórico para novos profissionais', () => {
  const pessoas = catalogo();
  pessoas[0]!.avaliacoes = [
    { produtorId: 'vizinho', genero: 'drama', nota: 4, comentario: '', data: '2026-01-01' },
  ];
  pessoas[1]!.avaliacoes.push({
    produtorId: 'vizinho',
    genero: 'drama',
    nota: 5,
    comentario: '',
    data: '2026-01-01',
  });
  const ranking = new FiltragemColaborativa().recomendar(projeto(), pessoas);
  assert.ok(ranking.get('DIRETOR')!.find((c) => c.profissional.nome === 'Ana')!.nota > 0.9);
});
test('Template Method: sequência fixa, etapas substituíveis e interrupção em erro', () => {
  const passos: string[] = [];
  class OrquestradorTeste extends OrquestradorEquipe {
    protected validarRestricoes(p: DadosProjeto) {
      passos.push('validar');
      validarProjeto(p);
    }
    protected normalizarDados() {
      passos.push('normalizar');
      return [];
    }
    protected posProcessar(): Equipe {
      passos.push('pos');
      return { id: 'teste', dataFormacao: null, status: 'PARCIAL', membros: [] };
    }
  }
  const o = new OrquestradorTeste();
  o.orquestrar(projeto(), [], {
    recomendar: () => {
      passos.push('strategy');
      return new Map();
    },
  });
  assert.deepEqual(passos, ['validar', 'normalizar', 'strategy', 'pos']);
  assert.throws(() => Object.defineProperty(o, 'orquestrar', { value: () => {} }));
  passos.length = 0;
  assert.throws(() => o.orquestrar(projeto({ orcamento: -1 }), [], new SimilaridadeCosseno()));
  assert.deepEqual(passos, ['validar']);
});
test('orquestrador respeita disponibilidade, localização, orçamento, exclusões e papéis fixos', () => {
  const o = new OrquestradorPadrao(),
    p = projeto(),
    pessoas = catalogo();
  pessoas.push(
    profissional({ ativo: false }),
    profissional({ disponivelDe: '2029-01-01' }),
    profissional({ disponivelAte: '2026-01-01' }),
    profissional({ localizacao: 'Recife' }),
  );
  const equipe = o.orquestrar(p, pessoas, new SimilaridadeCosseno());
  assert.equal(equipe.membros.length, 2);
  const fixo = equipe.membros.find((m) => m.papel === 'EDITOR')!;
  const nova = o.orquestrar(p, pessoas, new SimilaridadeCosseno(), [fixo], {
    DIRETOR: [pessoas[0]!.id],
  });
  assert.equal(
    nova.membros.find((m) => m.papel === 'EDITOR'),
    fixo,
  );
  assert.equal(nova.membros.find((m) => m.papel === 'DIRETOR')!.profissionalId, pessoas[1]!.id);
  assert.throws(() =>
    o.orquestrar(projeto({ orcamento: 1 }), pessoas, new SimilaridadeCosseno(), [fixo]),
  );
  assert.equal(
    o.orquestrar(projeto({ orcamento: 1 }), pessoas, new SimilaridadeCosseno()).status,
    'PARCIAL',
  );
  assert.equal(o.orquestrar(p, [], { recomendar: () => new Map() }).membros.length, 0);
  const dupla = profissional({
    papeis: ['DIRETOR', 'EDITOR'],
    remoto: true,
    localizacao: 'Recife',
  });
  assert.equal(o.orquestrar(p, [dupla], new SimilaridadeCosseno()).membros.length, 1);
});
test('visitantes percorrem a mesma árvore sem modificar seus dados', () => {
  const p = projeto(),
    pessoas = catalogo();
  const equipe = new OrquestradorPadrao().orquestrar(p, pessoas, new SimilaridadeCosseno());
  const arvore = new Projeto(
    p,
    equipe,
    pessoas.map((f) => new Profissional(f)),
  );
  const antes = JSON.stringify(arvore);
  assert.deepEqual(arvore.aceitar(new ValidadorConsistencia()), []);
  assert.equal(arvore.aceitar(new CalculadorCompatibilidade()), 1);
  assert.match(arvore.aceitar(new GeradorRelatorio()), /Compatibilidade: 100.0%/);
  assert.equal(JSON.stringify(arvore), antes);
  assert.equal(arvore.profissionais[0]!.aceitar(new CalculadorCompatibilidade()), 0);
  assert.equal(arvore.profissionais[1]!.aceitar(new CalculadorCompatibilidade()), 1);
});
test('visitante detecta árvore incompleta, duplicação, preço, local e período inconsistentes', () => {
  const p = projeto({ orcamento: 1 }),
    f = profissional({ precoMinimo: 90000, disponivelAte: '2026-01-01', localizacao: 'Recife' });
  const membro = {
    papel: 'DIRETOR' as const,
    profissionalId: f.id,
    custo: 50000,
    nota: 1,
    aceitoProdutor: false,
    aceitoProfissional: false,
  };
  const arvore = new Projeto(
    p,
    {
      id: 'a',
      status: 'PARCIAL',
      dataFormacao: null,
      membros: [membro, membro, { ...membro, profissionalId: 'ausente' }],
    },
    [new Profissional(f)],
  );
  const erros = arvore.aceitar(new ValidadorConsistencia());
  assert.ok(erros.length >= 7);
  assert.equal(arvore.aceitar(new CalculadorCompatibilidade()), 2 / 3);
  p.inicio = '2030-01-01';
  assert.ok(arvore.aceitar(new ValidadorConsistencia()).some((e) => e.includes('cronograma')));
  assert.throws(() => validarProjeto(projeto({ requisitos: [] })));
  const repetido = projeto();
  repetido.requisitos.push(repetido.requisitos[0]!);
  assert.throws(() => validarProjeto(repetido));
  assert.throws(() => validarProjeto(projeto({ parametros: { tecnico: 0, historico: 0 } })));
  assert.throws(() => validarProfissional(profissional({ precoMedio: 999999 })));
  assert.throws(() => validarProfissional(profissional({ disponivelDe: '2030-01-01' })));
});
test('Observer: falha assíncrona isolada, retry e efeitos idempotentes', async () => {
  const repo = new Memoria(),
    bus = new BarramentoEventos();
  bus.adicionarObservador(new NotificadorInterno(repo));
  bus.adicionarObservador(new AuditoriaRecomendacao(repo));
  bus.adicionarObservador(new NotificadorEmail(repo));
  let falhar = true;
  bus.adicionarObservador({
    nome: 'falho',
    atualizar: async () => {
      if (falhar) throw new Error('SMTP offline');
    },
  });
  assert.throws(() => bus.adicionarObservador(new NotificadorInterno(repo)));
  const e = evento('TESTE', { atorId: produtorId, destinatarios: [produtorId, produtorId] });
  repo.adicionar(e);
  const worker = new DespachanteEventos(repo, bus);
  await Promise.all([worker.executar(), worker.executar()]);
  assert.equal(repo.auditoria.length, 1);
  assert.equal(repo.mensagens.length, 2);
  assert.equal(repo.eventos.get(e.id)!.tentativas, 1);
  falhar = false;
  repo.eventos.get(e.id)!.proxima = 0;
  await worker.executar();
  assert.equal(repo.eventos.get(e.id)!.concluido, true);
  assert.equal(repo.auditoria.length, 1);
  await new NotificadorInterno(repo).atualizar(e);
  assert.equal(repo.mensagens.length, 2);
  await new BarramentoEventos().publicar(e);
});
test('catálogo compartilha consulta, usa cache por até cinco minutos e não oculta indisponibilidade', async () => {
  let tempo = 10000;
  const repo = new Memoria(),
    c = new CatalogoResiliente(repo, () => tempo);
  const valores = await Promise.all([c.listar(), c.listar()]);
  assert.equal(valores[0]!.degradado, false);
  assert.equal((await c.listar()).degradado, false);
  tempo += 6000;
  repo.falharCatalogo = true;
  assert.equal((await c.listar()).profissionais.length, 3);
  assert.equal((await c.listar()).degradado, true);
  tempo += 300001;
  assert.equal((await c.listar()).profissionais.length, 0);
  assert.deepEqual(await new CatalogoResiliente(repo).listar(), {
    profissionais: [],
    degradado: true,
  });
  repo.falharCatalogo = false;
  c.invalidar();
  assert.equal((await c.listar()).degradado, false);
});
