import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { produtorDemo } from '../src/infrastructure/seed.ts';
import type { Recomendacao } from '../src/domain/model.ts';

export async function executarDemoFamilias(base: string): Promise<void> {
  async function chamar<T>(caminho: string, ator = produtorDemo, corpo?: unknown): Promise<T> {
    const resposta = await fetch(`${base}${caminho}`, {
      method: corpo ? 'POST' : 'GET', headers: { 'x-ator-id': ator, 'content-type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(10000),
    });
    if (!resposta.ok) throw new Error(`${resposta.status} ${caminho}: ${await resposta.text()}`);
    return await resposta.json() as T;
  }
  const { modelos } = await chamar<{ modelos: { nome: string }[] }>('/projetos/modelos');
  console.log('Modelos disponíveis:', modelos.map((m) => m.nome).join(', '));
  for (const [i, nome] of ['documentario', 'animacao', 'publicitario'].entries()) {
    // IDs exclusivos desta demonstração permitem repetir e retomar sem novas reservas.
    const id = `30000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    const consulta = await fetch(`${base}/projetos/${id}`, {
      headers: { 'x-ator-id': produtorDemo }, signal: AbortSignal.timeout(10000),
    });
    let estado: Recomendacao;
    if (consulta.status === 404) {
      estado = await chamar(`/projetos/modelos/${nome}`, produtorDemo, {
        id, produtorId: produtorDemo, inicio: '2027-09-01', prazo: '2027-09-30',
        orcamento: 200000, localizacao: 'São Paulo',
      });
    } else {
      if (!consulta.ok) throw new Error(`Falha ao retomar demonstração: ${consulta.status}`);
      estado = await consulta.json() as Recomendacao;
      assert.equal(estado.projeto.tipo, nome);
    }
    assert.notEqual(estado.equipe.status, 'PARCIAL', 'Execute npm run db:seed antes da demonstração.');
    if (estado.equipe.status !== 'CONFIRMADA') {
      for (const pessoa of [...estado.equipe.membros]) {
        let membro = estado.equipe.membros.find((m) => m.papel === pessoa.papel)!;
        if (!membro.aceitoProdutor) estado = await chamar(`/projetos/${id}/membros`, produtorDemo,
          { versao: estado.versao, papel: membro.papel, acao: 'aceitar' });
        membro = estado.equipe.membros.find((m) => m.papel === pessoa.papel)!;
        if (!membro.aceitoProfissional) {
          const convite = estado.convites.find((c) => c.profissionalId === membro.profissionalId && c.status === 'PENDENTE');
          assert.ok(convite, 'A demonstração exige convite pendente.');
          await chamar(`/projetos/${id}/convites/${convite.id}/resposta`, membro.profissionalId,
            { versao: estado.versao, aceitar: true });
          estado = await chamar(`/projetos/${id}`);
        }
      }
    }
    assert.equal(estado.equipe.status, 'CONFIRMADA');
    const relatorio = await chamar<{ texto: string; inconsistencias: string[] }>(`/projetos/${id}/relatorio`);
    assert.deepEqual(relatorio.inconsistencias, []);
    console.log(`\n${nome}: CONFIRMADA (${estado.equipe.membros.length} profissionais)\n${relatorio.texto}`);
    let notificadas = false;
    for (let tentativa = 0; tentativa < 20 && !notificadas; tentativa++) {
      const mensagens = await chamar<{ mensagem: { tipo: string; dados: { projetoId: string; notificacao?: unknown } } }[]>('/notificacoes');
      notificadas = mensagens.some((m) => m.mensagem.tipo === 'EQUIPE_CONFIRMADA' && m.mensagem.dados.projetoId === id && m.mensagem.dados.notificacao);
      if (!notificadas) await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(notificadas, 'Notificação específica não encontrada; confira o despachante de eventos.');
    console.log('Notificação da família persistida.');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  await executarDemoFamilias(process.env.API_URL ?? 'http://127.0.0.1:3000');
