import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarApp } from '../src/http/app.ts';
import { Memoria, projeto, produtorId, profissionalId } from './fixtures.ts';

test('REST: criação, ajustes, convites, relatório e consultas dos observadores', async (t) => {
  const repo = new Memoria(),
    app = criarApp(repo);
  t.after(() => app.close());
  const headers = { 'x-ator-id': produtorId },
    p = projeto();
  assert.equal((await app.inject('/health')).statusCode, 200);
  const criado = await app.inject({ method: 'POST', url: '/projetos', payload: p });
  assert.equal(criado.statusCode, 201, criado.body);
  let estado = criado.json();
  assert.equal(
    (await app.inject({ method: 'GET', url: `/projetos/${p.id}`, headers })).statusCode,
    200,
  );
  assert.match(
    (await app.inject({ method: 'GET', url: `/projetos/${p.id}/relatorio`, headers })).body,
    /Compatibilidade/,
  );
  let resposta = await app.inject({
    method: 'POST',
    url: `/projetos/${p.id}/membros`,
    headers,
    payload: { versao: estado.versao, papel: 'DIRETOR', acao: 'aceitar' },
  });
  assert.equal(resposta.statusCode, 200);
  estado = resposta.json();
  const convite = estado.convites.find(
    (c: { profissionalId: string }) => c.profissionalId === profissionalId,
  );
  resposta = await app.inject({
    method: 'POST',
    url: `/projetos/${p.id}/convites/${convite.id}/resposta`,
    headers: { 'x-ator-id': profissionalId },
    payload: { versao: estado.versao, aceitar: true },
  });
  assert.equal(resposta.statusCode, 200);
  estado.versao = resposta.json().versao;
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: `/projetos/${p.id}/reavaliar`,
        headers,
        payload: { versao: estado.versao, estrategia: 'orcamento' },
      })
    ).statusCode,
    200,
  );
  for (const url of ['/metricas', '/notificacoes', '/auditoria', '/convites'])
    assert.equal((await app.inject({ method: 'GET', url, headers })).statusCode, 200);
});
test('HTTP: identifica o responsável, valida entradas e não expõe erros internos', async (t) => {
  const repo = new Memoria(),
    app = criarApp(repo);
  t.after(() => app.close());
  assert.equal((await app.inject('/metricas')).statusCode, 400);
  assert.equal(
    (await app.inject({ method: 'GET', url: '/metricas', headers: { 'x-ator-id': 'invalido' } }))
      .statusCode,
    400,
  );
  const p = projeto(),
    headers = { 'x-ator-id': produtorId };
  for (const payload of [
    { ...p, segredo: 1 },
    { ...p, inicio: '2027-02-30' },
    { ...p, orcamento: -1 },
    { ...p, requisitos: [] },
  ])
    assert.equal((await app.inject({ method: 'POST', url: '/projetos', payload })).statusCode, 400);
  assert.equal(
    (await app.inject({ method: 'POST', url: '/projetos', payload: { ...p, prazo: '2026-01-01' } }))
      .statusCode,
    422,
  );
  await app.inject({ method: 'POST', url: '/projetos', payload: p });
  assert.equal(
    (
      await app.inject({
        method: 'GET',
        url: `/projetos/${p.id}`,
        headers: { 'x-ator-id': randomUUID() },
      })
    ).statusCode,
    403,
  );
  repo.falharCatalogo = true;
  assert.equal((await app.inject('/health')).statusCode, 503);
  repo.metricas = async () => {
    throw new Error('senha-do-banco');
  };
  const falha = await app.inject({ method: 'GET', url: '/metricas', headers });
  assert.equal(falha.statusCode, 503);
  assert.ok(!falha.body.includes('senha-do-banco'));
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/projetos',
        headers: { 'content-type': 'text/plain' },
        payload: 'x'.repeat(140000),
      })
    ).statusCode,
    413,
  );
});
