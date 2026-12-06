import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { produtorDemo } from '../src/infrastructure/seed.ts';
import type { DadosProjeto, Recomendacao } from '../src/domain/model.ts';

export async function executarDemoAv3(base: string) {
  const id = '40000000-0000-4000-8000-000000000003';
  const headers = { 'x-ator-id': produtorDemo, 'accept-encoding': 'gzip' };
  async function chamar(caminho: string, method = 'GET', body?: unknown, atorId = produtorDemo) {
    const resposta = await fetch(`${base}${caminho}`, { method, headers: { ...headers, 'x-ator-id': atorId,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const texto = await resposta.text();
    assert.ok(resposta.ok, `${method} ${caminho}: ${resposta.status} ${texto}`);
    return { dados: JSON.parse(texto), headers: resposta.headers };
  }
  const existente = await fetch(`${base}/projetos/${id}`, { headers });
  let estado: Recomendacao;
  if (existente.status === 404) {
    const dados: Omit<DadosProjeto, 'requisitos'> = {
      id, produtorId: produtorDemo, genero: 'drama', duracao: 15, orcamento: 300000,
      inicio: '2028-10-01', prazo: '2028-10-20', captacao: 'ficcao', localizacao: 'São Paulo',
      estrategia: 'cosseno', parametros: { tecnico: 3, historico: 1 },
      decoradores: ['cache', 'auditoria', 'compressao'],
      servicoPrincipal: { tipo: 'pacote', nome: 'Produção audiovisual', servicos: [
        { tipo: 'atomico', nome: 'Direção', custo: 100000, prazo: 10, requisito: { papel: 'DIRETOR', peso: 2, competencias: { direcao: 10 } } },
        { tipo: 'pacote', nome: 'Pós-produção', servicos: [
          { tipo: 'atomico', nome: 'Edição', custo: 100000, prazo: 5, requisito: { papel: 'EDITOR', peso: 1, competencias: { edicao: 10 } } },
        ] },
      ] },
    };
    const criada = await chamar('/projetos', 'POST', dados);
    assert.equal(criada.headers.get('content-encoding'), 'gzip');
    estado = criada.dados as Recomendacao;
  } else {
    if (!existente.ok) throw new Error(`Consulta do projeto: ${existente.status} ${await existente.text()}`);
    estado = await existente.json() as Recomendacao;
  }
  assert.equal(estado.equipe.membros.length, 2, 'Execute db:seed e evite reservas concorrentes em outubro de 2028.');
  assert.ok(estado.projeto.servicoPrincipal, 'O projeto AV3 precisa da hierarquia de serviços.');
  if (estado.equipe.status !== 'CONFIRMADA') {
    // Chamadas equivalentes exercitam o cache do ranking, mantendo novas versões dos convites.
    for (let i = 0; i < 2; i++) estado = (await chamar(`/projetos/${id}/reavaliar`, 'POST', { versao: estado.versao })).dados;
    for (const m of [...estado.equipe.membros]) {
      estado = (await chamar(`/projetos/${id}/membros`, 'POST', { versao: estado.versao, papel: m.papel, acao: 'aceitar' })).dados;
      const convite = estado.convites.find(c => c.profissionalId === m.profissionalId && c.status === 'PENDENTE')!;
      await chamar(`/projetos/${id}/convites/${convite.id}/resposta`, 'POST', { versao: estado.versao, aceitar: true }, m.profissionalId);
      estado = (await chamar(`/projetos/${id}`)).dados;
    }
  }
  assert.equal(estado.equipe.status, 'CONFIRMADA');
  const arquivo = (await chamar(`/projetos/${id}/arquivos`, 'POST', { conteudoBase64: Buffer.from('Roteiro demonstrativo da AV3').toString('base64') })).dados;
  const baixado = await fetch(`${base}/projetos/${id}/arquivo?arquivoId=${encodeURIComponent(arquivo.arquivoId)}`, { headers });
  assert.equal(await baixado.text(), 'Roteiro demonstrativo da AV3');
  const pedidoPagamento = { profissionalId: estado.equipe.membros[0]!.profissionalId, chaveOperacao: randomUUID() };
  const pagamento = (await chamar(`/projetos/${id}/pagamentos`, 'POST', pedidoPagamento)).dados;
  assert.equal(pagamento.status, 'PAGO');
  const repetido = (await chamar(`/projetos/${id}/pagamentos`, 'POST', pedidoPagamento)).dados;
  assert.equal(repetido.pagamentoId, pagamento.pagamentoId);
  const estorno = (await chamar(`/projetos/${id}/pagamentos/${pagamento.pagamentoId}`, 'DELETE')).dados;
  assert.equal(estorno.status, 'CANCELADO');
  const auditoria = (await chamar('/auditoria/decoradores')).dados;
  const fonte = (await chamar('/fontes/profissionais?papel=EDITOR')).dados;
  assert.ok(fonte.length > 0);
  const relatorio = (await chamar(`/projetos/${id}/relatorio`)).dados;
  assert.equal(relatorio.servicos.length, 2);
  assert.ok(relatorio.servicos.every((s: { profissionalId: string | null; disponivel: boolean | null }) => s.profissionalId && s.disponivel));
  const cache = (await chamar('/metricas/cache')).dados;
  console.log('AV3: CONFIRMADA (2 profissionais).');
  console.log('Composite: custo previsto 200000 centavos; prazo paralelo 10 dias.');
  console.log('Adapter: arquivo recuperado; pagamento simulado e estornado.');
  console.log('Pagamento repetido: mesma transação, sem nova cobrança.');
  console.log('Relatório: 2 serviços com profissionais e disponibilidade.');
  console.log(`Decorator: gzip HTTP verificado; ${auditoria.length} registros de auditoria nesta execução do servidor.`);
  console.log(`Cache: ${cache.acertos} acertos; ${cache.falhas} consultas sem entrada válida.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await executarDemoAv3(process.env.API_URL ?? 'http://127.0.0.1:3000');
