import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarBanco } from '../src/infrastructure/database.ts';
import { RepositorioPostgres } from '../src/infrastructure/repository.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import {
  BarramentoEventos,
  DespachanteEventos,
  AuditoriaRecomendacao,
  NotificadorEmail,
  NotificadorInterno,
  NotificadorPorProjeto,
} from '../src/application/events.ts';
import { evento } from '../src/domain/model.ts';
import { catalogo, projeto, produtorId, profissionalId } from './fixtures.ts';
import { criarApp } from '../src/http/app.ts';
import { RegistroFabricas } from '../src/domain/factories.ts';
import { randomUUID } from 'node:crypto';
import { criarAdaptadores, AdaptadorLinkedIn } from '../src/infrastructure/adapters.ts';
import { LinkedInSimulado } from '../src/infrastructure/external-simulated.ts';

const url = process.env.TEST_DATABASE_URL;
test(
  'PostgreSQL real: migração, HTTP, rollback, concorrência, reserva e outbox',
  { skip: !url },
  async (t) => {
    if (!new URL(url!).pathname.endsWith('_test'))
      throw new Error('TEST_DATABASE_URL deve apontar para um banco descartável com sufixo _test.');
    const db = criarBanco(url!);
    await db.initialize();
    t.after(async () => {
      if (db.isInitialized) await db.destroy();
    });
    await db.runMigrations();
    await db.query(
      'TRUNCATE auditoria, notificacoes, entregas, eventos, projetos, profissionais CASCADE',
    );
    const repo = new RepositorioPostgres(db),
      s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
    for (const p of catalogo()) await s.cadastrar(p, produtorId);
    // As entidades são persistidas em tabelas relacionadas, sem fotografias do agregado.
    assert.equal(Number((await db.query('SELECT count(*) FROM competencias'))[0].count), 4);
    assert.equal(Number((await db.query('SELECT count(*) FROM avaliacoes'))[0].count), 1);
    assert.equal((await repo.profissionais()).length, 3);
    assert.equal(await repo.obter('00000000-0000-4000-8000-000000000099'), null);
    assert.equal(await repo.saudavel(), true);
    const p = projeto();
    let estado = await s.criar(p);
    const corrida = await Promise.allSettled([
      s.decidir(p.id, produtorId, 1, 'DIRETOR', 'aceitar'),
      s.decidir(p.id, produtorId, 1, 'EDITOR', 'aceitar'),
    ]);
    assert.equal(corrida.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(corrida.filter((r) => r.status === 'rejected').length, 1);
    estado = await s.obter(p.id, produtorId);
    const versao = estado.versao;
    await assert.rejects(
      repo.alterar(p.id, async (atual) => {
        atual!.versao = 99;
        throw new Error('rollback');
      }),
    );
    assert.equal((await repo.obter(p.id))!.versao, versao);
    const eventoDuplicado = (await repo.pendentes(1))[0]!.evento;
    await assert.rejects(
      repo.alterar(p.id, async (atual) => ({
        estado: { ...atual!, versao: 99 },
        eventos: [eventoDuplicado],
      })),
    );
    assert.equal(
      (await repo.obter(p.id))!.versao,
      versao,
      'falha ao inserir evento deve reverter também a equipe',
    );
    for (const m of [...estado.equipe.membros]) {
      if (!m.aceitoProdutor)
        estado = await s.decidir(p.id, produtorId, estado.versao, m.papel, 'aceitar');
      const convite = estado.convites.find((c) => c.profissionalId === m.profissionalId)!;
      estado = await s.responder(p.id, convite.id, m.profissionalId, estado.versao, true);
    }
    assert.equal(estado.equipe.status, 'CONFIRMADA');
    assert.equal(Number((await db.query('SELECT count(*) FROM recomendacoes'))[0].count), 1);
    assert.equal(Number((await db.query('SELECT count(*) FROM membros'))[0].count), 2);
    assert.equal((await repo.metricas(produtorId)).taxaAceitacao, 1);
    assert.equal((await repo.metricas('00000000-0000-4000-8000-999999999999')).taxaAceitacao, 0);
    let conflito = await s.criar(projeto());
    for (const m of conflito.equipe.membros)
      conflito = await s.decidir(
        conflito.projeto.id,
        produtorId,
        conflito.versao,
        m.papel,
        'aceitar',
      );
    const [a, b] = conflito.convites;
    conflito = await s.responder(
      conflito.projeto.id,
      a!.id,
      a!.profissionalId,
      conflito.versao,
      true,
    );
    await assert.rejects(
      s.responder(conflito.projeto.id, b!.id, b!.profissionalId, conflito.versao, true),
      /reservado/,
    );
    assert.equal(
      (await repo.obter(conflito.projeto.id))!.convites.find((c) => c.id === b!.id)!.status,
      'PENDENTE',
    );
    const pendentesProfissional = (await repo.convites(b!.profissionalId)) as {
      convite: { id: string };
      versao: number;
    }[];
    assert.ok(
      pendentesProfissional.some((c) => c.convite.id === b!.id && c.versao === conflito.versao),
    );
    const preparar = async () => {
      let equipe = await s.criar(projeto({ inicio: '2027-06-01', prazo: '2027-07-01' }));
      for (const membro of equipe.equipe.membros)
        equipe = await s.decidir(
          equipe.projeto.id,
          produtorId,
          equipe.versao,
          membro.papel,
          'aceitar',
        );
      const primeiro = equipe.convites[0]!;
      equipe = await s.responder(
        equipe.projeto.id,
        primeiro.id,
        primeiro.profissionalId,
        equipe.versao,
        true,
      );
      return equipe;
    };
    const equipesConcorrentes = await Promise.all([preparar(), preparar()]);
    const confirmacoes = await Promise.allSettled(
      equipesConcorrentes.map((equipe) => {
        const ultimo = equipe.convites[1]!;
        return s.responder(
          equipe.projeto.id,
          ultimo.id,
          ultimo.profissionalId,
          equipe.versao,
          true,
        );
      }),
    );
    assert.equal(
      confirmacoes.filter((r) => r.status === 'fulfilled').length,
      1,
      'agenda admite apenas uma confirmação concorrente',
    );
    assert.equal(confirmacoes.filter((r) => r.status === 'rejected').length, 1);
    const e = evento('TESTE_RETRY', {
      atorId: produtorId,
      destinatarios: [produtorId, produtorId],
    });
    await repo.salvarProfissional((await repo.profissionais())[0]!, e);
    await repo.concluir(e.id, 'falha transitória');
    assert.equal(
      (await repo.pendentes(1000)).some((r) => r.evento.id === e.id),
      false,
    );
    await db.query('UPDATE eventos SET proxima=0 WHERE id=$1', [e.id]);
    const bus = new BarramentoEventos();
    for (const o of [
      new AuditoriaRecomendacao(repo),
      new NotificadorInterno(repo),
      new NotificadorEmail(repo),
    ])
      bus.adicionarObservador(o);
    await new DespachanteEventos(repo, bus).executar();
    assert.equal((await repo.entregas(e.id)).length, 3);
    await Promise.all([repo.registrarEntrega(e, 'interno'), repo.registrarEntrega(e, 'interno')]);
    assert.equal((await repo.entregas(e.id)).length, 3);
    assert.ok((await repo.notificacoes(produtorId)).length > 0);
    assert.ok((await repo.auditar(produtorId)).length > 0);
    assert.equal((await repo.pendentes(1000)).length, 0);
    // Reinicializar conexões não perde eventos ainda não despachados.
    const novo = await s.criar(projeto({ orcamento: 1 }));
    await db.destroy();
    await db.initialize();
    assert.ok((await repo.pendentes(100)).length > 0);
    assert.equal((await repo.obter(novo.projeto.id))!.equipe.status, 'PARCIAL');
    const app = criarApp(repo);
    const resposta = await app.inject({
      method: 'GET',
      url: `/projetos/${p.id}/relatorio`,
      headers: { 'x-ator-id': produtorId },
    });
    assert.equal(resposta.statusCode, 200);
    assert.match(resposta.body, /CONFIRMADA/);
    // ATVII: as três famílias sobrevivem à ida e volta pelo PostgreSQL.
    const fabricas = new RegistroFabricas();
    for (const tipo of ['documentario', 'animacao', 'publicitario']) {
      const fabrica = fabricas.obter(tipo);
      const dados = fabrica.criarProjeto(projeto({ tipo, duracao: 1,
        requisitos: [{ papel: tipo === 'documentario' ? 'EDITOR' : tipo === 'animacao' ? 'ANIMADOR' : 'REDATOR', peso: 1, competencias: { direcao: 10 } }],
        captacao: tipo === 'publicitario' ? 'ficcao' : tipo as 'documentario' | 'animacao',
        restricoes: { competenciasObrigatorias: { direcao: 1 } },
      })).dados;
      const criada = await app.inject({ method: 'POST', url: '/projetos', payload: dados });
      assert.equal(criada.statusCode, 201, criada.body);
      const lida = (await repo.obter(dados.id))!;
      assert.equal(lida.projeto.tipo, tipo);
      assert.deepEqual(lida.projeto.especificacoes, dados.especificacoes);
      assert.deepEqual(lida.projeto.restricoes, dados.restricoes);
      const eventos = (await repo.pendentes(100)).filter((r) => r.evento.dados.projetoId === dados.id);
      assert.equal(eventos.length, 1);
      const notificador = new NotificadorPorProjeto(repo, fabricas);
      await notificador.atualizar(eventos[0]!.evento);
      await notificador.atualizar(eventos[0]!.evento);
      const mensagens = await db.query('SELECT mensagem FROM notificacoes WHERE evento_id=$1 AND canal=$2',
        [eventos[0]!.evento.id, notificador.nome]);
      assert.equal(mensagens.length, new Set(eventos[0]!.evento.dados.destinatarios).size);
      assert.equal(mensagens[0].mensagem.dados.tipoProjeto, tipo);
      assert.ok(mensagens[0].mensagem.dados.notificacao.titulo);
    }
    await t.test('ATVIII: árvore e política persistem após reabrir a conexão', async () => {
      const dados = projeto({ decoradores: ['cache', 'auditoria', 'compressao'] });
      dados.servicoPrincipal = { tipo: 'pacote', nome: 'Produção', servicos: [
        { tipo: 'atomico', nome: 'Direção', custo: 50000, prazo: 2, requisito: dados.requisitos[0]! },
        { tipo: 'pacote', nome: 'Pós-produção', servicos: [
          { tipo: 'atomico', nome: 'Edição', custo: 50000, prazo: 3, requisito: dados.requisitos[1]! },
        ] },
      ] };
      const resposta = await app.inject({ method: 'POST', url: '/projetos', payload: dados });
      assert.equal(resposta.statusCode, 201, resposta.body);
      await db.destroy(); await db.initialize();
      const lida = (await new RepositorioPostgres(db).obter(dados.id))!;
      assert.deepEqual(lida.projeto.servicoPrincipal, dados.servicoPrincipal);
      assert.deepEqual(lida.projeto.decoradores, dados.decoradores);
      const arvore = fabricas.obter().criarProjeto(lida.projeto);
      assert.equal(arvore.calcularCustoTotal(), 100000);
      assert.equal(arvore.servicoPrincipal.obterPrazo(), 3);
      const nova = new SistemaRecomendacao(new RepositorioPostgres(db), new CatalogoResiliente(repo));
      const atualizada = await nova.reavaliar(dados.id, produtorId, lida.versao, { decoradores: ['auditoria', 'cache'] });
      assert.deepEqual(atualizada.projeto.servicoPrincipal, dados.servicoPrincipal);
      assert.deepEqual((await repo.obter(dados.id))!.projeto.decoradores, ['auditoria', 'cache']);
    });
    await t.test('ATVIII revisada: fonte externa sincroniza referências e confirma com PostgreSQL', async () => {
      const pessoas = catalogo().map(f => ({ ...f, id: randomUUID(), email: `${randomUUID()}@example.com` }));
      const origem = new AdaptadorLinkedIn(new LinkedInSimulado(pessoas.map(({ id, nome, email, ...attributes }) => ({
        urn: `urn:li:person:${id}`, fullName: nome, contact: email, attributes,
      }))));
      const externo = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
      externo.configurarAdaptadores({ ...criarAdaptadores(repo), profissional: origem });
      let estado = await externo.criar(projeto({ inicio: '2027-05-01', prazo: '2027-05-20' }));
      assert.equal(estado.equipe.membros.length, 2);
      assert.ok(estado.equipe.membros.every(m => pessoas.some(f => f.id === m.profissionalId)));
      for (const m of [...estado.equipe.membros]) {
        estado = await externo.decidir(estado.projeto.id, produtorId, estado.versao, m.papel, 'aceitar');
        const c = estado.convites.find(c => c.profissionalId === m.profissionalId && c.status === 'PENDENTE')!;
        estado = await externo.responder(estado.projeto.id, c.id, m.profissionalId, estado.versao, true);
      }
      assert.equal((await repo.obter(estado.projeto.id))!.equipe.status, 'CONFIRMADA');
      const repetidos = await Promise.all([
        externo.pagar(estado.projeto.id, produtorId, estado.equipe.membros[0]!.profissionalId),
        externo.pagar(estado.projeto.id, produtorId, estado.equipe.membros[0]!.profissionalId),
      ]);
      assert.equal(repetidos[0]!.pagamentoId, repetidos[1]!.pagamentoId);
    });
    await app.close();
    // down/up também é exercitado apenas neste banco descartável.
    await db.undoLastMigration();
    const antigos = await db.query('SELECT count(*) FROM projetos');
    await db.runMigrations();
    assert.equal((await db.query('SELECT count(*) FROM projetos'))[0].count, antigos[0].count);
    assert.equal((await repo.obter(p.id))!.projeto.tipo, 'padrao');
    await db.destroy();
    assert.equal(await repo.saudavel(), false);
  },
);
