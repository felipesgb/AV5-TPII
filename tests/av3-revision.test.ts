import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Memoria, projeto, profissional, catalogo, produtorId } from './fixtures.ts';
import { lerServico } from '../src/domain/services.ts';
import type { DadosServico } from '../src/domain/services.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { FonteProfissionaisSincronizada } from '../src/application/professional-source.ts';
import { criarAdaptadores, AdaptadorLinkedIn } from '../src/infrastructure/adapters.ts';
import { LinkedInSimulado } from '../src/infrastructure/external-simulated.ts';
import type { AdaptadorProfissional } from '../src/application/adapters.ts';
import type { DadosProfissional } from '../src/domain/model.ts';
import { PoliticaDecoradores, RecomendadorBase } from '../src/domain/decorators.ts';
import { criarApp } from '../src/http/app.ts';

function arvore(): DadosServico {
  return { tipo: 'pacote', nome: 'Produção', servicos: projeto().requisitos.map(r => ({
    tipo: 'pacote', nome: `Pacote ${r.papel}`, servicos: [
      { tipo: 'atomico', nome: r.papel === 'DIRETOR' ? 'Direção' : 'Edição', custo: 20000, prazo: 2, requisito: r },
    ],
  })) };
}
function fonte(perfis: DadosProfissional[]): AdaptadorProfissional {
  return new AdaptadorLinkedIn(new LinkedInSimulado(perfis.map(({ id, nome, email, ...attributes }) => ({
    urn: `urn:li:person:${id}`, fullName: nome, contact: email, attributes,
  }))));
}
async function confirmar(s: SistemaRecomendacao, dados = projeto({ servicoPrincipal: arvore() })) {
  let estado = await s.criar(dados);
  for (const membro of [...estado.equipe.membros]) {
    estado = await s.decidir(dados.id, produtorId, estado.versao, membro.papel, 'aceitar');
    const c = estado.convites.find(c => c.profissionalId === membro.profissionalId && c.status === 'PENDENTE')!;
    estado = await s.responder(dados.id, c.id, membro.profissionalId, estado.versao, true);
  }
  assert.equal(estado.equipe.status, 'CONFIRMADA');
  return estado;
}

test('Disponibilidade: subpacotes não podem reservar a mesma pessoa, mesmo com IDs repetidos', () => {
  const s = lerServico(arvore()), p = projeto();
  const versatil = profissional({ papeis: ['DIRETOR', 'EDITOR'] });
  assert.equal(s.disponivel([versatil], p.inicio, p.prazo), false);
  assert.equal(s.disponivel([versatil, structuredClone(versatil)], p.inicio, p.prazo), false);
  const diretor = profissional({ papeis: ['DIRETOR'] });
  // A primeira escolha precisa ser realocada: o versátil deve editar, não dirigir.
  assert.equal(s.disponivel([versatil, diretor], p.inicio, p.prazo), true);
  assert.equal(s.disponivel([versatil, { ...diretor, ativo: false }], p.inicio, p.prazo), false);
  assert.equal(s.disponivel([versatil, { ...diretor, disponivelAte: '2026-01-01' }], p.inicio, p.prazo), false);
});

test('Fonte externa: cria, persiste, confirma e relata sem importação manual; troca invalida catálogo', async () => {
  const repo = new Memoria(); repo.pessoas = [];
  const pessoas = catalogo();
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  const ads = criarAdaptadores(repo);
  s.configurarAdaptadores({ ...ads, profissional: fonte(pessoas) });
  const estado = await confirmar(s);
  assert.equal((await repo.profissionais()).length, pessoas.length);
  const quantidadeEventos = repo.eventos.size;
  s.configurarAdaptadores({ ...ads, profissional: fonte(pessoas.filter(f => f.papeis.includes('EDITOR'))) });
  const novo = await s.criar(projeto());
  assert.deepEqual(novo.equipe.membros.map(m => m.papel), ['EDITOR']);
  assert.equal(repo.eventos.size, quantidadeEventos + 1, 'Perfis iguais não devem gerar novas sincronizações.');
  const r = await s.relatorio(estado.projeto.id, produtorId);
  assert.equal(r.servicos.length, 2);
  assert.ok(r.servicos.every(l => l.profissionalId && l.disponivel));
  assert.deepEqual(r.servicos[1]!.caminho, ['Produção', 'Pacote EDITOR', 'Edição']);
  assert.match(r.texto, /Serviço Produção > Pacote EDITOR > Edição/);
});

test('Fonte externa: remoção ou falha bloqueia confirmação sem alterar estado', async () => {
  const repo = new Memoria();
  let pessoas = catalogo(), offline = false;
  const adaptador: AdaptadorProfissional = { ...fonte(pessoas),
    listarProfissionais: async () => { if (offline) throw new Error('offline'); return structuredClone(pessoas); },
    detalharProfissional: async id => pessoas.find(f => f.id === id)!, registrarAvaliacao: async () => {},
  };
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  s.configurarAdaptadores({ ...criarAdaptadores(repo), profissional: adaptador });
  let estado = await s.criar(projeto());
  for (const m of estado.equipe.membros) estado = await s.decidir(estado.projeto.id, produtorId, estado.versao, m.papel, 'aceitar');
  const [a, b] = estado.convites;
  estado = await s.responder(estado.projeto.id, a!.id, a!.profissionalId, estado.versao, true);
  const versao = estado.versao;
  offline = true;
  await assert.rejects(s.responder(estado.projeto.id, b!.id, b!.profissionalId, versao, true), /indisponível/);
  assert.equal((await s.obter(estado.projeto.id, produtorId)).versao, versao);
  offline = false; pessoas = pessoas.filter(f => f.id !== b!.profissionalId);
  await assert.rejects(s.responder(estado.projeto.id, b!.id, b!.profissionalId, versao, true), /ausente/);
  assert.equal((await s.obter(estado.projeto.id, produtorId)).equipe.status, 'SUGERIDA');
});

test('Fonte externa: falha na atualização conserva apenas o último catálogo provisório da mesma origem', async () => {
  const repo = new Memoria(), pessoas = catalogo();
  let agora = 10000, offline = false;
  const adaptador: AdaptadorProfissional = {
    listarProfissionais: async () => { if (offline) throw new Error('offline'); return pessoas; },
    detalharProfissional: async id => pessoas.find(f => f.id === id)!, registrarAvaliacao: async () => {},
  };
  const origem = new FonteProfissionaisSincronizada(adaptador, repo, () => true);
  const resiliente = new CatalogoResiliente(origem, () => agora);
  assert.equal((await resiliente.listar()).degradado, false);
  offline = true; agora += 6000;
  const provisoria = await resiliente.listar();
  assert.equal(provisoria.degradado, true); assert.equal(provisoria.profissionais.length, pessoas.length);
  const trocado = new CatalogoResiliente(origem, () => agora);
  assert.deepEqual(await trocado.listar(), { profissionais: [], degradado: true });
});

test('Sincronização rejeita IDs duplicados e respostas da fonte substituída', async () => {
  const repo = new Memoria(), f = profissional();
  const duplicada = new FonteProfissionaisSincronizada({ ...fonte([]),
    listarProfissionais: async () => [f, f], detalharProfissional: async () => f, registrarAvaliacao: async () => {},
  }, repo, () => true);
  await assert.rejects(duplicada.profissionais(), /duplicados/);
  let vigente = true, liberar!: (dados: DadosProfissional[]) => void;
  const atraso = new Promise<DadosProfissional[]>(r => { liberar = r; });
  const antiga = new FonteProfissionaisSincronizada({ ...fonte([]),
    listarProfissionais: () => atraso, detalharProfissional: async () => f, registrarAvaliacao: async () => {},
  }, repo, () => vigente);
  const consulta = antiga.profissionais(); vigente = false; liberar([f]);
  await assert.rejects(consulta, /fonte.*mudou/);
  assert.equal((await repo.profissionais()).some(p => p.id === f.id), false);
});

test('Pagamentos: repetição sequencial e concorrente usa uma transação, com isolamento e conflito de chave', async () => {
  const repo = new Memoria(), ads = criarAdaptadores(repo);
  let chamadas = 0;
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  const gateway = ads.pagamento;
  s.configurarAdaptadores({ ...ads, pagamento: {
    efetuarPagamento: async (...args) => { chamadas++; await new Promise(r => setTimeout(r, 5)); return gateway.efetuarPagamento(...args); },
    verificarPagamento: id => gateway.verificarPagamento(id), cancelarPagamento: id => gateway.cancelarPagamento(id),
  } });
  const e = await confirmar(s), [a, b] = e.equipe.membros;
  const [um, dois] = await Promise.all([s.pagar(e.projeto.id, produtorId, a!.profissionalId), s.pagar(e.projeto.id, produtorId, a!.profissionalId)]);
  assert.equal(um.pagamentoId, dois.pagamentoId); assert.equal(chamadas, 1);
  assert.equal((await s.pagar(e.projeto.id, produtorId, a!.profissionalId)).pagamentoId, um.pagamentoId);
  const explicita = await s.pagar(e.projeto.id, produtorId, a!.profissionalId, 'parcela-2');
  assert.notEqual(explicita.pagamentoId, um.pagamentoId);
  await assert.rejects(s.pagar(e.projeto.id, produtorId, b!.profissionalId, 'parcela-2'), /outro pagamento/);
  await assert.rejects(s.pagar(e.projeto.id, randomUUID(), a!.profissionalId), /outro produtor/);
  await s.consultarPagamento(e.projeto.id, produtorId, um.pagamentoId, true);
  assert.equal((await s.pagar(e.projeto.id, produtorId, a!.profissionalId)).status, 'CANCELADO');
  assert.equal(chamadas, 2);
});

test('Pagamentos: falha na consulta de status e troca de gateway não refazem a cobrança', async () => {
  const repo = new Memoria(), ads = criarAdaptadores(repo);
  let chamadas = 0, falhar = true;
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  s.configurarAdaptadores({ ...ads, pagamento: {
    efetuarPagamento: async (...args) => { chamadas++; return ads.pagamento.efetuarPagamento(...args); },
    verificarPagamento: async id => { if (falhar) throw new Error('status offline'); return ads.pagamento.verificarPagamento(id); },
    cancelarPagamento: id => ads.pagamento.cancelarPagamento(id),
  } });
  const e = await confirmar(s), membro = e.equipe.membros[0]!;
  await assert.rejects(s.pagar(e.projeto.id, produtorId, membro.profissionalId, 'pedido'), /status offline/);
  falhar = false; s.configurarAdaptadores(criarAdaptadores(repo, 'google', 'pagseguro'));
  const recuperado = await s.pagar(e.projeto.id, produtorId, membro.profissionalId, 'pedido');
  assert.equal(recuperado.status, 'PAGO'); assert.equal(chamadas, 1);
  assert.match(recuperado.pagamentoId, /^ch_/);
});

test('Pagamentos: erro ambíguo do gateway não é reenviado automaticamente', async () => {
  const repo = new Memoria(), ads = criarAdaptadores(repo);
  let chamadas = 0;
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  s.configurarAdaptadores({ ...ads, pagamento: { ...ads.pagamento,
    efetuarPagamento: async () => { chamadas++; throw new Error('resultado desconhecido'); },
    verificarPagamento: async () => 'PAGO', cancelarPagamento: async () => true,
  } });
  const e = await confirmar(s), membro = e.equipe.membros[0]!;
  await assert.rejects(s.pagar(e.projeto.id, produtorId, membro.profissionalId), /desconhecido/);
  await assert.rejects(s.pagar(e.projeto.id, produtorId, membro.profissionalId), /desconhecido/);
  assert.equal(chamadas, 1);
});

test('Cache: contadores de acerto e falta por produtor, sem expor outros produtores', () => {
  const politica = new PoliticaDecoradores(), base = new RecomendadorBase(), p = projeto(), fs = catalogo();
  const pilha = politica.aplicar(base, ['cache', 'auditoria']);
  pilha.recomendar(p, fs); pilha.recomendar({ ...p, id: randomUUID() }, fs);
  assert.deepEqual(politica.metricas(produtorId), { acertos: 1, falhas: 1, ttlMs: 5000, limiteEntradas: 100 });
  assert.equal(politica.metricas(randomUUID()).acertos, 0);
  const copia = politica.metricas(produtorId); copia.acertos = 99;
  assert.equal(politica.metricas(produtorId).acertos, 1);
});

test('HTTP: fonte externa, relatório por serviço, métricas privadas e repetição do pagamento', async t => {
  const repo = new Memoria(); repo.pessoas = [];
  const ads = { ...criarAdaptadores(repo), profissional: fonte(catalogo()) };
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo)); s.configurarAdaptadores(ads);
  const e = await confirmar(s);
  const app = criarApp(repo, false, undefined, ads); t.after(() => app.close());
  const headers = { 'x-ator-id': produtorId };
  const pedido = { method: 'POST' as const, url: `/projetos/${e.projeto.id}/pagamentos`, headers,
    payload: { profissionalId: e.equipe.membros[0]!.profissionalId, chaveOperacao: 'http-1' } };
  const respostas = await Promise.all([app.inject(pedido), app.inject(pedido)]);
  assert.equal(respostas[0].statusCode, 201, respostas[0].body);
  assert.equal(respostas[0].json().pagamentoId, respostas[1].json().pagamentoId);
  const r = await app.inject({ url: `/projetos/${e.projeto.id}/relatorio`, headers });
  assert.equal(r.json().servicos.length, 2); assert.ok(r.json().servicos[0].disponivel);
  const p = projeto({ decoradores: ['cache'], servicoPrincipal: arvore() });
  assert.equal((await app.inject({ method: 'POST', url: '/projetos', payload: p })).statusCode, 201);
  assert.equal((await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, id: randomUUID() } })).statusCode, 201);
  assert.deepEqual((await app.inject({ url: '/metricas/cache', headers })).json(), { acertos: 1, falhas: 1, ttlMs: 5000, limiteEntradas: 100 });
  assert.equal((await app.inject({ url: '/metricas/cache', headers: { 'x-ator-id': randomUUID() } })).json().acertos, 0);
  assert.equal((await app.inject({ url: '/metricas/cache' })).statusCode, 400);
});
