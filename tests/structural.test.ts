import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { projeto, catalogo, Memoria, produtorId } from './fixtures.ts';
import { ServicoAtomico, PacoteServico, lerServico, normalizarServicos } from '../src/domain/services.ts';
import type { DadosServico } from '../src/domain/services.ts';
import { Projeto } from '../src/domain/model.ts';
import { equipeVazia } from '../src/domain/projects.ts';
import { RecomendadorBase, CacheDecorator, AuditoriaDecorator, CompressaoDecorator, PoliticaDecoradores } from '../src/domain/decorators.ts';
import type { NomeDecorator, RegistroAuditoria, RegistroCompressao } from '../src/domain/decorators.ts';
import { criarAdaptadores, AdaptadorLinkedIn } from '../src/infrastructure/adapters.ts';
import { LinkedInSimulado } from '../src/infrastructure/external-simulated.ts';
import { SistemaRecomendacao } from '../src/application/service.ts';
import { CatalogoResiliente } from '../src/application/ports.ts';
import { criarApp } from '../src/http/app.ts';

function arvore(): DadosServico {
  const [direcao, edicao] = projeto().requisitos;
  return { tipo: 'pacote', nome: 'Produção', servicos: [
    { tipo: 'atomico', nome: 'Direção', custo: 50000, prazo: 10, requisito: direcao! },
    { tipo: 'pacote', nome: 'Pós-produção', servicos: [
      { tipo: 'atomico', nome: 'Edição', custo: 30000, prazo: 5, requisito: edicao! },
    ] },
  ] };
}

test('Composite: custo, prazo paralelo, delegação no projeto e independência do clone', () => {
  const p = new Projeto(projeto({ servicoPrincipal: arvore() }), equipeVazia(), []);
  assert.equal(p.calcularCustoTotal(), 80000);
  assert.equal(p.servicoPrincipal.obterPrazo(), 10);
  p.servicoPrincipal.validar();
  assert.equal(p.servicoPrincipal.listarSubservicos().length, 2);
  const copia = p.clonar();
  (copia.dados.servicoPrincipal as Extract<DadosServico, { tipo: 'pacote' }>).servicos.pop();
  assert.equal(p.calcularCustoTotal(), 80000);
  assert.equal(copia.calcularCustoTotal(), 50000);
  assert.equal(p.servicoPrincipal.disponivel(catalogo(), '2027-01-01', '2027-02-01'), true);
  assert.equal(p.servicoPrincipal.disponivel(catalogo().filter(f => !f.papeis.includes('EDITOR')), '2027-01-01', '2027-02-01'), false);
  const normalizado = normalizarServicos(p.dados);
  const recursivo = p.servicoPrincipal.recomendar(normalizado, catalogo(), new RecomendadorBase());
  assert.deepEqual([...recursivo.keys()], ['DIRETOR', 'EDITOR']);
});

test('Composite: profundidade, ciclos, duplicação de papéis e cronograma inválido', () => {
  const a = new PacoteServico('A'), b = new PacoteServico('B'); a.adicionar(b);
  assert.throws(() => b.adicionar(a), /ciclos/);
  assert.throws(() => a.adicionar(a), /ciclos/);
  a.remover(b); assert.throws(() => a.validar(), /precisa/);
  const leaf: DadosServico = { tipo: 'atomico', nome: 'Direção', custo: 20, prazo: 1, requisito: projeto().requisitos[0]! };
  let deep: DadosServico = leaf;
  for (let i = 0; i < 10; i++) deep = { tipo: 'pacote', nome: 'Nível', servicos: [deep] };
  assert.equal(lerServico(deep).calcularCusto(), 20);
  for (let i = 0; i < 8; i++) deep = { tipo: 'pacote', nome: 'Nível', servicos: [deep] };
  assert.throws(() => lerServico(deep), /16 níveis/);
  assert.throws(() => lerServico({ tipo: 'pacote', nome: 'Repetido', servicos: [leaf, leaf] }).validar(), /repetidos/);
  assert.throws(() => normalizarServicos(projeto({ servicoPrincipal: arvore(), prazo: '2027-01-03' })), /cronograma/);
  assert.throws(() => normalizarServicos(projeto({ servicoPrincipal: arvore(), orcamento: 100 })), /orçamento/);
  assert.throws(() => new ServicoAtomico({ ...leaf, custo: -1 }).validar(), /inválido/);
});

test('Decorator: cache evita recomputação, reduz latência e não devolve referências mutáveis', () => {
  let chamadas = 0, agora = 100;
  const base = new RecomendadorBase();
  const lento = { recomendar: (...args: Parameters<typeof base.recomendar>) => {
    chamadas++; const fim = performance.now() + 12; while (performance.now() < fim) { /* carga controlada */ }
    return base.recomendar(...args);
  } };
  const cache = new CacheDecorator(lento, 100, () => agora);
  const p = projeto(), fs = catalogo();
  const inicio = performance.now(); const primeiro = cache.recomendar(p, fs); const miss = performance.now() - inicio;
  const tempos: number[] = [];
  for (let i = 0; i < 5; i++) { const t = performance.now(); cache.recomendar(p, fs); tempos.push(performance.now() - t); }
  assert.equal(chamadas, 1); assert.ok(tempos.sort((a, b) => a - b)[2]! < miss);
  primeiro.clear(); assert.ok(cache.recomendar(p, fs).size > 0);
  agora = 201; cache.recomendar(p, fs); assert.equal(chamadas, 2);
  fs[0]!.precoMedio++; cache.recomendar(p, fs); assert.equal(chamadas, 3);
  cache.recomendar({ ...p, produtorId: randomUUID() }, fs); assert.equal(chamadas, 4);
  cache.recomendar({ ...p, id: randomUUID() }, fs); assert.equal(chamadas, 4);
});

test('Decorator: auditoria registra sucesso, falha e duração; compressão preserva ranking', () => {
  const registros: RegistroAuditoria[] = [], compressao: RegistroCompressao[] = [];
  const base = new RecomendadorBase(), p = projeto(), fs = catalogo();
  const pilha = new AuditoriaDecorator(new CompressaoDecorator(new CacheDecorator(base), r => compressao.push(r)), r => registros.push(r));
  assert.deepEqual(pilha.recomendar(p, fs), base.recomendar(p, fs));
  pilha.recomendar(p, fs);
  assert.equal(registros.length, 2); assert.ok(registros.every(r => r.sucesso && r.duracaoMs >= 0));
  assert.ok(compressao.every(r => r.comprimido < r.original));
  assert.ok(JSON.parse(gunzipSync(compressao[0]!.dados).toString()).length > 0);
  const falho = new AuditoriaDecorator({ recomendar: () => { throw new Error('falha base'); } }, r => registros.push(r));
  assert.throws(() => falho.recomendar(p, fs), /falha base/);
  assert.equal(registros.at(-1)!.sucesso, false);
});

test('Decorator: diferentes ordens preservam resultados e alteram o que a auditoria observa', () => {
  const p = projeto(), fs = catalogo(), base = new RecomendadorBase();
  const ordens: NomeDecorator[][] = [['cache', 'auditoria', 'compressao'], ['compressao', 'auditoria', 'cache']];
  for (const ordem of ordens) {
    const politica = new PoliticaDecoradores(); const pilha = politica.aplicar(base, ordem);
    assert.deepEqual(pilha.recomendar(p, fs), base.recomendar(p, fs)); pilha.recomendar(p, fs);
    assert.equal(politica.consultar(p.produtorId).length, ordem.at(-1) === 'cache' ? 1 : 2);
    assert.equal(politica.consultar(randomUUID()).length, 0);
  }
  assert.throws(() => new PoliticaDecoradores().aplicar(base, ['cache', 'cache']), /repetidos/);
});

for (const [armazenamento, pagamento] of [['s3', 'stripe'], ['google', 'pagseguro']] as const) {
  test(`Adapter integrado: ${armazenamento}/${pagamento}, arquivos e pagamento pelo mesmo sistema`, async () => {
    const repo = new Memoria(), s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
    s.configurarAdaptadores(criarAdaptadores(repo, armazenamento, pagamento));
    let estado = await s.criar(projeto({ servicoPrincipal: arvore(), decoradores: ['cache', 'auditoria'] }));
    const id = estado.projeto.id, conteudo = Buffer.from([0, 1, 2, 200, 255]);
    const arquivoId = await s.salvarArquivo(id, produtorId, conteudo);
    assert.deepEqual(await s.recuperarArquivo(id, produtorId, arquivoId), conteudo);
    assert.deepEqual(await s.listarArquivos(id, produtorId), [arquivoId]);
    await assert.rejects(s.recuperarArquivo(id, produtorId, 'outro/arquivo'), /outro projeto/);
    await assert.rejects(s.listarArquivos(id, randomUUID()), /outro produtor/);
    await assert.rejects(s.pagar(id, produtorId, estado.equipe.membros[0]!.profissionalId), /confirmada/);
    for (const m of [...estado.equipe.membros]) {
      estado = await s.decidir(id, produtorId, estado.versao, m.papel, 'aceitar');
      const convite = estado.convites.find(c => c.profissionalId === m.profissionalId)!;
      estado = await s.responder(id, convite.id, m.profissionalId, estado.versao, true);
    }
    const pago = await s.pagar(id, produtorId, estado.equipe.membros[0]!.profissionalId);
    assert.equal(pago.status, 'PAGO');
    // Troca a instância sem mudar a regra de negócio e preserva a origem do pagamento antigo.
    s.configurarAdaptadores(criarAdaptadores(repo, armazenamento === 's3' ? 'google' : 's3', pagamento === 'stripe' ? 'pagseguro' : 'stripe'));
    assert.equal((await s.consultarPagamento(id, produtorId, pago.pagamentoId, true)).status, 'CANCELADO');
    assert.equal((await s.consultarPagamento(id, produtorId, pago.pagamentoId, true)).status, 'CANCELADO');
    await assert.rejects(s.consultarPagamento(id, produtorId, 'inexistente'), /não encontrado/);
    const novo = await s.salvarArquivo(id, produtorId, conteudo);
    assert.deepEqual(await s.recuperarArquivo(id, produtorId, novo), conteudo);
  });
}

test('Adapter profissional: LinkedIn traduz dados, avaliações e importação persistida no catálogo', async () => {
  const repo = new Memoria(), fs = structuredClone(repo.pessoas);
  const api = new LinkedInSimulado(fs.map(({ id, nome, email, ...attributes }) => ({ urn: `urn:li:person:${id}`, fullName: nome, contact: email, attributes })));
  const linkedin = new AdaptadorLinkedIn(api), interno = criarAdaptadores(repo).profissional;
  assert.deepEqual(await linkedin.listarProfissionais({ papel: 'EDITOR' }), await interno.listarProfissionais({ papel: 'EDITOR' }));
  const id = fs[0]!.id;
  const avaliacao = { produtorId, genero: 'drama', nota: 5, comentario: 'Ótimo', data: '2026-10-30' };
  await linkedin.registrarAvaliacao(id, avaliacao);
  assert.equal((await linkedin.detalharProfissional(id)).avaliacoes.length, 1);
  const s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  s.configurarAdaptadores({ ...criarAdaptadores(repo), profissional: linkedin });
  await s.importarProfissional(id, produtorId);
  assert.equal((await repo.profissionais()).find(p => p.id === id)!.avaliacoes.length, 1);
  await interno.registrarAvaliacao(id, avaliacao);
  assert.equal((await interno.detalharProfissional(id)).avaliacoes.length, 2);
  await assert.rejects(linkedin.detalharProfissional(randomUUID()), /não encontrado/);
  await assert.rejects(interno.detalharProfissional(randomUUID()), /não encontrado/);
});

test('HTTP: hierarquia sem requisitos antigos, gzip real, auditoria, arquivos e validação', async t => {
  const app = criarApp(new Memoria()); t.after(() => app.close());
  const p: Partial<ReturnType<typeof projeto>> = projeto({ servicoPrincipal: arvore(), decoradores: ['cache', 'auditoria', 'compressao'] });
  delete p.requisitos;
  const criado = await app.inject({ method: 'POST', url: '/projetos', payload: p, headers: { 'accept-encoding': 'gzip' } });
  assert.equal(criado.statusCode, 201, criado.body); assert.equal(criado.headers['content-encoding'], 'gzip');
  const estado = JSON.parse(gunzipSync(criado.rawPayload).toString());
  assert.equal(estado.projeto.requisitos.length, 2); assert.deepEqual(estado.projeto.servicoPrincipal, arvore());
  const headers = { 'x-ator-id': produtorId }, id = estado.projeto.id;
  const arquivo = await app.inject({ method: 'POST', url: `/projetos/${id}/arquivos`, headers, payload: { conteudoBase64: Buffer.from('roteiro').toString('base64') } });
  assert.equal(arquivo.statusCode, 201, arquivo.body);
  const salvo = await app.inject({ url: `/projetos/${id}/arquivo?arquivoId=${encodeURIComponent(arquivo.json().arquivoId)}`, headers });
  assert.equal(salvo.body, 'roteiro');
  assert.equal((await app.inject({ url: '/auditoria/decoradores', headers })).json().length, 1);
  assert.equal((await app.inject({ url: '/auditoria/decoradores', headers: { 'x-ator-id': randomUUID() } })).json().length, 0);
  const invalido = await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, id: randomUUID(), servicoPrincipal: { tipo: 'atomico' } } });
  assert.equal(invalido.statusCode, 400);
  const semGzip = await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, id: randomUUID() }, headers: { 'accept-encoding': 'gzip;q=0, *;q=1' } });
  assert.equal(semGzip.statusCode, 201); assert.equal(semGzip.headers['content-encoding'], undefined);
  const fonte = await app.inject({ url: '/fontes/profissionais?papel=EDITOR', headers });
  assert.equal(fonte.statusCode, 200); assert.equal(fonte.json().length, 1);
  const importado = await app.inject({ method: 'POST', url: `/fontes/profissionais/${fonte.json()[0].id}/importar`, headers });
  assert.equal(importado.statusCode, 200);
  const reavaliado = await app.inject({ method: 'POST', url: `/projetos/${id}/reavaliar`, headers,
    payload: { versao: estado.versao, decoradores: ['compressao', 'auditoria', 'cache'] } });
  assert.equal(reavaliado.statusCode, 200, reavaliado.body);
  assert.deepEqual(reavaliado.json().projeto.decoradores, ['compressao', 'auditoria', 'cache']);
});

test('Composite: alterações pelo atributo servicoPrincipal são clonadas e delegadas', () => {
  const p = new Projeto(projeto(), equipeVazia(), []);
  p.servicoPrincipal = lerServico(arvore());
  const root = p.servicoPrincipal as PacoteServico;
  root.remover(root.listarSubservicos()[1]!);
  assert.equal(p.calcularCustoTotal(), 50000);
  assert.equal(p.clonar().calcularCustoTotal(), 50000);
});

test('Adapter: falhas e valores inválidos propagam sem inventar sucesso', async () => {
  const repo = new Memoria(), s = new SistemaRecomendacao(repo, new CatalogoResiliente(repo));
  const estado = await s.criar(projeto());
  await assert.rejects(s.salvarArquivo(estado.projeto.id, produtorId, Buffer.from('x')), /Configure/);
  const ads = criarAdaptadores(repo);
  await assert.rejects(ads.pagamento.efetuarPagamento(1.5, 'a', 'b'), /centavos/);
  await assert.rejects(ads.pagamento.verificarPagamento('ausente'), /não encontrado/);
  await assert.rejects(ads.armazenamento.recuperarArquivo('ausente'), /não encontrado/);
  assert.throws(() => criarAdaptadores(repo, 'desconhecido'), /inválido/);
  s.configurarAdaptadores({ ...ads, armazenamento: { ...ads.armazenamento,
    salvarArquivo: async () => { throw new Error('provedor offline'); },
    listarArquivos: async () => [], recuperarArquivo: async () => Buffer.alloc(0),
  } });
  await assert.rejects(s.salvarArquivo(estado.projeto.id, produtorId, Buffer.from('x')), /offline/);
});
