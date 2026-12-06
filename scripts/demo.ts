import { randomUUID } from 'node:crypto';
import { projetoDemo } from '../src/infrastructure/seed.ts';
import type { Recomendacao } from '../src/domain/model.ts';

const base = process.env.API_URL ?? 'http://127.0.0.1:3000';
async function chamar(caminho: string, atorId: string, corpo?: unknown): Promise<Recomendacao> {
  const resposta = await fetch(`${base}${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { 'x-ator-id': atorId, 'content-type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = await resposta.json();
  if (!resposta.ok) throw new Error(`${resposta.status}: ${JSON.stringify(dados)}`);
  return dados as Recomendacao;
}
const produtor = projetoDemo.produtorId;
let estado = await chamar('/projetos', produtor, { ...projetoDemo, id: randomUUID() });
console.log('Equipe sugerida:', estado.equipe);
for (const membro of [...estado.equipe.membros]) {
  estado = await chamar(`/projetos/${estado.projeto.id}/membros`, produtor, {
    versao: estado.versao,
    papel: membro.papel,
    acao: 'aceitar',
  });
  const convite = estado.convites.find(
    (c) => c.profissionalId === membro.profissionalId && c.status === 'PENDENTE',
  )!;
  await chamar(
    `/projetos/${estado.projeto.id}/convites/${convite.id}/resposta`,
    membro.profissionalId,
    { versao: estado.versao, aceitar: true },
  );
  estado = await chamar(`/projetos/${estado.projeto.id}`, produtor);
}
console.log('Equipe final:', estado.equipe);
console.log(await chamar(`/projetos/${estado.projeto.id}/relatorio`, produtor));
