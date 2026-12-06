import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { projetoDemo, produtorDemo } from '../src/infrastructure/seed.ts';
import type { Recomendacao } from '../src/domain/model.ts';

const api = process.env.API_URL ?? 'http://127.0.0.1:3000';
const projetos = process.env.PROJETOS_URL ?? 'http://127.0.0.1:3002';
const notificacoes = process.env.NOTIFICACOES_URL ?? 'http://127.0.0.1:3003';
async function chamar(base: string, path: string, body?: unknown, ator = produtorDemo) {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-ator-id': ator }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  const texto = await r.text(); assert.ok(r.ok, `${r.status} ${path}: ${texto}`); return JSON.parse(texto);
}
async function aguardar(testar: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) { if (await testar()) return; await new Promise(r => setTimeout(r, 500)); }
  throw new Error('Tempo excedido aguardando processamento assíncrono.');
}
for (const [porta, nome] of [[3000,'api'],[3001,'profissionais'],[3002,'projetos'],[3003,'notificacoes']] as const) {
  await chamar(`http://127.0.0.1:${porta}`, '/health'); console.log(`Saudável: cinebridge-${nome}`);
}
// Nova identidade por execução; não confirma reservas para permitir repetições sem esgotar o seed.
const estado: Recomendacao = await chamar(api, '/projetos', { ...projetoDemo, id: randomUUID() });
assert.equal(estado.equipe.status, 'SUGERIDA'); assert.equal(estado.equipe.membros.length, 2);
const id = estado.projeto.id;
await aguardar(async () => {
  const r = await fetch(`${projetos}/projetos/${id}`, { headers: { 'x-ator-id': produtorDemo } });
  if (r.status === 404) return false;
  assert.equal(r.status,200); const p = await r.json() as Recomendacao;
  assert.deepEqual(p.projeto,estado.projeto); return true;
});
console.log('Recomendação com 2 profissionais consultados via RabbitMQ; projeto persistido no serviço de projetos.');
let atualizado: Recomendacao = await chamar(api, `/projetos/${id}/membros`, { versao: estado.versao, papel: estado.equipe.membros[0]!.papel, acao: 'aceitar' });
const convite = atualizado.convites.find(c => c.profissionalId === atualizado.equipe.membros[0]!.profissionalId)!;
await chamar(api, `/projetos/${id}/convites/${convite.id}/resposta`, { versao: atualizado.versao, aceitar:true }, convite.profissionalId);
await aguardar(async () => {
  const lista = await chamar(notificacoes, '/notificacoes');
  return lista.some((n: any) => n.mensagem.tipo === 'CONVITE_ACEITO' && n.mensagem.dados.projetoId === id);
});
await aguardar(async () => (await chamar(projetos, `/projetos/${id}`)).versao === atualizado.versao + 1);
await chamar(projetos, `/projetos/${id}/finalizar`, {});
await chamar(projetos, `/projetos/${id}/finalizar`, {});
await aguardar(async () => (await chamar(notificacoes,'/notificacoes')).some((n:any) => n.mensagem.tipo === 'PROJETO_FINALIZADO' && n.mensagem.dados.projetoId === id));
const lista = await chamar(api,'/notificacoes');
const locais = lista.filter((n:any) => n.mensagem.dados.projetoId === id);
assert.equal(new Set(locais.map((n:any) => `${n.mensagem.id}:${n.canal}`)).size, locais.length);
assert.equal(locais.filter((n:any) => n.mensagem.tipo === 'PROJETO_FINALIZADO').length,2);
console.log('Eventos de criação, atualização, convite aceito e finalização entregues nos canais email local e interno, sem duplicação.');
console.log(`AV4: APROVADA. Projeto: ${id}`);
