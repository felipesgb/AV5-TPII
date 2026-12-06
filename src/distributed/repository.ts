import type { Repositorio, Alteracao, RegistroEvento } from '../application/ports.ts';
import type { DadosProfissional, EventoRecomendacao, Recomendacao } from '../domain/model.ts';
import { ErroDominio } from '../domain/model.ts';
import { agendar, transacao } from './db.ts';
import type { Banco } from './db.ts';
import type { Mensageria } from './mq.ts';

/** Adapter: o domínio da AV3 conserva seus contratos; cada acesso remoto usa AMQP. */
export class RepositorioDistribuido implements Repositorio {
  private banco: Banco;
  private mq: Mensageria;
  constructor(banco: Banco, mq: Mensageria) { this.banco = banco; this.mq = mq; }
  profissionais(): Promise<DadosProfissional[]> { return this.mq.consultar('consulta-profissionais', { acao: 'listar' }); }
  async salvarProfissional(p: DadosProfissional, evento: EventoRecomendacao) {
    await this.mq.consultar('consulta-profissionais', { acao: 'salvar', profissional: p, evento });
  }
  async obter(id: string): Promise<Recomendacao | null> {
    return (await this.banco.query('SELECT estado FROM recomendacoes WHERE id=$1', [id])).rows[0]?.estado ?? null;
  }
  async alterar(id: string, operacao: (atual: Recomendacao | null) => Promise<Alteracao>): Promise<Recomendacao> {
    const anterior = await this.obter(id);
    const versaoAnterior = anterior?.versao;
    if (anterior) {
      try {
        const projeto = await this.mq.consultar('consulta-projetos', { acao: 'obter', id });
        if (projeto.finalizado) throw new ErroDominio('Projeto já finalizado.', 409);
      } catch (e) { if (!(e instanceof ErroDominio) || e.status !== 404) throw e; }
    }
    const { estado, eventos } = await operacao(anterior);
    await transacao(this.banco, async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
      const atual: Recomendacao | undefined = (await c.query('SELECT estado FROM recomendacoes WHERE id=$1', [id])).rows[0]?.estado;
      if (atual?.versao !== versaoAnterior) throw new ErroDominio('A equipe mudou. Recarregue antes de tentar novamente.', 409);
      if (estado.equipe.status === 'CONFIRMADA') await this.mq.consultar('consulta-profissionais', { acao: 'reservar', estado });
      await c.query('INSERT INTO recomendacoes(id,estado) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET estado=EXCLUDED.estado', [id, JSON.stringify(estado)]);
      // Commit local e outbox são atômicos. Projetos é o proprietário do ciclo de vida;
      // este documento é a fotografia da recomendação e de seus convites.
      await agendar(c, `${id}:${estado.versao}`, 'consulta-projetos', { acao: 'sincronizar', estado, eventos });
      for (const e of eventos) await c.query('INSERT INTO auditoria(id,ator,dados) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [e.id, e.dados.atorId, JSON.stringify(e)]);
    });
    return estado;
  }
  async pendentes(): Promise<RegistroEvento[]> { return []; }
  async registrarEntrega(): Promise<void> { throw new Error('Entregas pertencem ao serviço de notificações.'); }
  async entregas(): Promise<string[]> { return []; }
  async concluir(): Promise<void> { throw new Error('Outbox é gerenciada pelo despachante distribuído.'); }
  notificacoes(destinatario: string): Promise<unknown[]> { return this.mq.consultar('consulta-notificacoes', { destinatario }); }
  async convites(profissionalId: string): Promise<unknown[]> {
    const { rows } = await this.banco.query(`SELECT c AS convite,(estado->>'versao')::int AS versao FROM recomendacoes,
      LATERAL jsonb_array_elements(estado->'convites') c WHERE c->>'profissionalId'=$1 AND c->>'status'='PENDENTE'`, [profissionalId]);
    return rows;
  }
  async auditar(ator: string): Promise<unknown[]> { return (await this.banco.query('SELECT dados FROM auditoria WHERE ator=$1 ORDER BY id LIMIT 200', [ator])).rows; }
  async metricas(produtorId: string) {
    const { rows } = await this.banco.query(`SELECT c->>'status' AS status FROM recomendacoes,
      LATERAL jsonb_array_elements(estado->'convites') c WHERE estado->'projeto'->>'produtorId'=$1`, [produtorId]);
    const aceitos = rows.filter(r => r.status === 'ACEITO').length;
    const recusados = rows.filter(r => r.status === 'RECUSADO').length;
    return { convites: rows.length, aceitos, recusados, taxaAceitacao: aceitos + recusados ? aceitos / (aceitos + recusados) : 0 };
  }
  async saudavel() {
    try { await this.banco.query('SELECT 1'); return await this.mq.saudavel(); } catch { return false; }
  }
}
