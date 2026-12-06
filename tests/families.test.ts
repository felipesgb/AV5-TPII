import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FabricaAnimacao, FabricaDocumentario, FabricaPublicitario, FabricaPadrao, RegistroFabricas } from '../src/domain/factories.ts';
import type { FabricaProjeto } from '../src/domain/factories.ts';
import { ProjetoAnimacao, ProjetoDocumentario, ProjetoPublicitario, RegistroPrototipos } from '../src/domain/projects.ts';
import { Profissional, evento, ErroDominio } from '../src/domain/model.ts';
import type { DadosProjeto, EspecificacoesProjeto, EventoRecomendacao, Papel } from '../src/domain/model.ts';
import { OrquestradorPadrao } from '../src/domain/orchestrator.ts';
import type { EntregarNotificacao } from '../src/domain/notifications.ts';
import { ValidadorPadrao } from '../src/domain/family-products.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { NotificadorPorProjeto, DespachanteEventos, BarramentoEventos } from '../src/application/events.ts';
import { criarApp } from '../src/http/app.ts';
import { projeto, profissional, produtorId, Memoria } from './fixtures.ts';

const casos: { fabrica: FabricaProjeto; classe: typeof ProjetoDocumentario; captacao: DadosProjeto['captacao'];
  especificacoes: EspecificacoesProjeto; habilidades: Record<string, number>; titulo: string;
  invalido: EspecificacoesProjeto; relatorio: string; papel: Papel }[] = [
  { fabrica: new FabricaDocumentario(), classe: ProjetoDocumentario, papel: 'EDITOR', captacao: 'documentario',
    especificacoes: { tema: 'Rios', entrevistados: ['Ana'] }, habilidades: { pesquisa: 10, entrevista: 10 },
    titulo: 'Equipe de documentário', invalido: { tema: '' }, relatorio: 'Tema: Rios' },
  { fabrica: new FabricaAnimacao(), classe: ProjetoAnimacao, papel: 'ANIMADOR', captacao: 'animacao',
    especificacoes: { tecnica: '3D', software: 'blender', framesPorSegundo: 24, segundosRenderPorFrame: 2 },
    habilidades: { modelagem_3d: 10, blender: 10 }, titulo: 'Equipe de animação',
    invalido: { framesPorSegundo: 0 }, relatorio: 'Renderização estimada (1 worker): 0.80 h' },
  { fabrica: new FabricaPublicitario(), classe: ProjetoPublicitario, papel: 'REDATOR', captacao: 'ficcao',
    especificacoes: { marca: 'Cine', publicoAlvo: 'Estudantes', duracaoMaxima: 3 },
    habilidades: { publicidade: 10, storytelling: 10 }, titulo: 'Equipe de campanha publicitária',
    invalido: { duracaoMaxima: 0.5 }, relatorio: 'Marca: Cine' },
];

for (const caso of casos) {
  const dados = () => projeto({ tipo: caso.fabrica.tipo, captacao: caso.captacao, duracao: 1,
    especificacoes: structuredClone(caso.especificacoes),
    restricoes: { competenciasObrigatorias: { seguranca: 1 } },
    requisitos: [{ papel: caso.papel, peso: 1, competencias: { direcao: 10 } }],
  });
  test(`${caso.fabrica.tipo}: Prototype copia todo o agregado e mantém métodos`, () => {
    const original = caso.fabrica.criarProjeto(dados());
    original.profissionais.push(new Profissional(profissional({
      avaliacoes: [{ produtorId, genero: 'teste', nota: 5, comentario: 'ok', data: '2026-01-01' }],
      historico: [{ projetoId: 'anterior', genero: 'teste', papel: caso.papel }],
    })));
    original.equipe.membros.push({ papel: caso.papel, profissionalId: original.profissionais[0]!.dados.id,
      custo: 100, nota: 1, aceitoProdutor: false, aceitoProfissional: false });
    const antes = JSON.stringify(original);
    const clone = original.clonar();
    assert.ok(clone instanceof caso.classe);
    assert.ok(clone.profissionais[0] instanceof Profissional);
    assert.equal(clone.dados.id, original.dados.id);
    clone.dados.requisitos[0]!.competencias.direcao = 0;
    clone.dados.parametros.tecnico = 99;
    clone.dados.restricoes!.competenciasObrigatorias!.seguranca = 10;
    clone.dados.especificacoes!.entrevistados?.push('Outra pessoa');
    clone.dados.especificacoes!.marca = 'Alterada';
    clone.equipe.membros[0]!.custo = 999;
    clone.profissionais[0]!.dados.competencias.direcao = 0;
    clone.profissionais[0]!.dados.avaliacoes[0]!.nota = 0;
    clone.profissionais[0]!.dados.historico[0]!.genero = 'alterado';
    clone.profissionais[0]!.dados.papeis.push('EDITOR');
    assert.equal(JSON.stringify(original), antes);
    assert.equal(original.profissionais[0]!.aceitar(new ValidadorPadrao()).length, 0);
    const fabrica = (original as ProjetoDocumentario).criarFabrica();
    assert.equal(fabrica.tipo, caso.fabrica.tipo);
    assert.ok(fabrica.criarProjeto(dados()) instanceof caso.classe);
    const registro = new RegistroPrototipos();
    registro.registrar('modelo', original);
    original.dados.requisitos[0]!.peso = 999;
    assert.equal(registro.clonar('modelo').dados.requisitos[0]!.peso, 1);
    registro.clonar('modelo').dados.requisitos.pop();
    const novo = registro.criar('modelo');
    assert.notEqual(novo.dados.id, original.dados.id);
    assert.equal(novo.dados.requisitos.length, 1);
    assert.equal(novo.equipe.membros.length, 0);
    assert.equal(novo.profissionais.length, 0);
    assert.throws(() => registro.criar('modelo', { tipo: 'outra' }), /família/);
  });

  test(`${caso.fabrica.tipo}: fábrica integra validação, ranking, confirmação, relatório e notificação`, async () => {
    const repo = new Memoria();
    const especialista = profissional({ nome: 'Especialista', papeis: [caso.papel], competencias: { direcao: 10, seguranca: 1, ...caso.habilidades } });
    const generalista = profissional({ nome: 'Generalista', papeis: [caso.papel], competencias: { direcao: 10, seguranca: 1 } });
    const inelegivel = profissional({ nome: 'Sem requisito', papeis: [caso.papel], competencias: { direcao: 10, ...caso.habilidades } });
    repo.pessoas = [generalista, inelegivel, especialista];
    const sistema = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
    const p = dados();
    let estado = await sistema.criar(p);
    assert.equal(estado.equipe.status, 'SUGERIDA');
    assert.equal(estado.equipe.membros[0]!.profissionalId, especialista.id);
    assert.equal(estado.projeto.tipo, caso.fabrica.tipo);
    const ranking = caso.fabrica.criarRecomendador().recomendar(p, repo.pessoas).get(caso.papel)!;
    assert.equal(ranking.length, 2);
    assert.ok(ranking[0]!.nota > ranking[1]!.nota);
    estado = await sistema.decidir(p.id, produtorId, estado.versao, caso.papel, 'aceitar');
    estado = await sistema.responder(p.id, estado.convites[0]!.id, especialista.id, estado.versao, true);
    assert.equal(estado.equipe.status, 'CONFIRMADA');
    const relatorio = await sistema.relatorio(p.id, produtorId);
    assert.deepEqual(relatorio.inconsistencias, []);
    assert.ok(relatorio.texto.includes(caso.relatorio), relatorio.texto);
    const bus = new BarramentoEventos();
    bus.adicionarObservador(new NotificadorPorProjeto(repo));
    const despachante = new DespachanteEventos(repo, bus);
    await despachante.executar();
    assert.ok(repo.mensagens.length > 0);
    const gerada = repo.mensagens.find((m) => m.evento.tipo === 'RECOMENDACAO_GERADA')!;
    assert.equal((gerada.evento.dados.notificacao as { titulo: string }).titulo, caso.titulo);
    const quantidade = repo.mensagens.length;
    await despachante.executar();
    await new NotificadorPorProjeto(repo).atualizar(gerada.evento);
    assert.equal(repo.mensagens.length, quantidade, 'Retry não duplica entregas.');
    await assert.rejects(sistema.criar({ ...dados(), especificacoes: { ...caso.especificacoes, ...caso.invalido } }));
    assert.throws(() => caso.fabrica.criarProjeto({ ...p, tipo: 'outra' }), /não cria/);
  });

  test(`${caso.fabrica.tipo}: HTTP aceita família e rejeita suas restrições inválidas`, async (t) => {
    const repo = new Memoria(), app = criarApp(repo);
    t.after(() => app.close());
    const resposta = await app.inject({ method: 'POST', url: '/projetos', payload: dados() });
    assert.equal(resposta.statusCode, 201, resposta.body);
    assert.equal(resposta.json().projeto.tipo, caso.fabrica.tipo);
    const invalido = await app.inject({ method: 'POST', url: '/projetos', payload: {
      ...dados(), especificacoes: { ...caso.especificacoes, ...caso.invalido },
    } });
    assert.ok([400, 422].includes(invalido.statusCode), invalido.body);
  });
}

test('extensão: quarta fábrica aplica regras e preferências próprias pela API', async (t) => {
  const arquivo = new URL('../src/domain/orchestrator.ts', import.meta.url);
  const antes = readFileSync(arquivo, 'utf8');
  class ValidadorVR extends ValidadorPadrao {
    override validarDados(p: DadosProjeto) {
      super.validarDados(p);
      if (p.duracao > 30) throw new ErroDominio('Experiência VR deve durar no máximo 30 minutos.');
    }
  }
  class FabricaVR extends FabricaPadrao {
    override readonly tipo = 'realidade_virtual';
    override criarValidador() { return new ValidadorVR(); }
    override criarRecomendador() {
      const base = super.criarRecomendador();
      return { recomendar: (p: DadosProjeto, pessoas: Parameters<typeof base.recomendar>[1]) => {
        const ranking = base.recomendar(p, pessoas);
        for (const candidatos of ranking.values()) {
          for (const c of candidatos)
            c.nota = 0.25 * c.nota + 0.75 * ((c.profissional.competencias.realidade_virtual ?? 0) / 10);
          candidatos.sort((a, b) => b.nota - a.nota);
        }
        return ranking;
      } };
    }
    override criarNotificador(entregar: EntregarNotificacao) {
      return { nome: 'vr', atualizar: async (e: EventoRecomendacao, signal?: AbortSignal) => {
        await entregar({ ...e, dados: { ...e.dados, notificacao: { titulo: 'Equipe de realidade virtual' } } }, 'vr', signal);
      } };
    }
  }
  const registro = new RegistroFabricas();
  registro.registrar(new FabricaVR());
  const repo = new Memoria();
  const generalista = profissional({ competencias: { direcao: 10 } });
  const especialista = profissional({ competencias: { direcao: 7, realidade_virtual: 10 } });
  repo.pessoas = [generalista, especialista];
  const app = criarApp(repo, false, registro);
  t.after(() => app.close());
  const p = projeto({ duracao: 20, requisitos: [{ papel: 'DIRETOR', peso: 1, competencias: { direcao: 10 } }] });
  const comum = await app.inject({ method: 'POST', url: '/projetos', payload: p });
  assert.equal(comum.statusCode, 201);
  assert.equal(comum.json().equipe.membros[0].profissionalId, generalista.id);
  const vr = await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, id: projeto().id, tipo: 'realidade_virtual' } });
  assert.equal(vr.statusCode, 201, vr.body);
  assert.equal(vr.json().equipe.membros[0].profissionalId, especialista.id);
  const invalido = await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, id: projeto().id, tipo: 'realidade_virtual', duracao: 31 } });
  assert.equal(invalido.statusCode, 422);
  assert.match(invalido.body, /30 minutos/);
  const eventoVR = [...repo.eventos.values()].find((e) => e.evento.dados.projetoId === vr.json().projeto.id)!.evento;
  await new NotificadorPorProjeto(repo, registro).atualizar(eventoVR);
  assert.equal((repo.mensagens[0]!.evento.dados.notificacao as { titulo: string }).titulo, 'Equipe de realidade virtual');
  assert.equal(readFileSync(arquivo, 'utf8'), antes);
  assert.throws(() => registro.registrar(new FabricaVR()), /duplicado/);
});

test('falha de notificação é reagendada e não altera a equipe', async () => {
  const repo = new Memoria(), registro = new RegistroFabricas();
  const e = evento('RECOMENDACAO_GERADA', { atorId: produtorId, destinatarios: [produtorId], tipoProjeto: 'animacao' });
  repo.adicionar(e);
  const original = repo.registrarEntrega.bind(repo);
  let falhar = true;
  repo.registrarEntrega = async (evento: EventoRecomendacao, nome: string) => {
    if (falhar) throw new Error('Indisponível');
    await original(evento, nome);
  };
  const bus = new BarramentoEventos();
  bus.adicionarObservador(new NotificadorPorProjeto(repo, registro));
  const worker = new DespachanteEventos(repo, bus);
  await worker.executar();
  assert.equal(repo.eventos.get(e.id)!.tentativas, 1);
  falhar = false;
  repo.eventos.get(e.id)!.proxima = 0;
  await worker.executar();
  assert.equal(repo.mensagens.length, 1);
  assert.equal(repo.eventos.get(e.id)!.concluido, true);
  const signal = AbortSignal.abort();
  await assert.rejects(registro.obter('animacao').criarNotificador(async () => {}).atualizar(e, signal));
});

test('registros rejeitam nomes vazios e protótipos ausentes', () => {
  const r = new RegistroPrototipos();
  assert.throws(() => r.clonar('ausente'), /não encontrado/);
  assert.throws(() => r.registrar('', new FabricaPadrao().criarProjeto(projeto())), /obrigatório/);
});

test('trocar somente a família muda a preferência no mesmo catálogo', () => {
  const pessoas = casos.map((c) => profissional({ nome: c.fabrica.tipo, papeis: ['EDITOR', 'ANIMADOR', 'REDATOR'],
    competencias: { direcao: 10, ...c.habilidades } }));
  for (const caso of casos) {
    const p = caso.fabrica.criarProjeto(projeto({ tipo: caso.fabrica.tipo, duracao: 1,
      captacao: caso.captacao, requisitos: [{ papel: caso.papel, peso: 1, competencias: { direcao: 10 } }],
    }));
    const equipe = new OrquestradorPadrao(caso.fabrica).orquestrar(p.dados, pessoas);
    assert.equal(pessoas.find((f) => f.id === equipe.membros[0]!.profissionalId)!.nome, caso.fabrica.tipo);
  }
});

test('validação específica cobre metadados, captação e alteração de competências após sugestão', () => {
  const fabrica = new FabricaAnimacao();
  const p = fabrica.criarProjeto(projeto({ tipo: 'animacao', captacao: 'animacao' }));
  const validar = (ajustes: Partial<DadosProjeto>) => fabrica.criarValidador().validarDados({ ...p.dados, ...ajustes });
  assert.throws(() => validar({ tipo: 'documentario' }), /incompatível/);
  assert.throws(() => validar({ captacao: 'ficcao' }), /captação/);
  assert.throws(() => validar({ especificacoes: { ...p.dados.especificacoes, software: '' } }), /software/);
  assert.throws(() => validar({ especificacoes: { ...p.dados.especificacoes, segundosRenderPorFrame: -1 } }), /renderização/);
  assert.throws(() => validar({ restricoes: { competenciasObrigatorias: { blender: 11 } } }), /entre 0 e 10/);
  const doc = new FabricaDocumentario().criarProjeto(projeto({ tipo: 'documentario', captacao: 'documentario' }));
  assert.throws(() => new FabricaDocumentario().criarValidador().validarDados({ ...doc.dados,
    especificacoes: { tema: 'Tema', entrevistados: [''] } }), /entrevistados/);
  const pub = new FabricaPublicitario().criarProjeto(projeto({ tipo: 'publicitario', duracao: 1 }));
  assert.throws(() => new FabricaPublicitario().criarValidador().validarDados({ ...pub.dados,
    especificacoes: { marca: '', publicoAlvo: '', duracaoMaxima: 3 } }), /marca/);
  const f = profissional();
  p.dados.restricoes = { competenciasObrigatorias: { blender: 10 } };
  p.profissionais = [new Profissional(f)];
  p.equipe.membros = [{ papel: 'DIRETOR', profissionalId: f.id, custo: f.precoMedio, nota: 1,
    aceitoProdutor: false, aceitoProfissional: false }];
  assert.ok(p.aceitar(fabrica.criarValidador()).some((erro) => erro.includes('Competências obrigatórias')));
});

test('animação preserva família ao substituir, recusar e reavaliar; aceita novos papéis via HTTP', async (t) => {
  const repo = new Memoria();
  repo.pessoas = [profissional({ papeis: ['ANIMADOR'] }), profissional({ papeis: ['ANIMADOR'] }), profissional({ papeis: ['ANIMADOR'] })];
  const sistema = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  let estado = await sistema.criar(projeto({ tipo: 'animacao', captacao: 'animacao',
    requisitos: [{ papel: 'ANIMADOR', peso: 1, competencias: { direcao: 10 } }],
  }));
  const outro = repo.pessoas.find((f) => f.id !== estado.equipe.membros[0]!.profissionalId)!;
  estado = await sistema.decidir(estado.projeto.id, produtorId, estado.versao, 'ANIMADOR', 'substituir', outro.id);
  assert.equal(estado.equipe.membros[0]!.profissionalId, outro.id);
  const convite = estado.convites.find((c) => c.profissionalId === outro.id && c.status === 'PENDENTE')!;
  estado = await sistema.responder(estado.projeto.id, convite.id, outro.id, estado.versao, false);
  assert.equal(estado.equipe.status, 'SUGERIDA');
  const especificacoes = structuredClone(estado.projeto.especificacoes);
  estado = await sistema.reavaliar(estado.projeto.id, produtorId, estado.versao, { estrategia: 'orcamento' });
  assert.equal(estado.projeto.tipo, 'animacao');
  assert.deepEqual(estado.projeto.especificacoes, especificacoes);
  const app = criarApp(repo);
  t.after(() => app.close());
  const resposta = await app.inject({ method: 'POST', url: '/projetos', payload: projeto({
    tipo: 'animacao', captacao: 'animacao', requisitos: [{ papel: 'ANIMADOR', peso: 1, competencias: { animacao_3d: 10 } }, { papel: 'MODELADOR_3D', peso: 1, competencias: { blender: 10 } }],
  }) });
  assert.equal(resposta.statusCode, 201, resposta.body);
  assert.equal(resposta.json().equipe.status, 'PARCIAL');
  const desconhecido = await app.inject({ method: 'POST', url: '/projetos', payload: projeto({ tipo: 'desconhecido' }) });
  assert.equal(desconhecido.statusCode, 422);
});
