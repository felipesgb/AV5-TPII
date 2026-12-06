import type { DataSource, EntityManager } from 'typeorm';
import { In } from 'typeorm';
import { randomUUID } from 'node:crypto';
import type { Alteracao, RegistroEvento, Repositorio } from '../application/ports.ts';
import type { DadosProfissional, EventoRecomendacao, Recomendacao } from '../domain/model.ts';
import { ErroDominio, Profissional } from '../domain/model.ts';
import { RegistroFabricas } from '../domain/factories.ts';
import {
  ProfissionalSchema,
  ProjetoSchema,
  EventoSchema,
  CompetenciaSchema,
  AvaliacaoSchema,
  HistoricoSchema,
  RequisitoSchema,
  RecomendacaoSchema,
  EquipeSchema,
  MembroSchema,
  ConviteSchema,
} from './entities.ts';

export class RepositorioPostgres implements Repositorio {
  private banco: DataSource;
  private fabricas: RegistroFabricas;
  constructor(banco: DataSource, fabricas = new RegistroFabricas()) {
    this.banco = banco;
    this.fabricas = fabricas;
  }
  private async eventos(m: EntityManager, eventos: EventoRecomendacao[]): Promise<void> {
    if (eventos.length)
      await m
        .getRepository(EventoSchema)
        .insert(eventos.map((evento) => ({ id: evento.id, evento })));
  }
  async profissionais(): Promise<DadosProfissional[]> {
    return this.banco.transaction('REPEATABLE READ', (m) => this.lerProfissionais(m));
  }
  private async lerProfissionais(m: EntityManager, ids?: string[]): Promise<DadosProfissional[]> {
    const registros = await m
      .getRepository(ProfissionalSchema)
      .find(ids ? { where: { id: In(ids) } } : {});
    const filtro = ids ? { where: { profissionalId: In(ids) } } : {};
    const competencias = await m.getRepository(CompetenciaSchema).find(filtro);
    const avaliacoes = await m
      .getRepository(AvaliacaoSchema)
      .find({ ...filtro, order: { data: 'ASC', id: 'ASC' } });
    const historicos = await m.getRepository(HistoricoSchema).find(filtro);
    const pessoas = new Map(
      registros.map((r) => [
        r.id,
        { ...r, competencias: {}, avaliacoes: [], historico: [] } as DadosProfissional,
      ]),
    );
    for (const c of competencias) pessoas.get(c.profissionalId)!.competencias[c.nome] = c.nivel;
    for (const { id: _id, profissionalId, ...a } of avaliacoes)
      pessoas.get(profissionalId)!.avaliacoes.push(a);
    for (const { id: _id, profissionalId, ...h } of historicos)
      pessoas.get(profissionalId)!.historico.push(h);
    return [...pessoas.values()];
  }
  async salvarProfissional(p: DadosProfissional, evento: EventoRecomendacao): Promise<void> {
    await this.banco.transaction(async (m) => {
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`agenda:${p.id}`]);
      const { competencias, avaliacoes, historico, ...dados } = p;
      await m.getRepository(ProfissionalSchema).upsert(dados, ['id']);
      await m.getRepository(CompetenciaSchema).delete({ profissionalId: p.id });
      await m.getRepository(AvaliacaoSchema).delete({ profissionalId: p.id });
      await m.getRepository(HistoricoSchema).delete({ profissionalId: p.id });
      if (Object.keys(competencias).length)
        await m.getRepository(CompetenciaSchema).insert(
          Object.entries(competencias).map(([nome, nivel]) => ({
            profissionalId: p.id,
            nome,
            nivel,
          })),
        );
      if (avaliacoes.length)
        await m
          .getRepository(AvaliacaoSchema)
          .insert(avaliacoes.map((a) => ({ ...a, id: randomUUID(), profissionalId: p.id })));
      if (historico.length)
        await m
          .getRepository(HistoricoSchema)
          .insert(historico.map((h) => ({ ...h, id: randomUUID(), profissionalId: p.id })));
      await this.eventos(m, [evento]);
    });
  }
  async obter(id: string): Promise<Recomendacao | null> {
    // Uma única consulta mantém projeto, equipe e convites na mesma fotografia.
    const registros: { estado: Recomendacao }[] = await this.banco.query(
      `
      SELECT jsonb_build_object(
        'projeto', to_jsonb(p) || jsonb_build_object('requisitos',
          (SELECT jsonb_agg(to_jsonb(r) - 'projetoId' ORDER BY r.papel) FROM requisitos r WHERE r."projetoId"=p.id)),
        'equipe', (to_jsonb(e) - 'projetoId') || jsonb_build_object('membros',
          COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'equipeId' ORDER BY m.papel) FROM membros m WHERE m."equipeId"=e.id),'[]'::jsonb)),
        'versao', rec.versao, 'excluidos', rec.excluidos, 'avisos', rec.avisos,
        'convites', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.versao,c.id) FROM convites c WHERE c."projetoId"=p.id),'[]'::jsonb)
      ) AS estado FROM projetos p JOIN recomendacoes rec ON rec."projetoId"=p.id
        JOIN equipes e ON e."projetoId"=p.id WHERE p.id=$1`,
      [id],
    );
    return registros[0]?.estado ?? null;
  }
  async alterar(
    id: string,
    operacao: (atual: Recomendacao | null) => Promise<Alteracao>,
  ): Promise<Recomendacao> {
    // Consultas ao catálogo e cálculo não ocupam uma conexão transacional.
    // A versão é conferida novamente sob bloqueio antes de persistir.
    const anterior = await this.obter(id);
    const versaoAnterior = anterior?.versao;
    const { estado, eventos } = await operacao(anterior);
    return this.banco.transaction(async (m) => {
      // Também protege a criação, quando ainda não existe linha para FOR UPDATE.
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
      const registro = await m.getRepository(RecomendacaoSchema).findOneBy({ projetoId: id });
      if (registro?.versao !== versaoAnterior)
        throw new ErroDominio('A equipe mudou. Recarregue antes de tentar novamente.', 409);
      if (estado.equipe.status === 'CONFIRMADA') {
        for (const profissionalId of estado.equipe.membros
          .map((membro) => membro.profissionalId)
          .sort()) {
          await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
            `agenda:${profissionalId}`,
          ]);
          const conflitos = await m.query(
            `SELECT p.id FROM projetos p JOIN equipes e ON e."projetoId"=p.id JOIN membros m ON m."equipeId"=e.id
             WHERE p.id <> $1 AND e.status='CONFIRMADA' AND p.inicio <= $3 AND p.prazo >= $2 AND m."profissionalId"=$4`,
            [id, estado.projeto.inicio, estado.projeto.prazo, profissionalId],
          );
          if (conflitos.length)
            throw new ErroDominio('Profissional já reservado em outro projeto neste período.', 409);
        }
        const profissionais = await this.lerProfissionais(
          m,
          estado.equipe.membros.map((membro) => membro.profissionalId),
        );
        const fabrica = this.fabricas.obter(estado.projeto.tipo);
        const erros = fabrica.criarProjeto(
          estado.projeto,
          estado.equipe,
          profissionais.map((p) => new Profissional(p)),
        ).aceitar(fabrica.criarValidador());
        if (erros.length) throw new ErroDominio(erros.join(' '));
      }
      const { requisitos, ...projeto } = estado.projeto;
      await m.getRepository(ProjetoSchema).upsert(projeto, ['id']);
      if (registro) await m.getRepository(RequisitoSchema).delete({ projetoId: id });
      await m
        .getRepository(RequisitoSchema)
        .insert(requisitos.map((r) => ({ ...r, projetoId: id })));
      await m.getRepository(RecomendacaoSchema).upsert(
        {
          projetoId: id,
          versao: estado.versao,
          avisos: estado.avisos,
          excluidos: estado.excluidos,
        },
        ['projetoId'],
      );
      if (registro) await m.getRepository(EquipeSchema).delete({ projetoId: id });
      const { membros, ...equipe } = estado.equipe;
      await m.getRepository(EquipeSchema).insert({ ...equipe, projetoId: id });
      if (membros.length)
        await m
          .getRepository(MembroSchema)
          .insert(membros.map((membro) => ({ ...membro, equipeId: equipe.id })));
      if (estado.convites.length)
        await m.getRepository(ConviteSchema).upsert(estado.convites, ['id']);
      await this.eventos(m, eventos);
      return estado;
    });
  }
  async pendentes(limite: number): Promise<RegistroEvento[]> {
    const registros = await this.banco.query(
      'SELECT * FROM eventos WHERE NOT concluido AND proxima <= $1 ORDER BY proxima, id LIMIT $2',
      [Date.now(), limite],
    );
    return registros.map((r: RegistroEvento) => ({ ...r, proxima: Number(r.proxima) }));
  }
  async entregas(eventoId: string): Promise<string[]> {
    const registros = await this.banco.query('SELECT observador FROM entregas WHERE evento_id=$1', [
      eventoId,
    ]);
    return registros.map((r: { observador: string }) => r.observador);
  }
  async registrarEntrega(
    evento: EventoRecomendacao,
    observador: string,
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    await this.banco.transaction(async (m) => {
      signal?.throwIfAborted();
      const inseridos = await m.query(
        'INSERT INTO entregas (evento_id, observador) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING evento_id',
        [evento.id, observador],
      );
      if (!inseridos.length) return;
      if (observador === 'auditoria') {
        await m.query('INSERT INTO auditoria (evento_id, ator_id, dados) VALUES ($1,$2,$3)', [
          evento.id,
          evento.dados.atorId,
          evento,
        ]);
      } else {
        for (const destinatario of new Set(evento.dados.destinatarios))
          await m.query(
            'INSERT INTO notificacoes (evento_id, destinatario, canal, mensagem) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [
              evento.id,
              destinatario,
              observador,
              { ...evento, entrega: observador === 'email' ? 'CAIXA_LOCAL' : 'DISPONIVEL' },
            ],
          );
      }
      signal?.throwIfAborted();
    });
  }
  async concluir(id: string, erro?: string): Promise<void> {
    if (erro)
      await this.banco.query(
        'UPDATE eventos SET tentativas=tentativas+1, erro=$2, proxima=$3 + LEAST(300000, 1000 * power(2, LEAST(tentativas, 8)))::bigint WHERE id=$1',
        [id, erro.slice(0, 500), Date.now()],
      );
    else await this.banco.query('UPDATE eventos SET concluido=true, erro=NULL WHERE id=$1', [id]);
  }
  async notificacoes(destinatario: string): Promise<unknown[]> {
    return this.banco.query(
      "SELECT mensagem, canal FROM notificacoes WHERE destinatario=$1 ORDER BY mensagem->>'data' DESC, evento_id DESC LIMIT 200",
      [destinatario],
    );
  }
  async convites(profissionalId: string): Promise<unknown[]> {
    return this.banco.query(
      `SELECT to_jsonb(c) AS convite, r.versao FROM convites c JOIN recomendacoes r ON r."projetoId"=c."projetoId" WHERE c."profissionalId"=$1 AND c.status='PENDENTE'`,
      [profissionalId],
    );
  }
  async auditar(atorId: string): Promise<unknown[]> {
    return this.banco.query(
      'SELECT dados, criado_em FROM auditoria WHERE ator_id=$1 ORDER BY criado_em DESC LIMIT 200',
      [atorId],
    );
  }
  async metricas(
    produtorId: string,
  ): Promise<{ convites: number; aceitos: number; recusados: number; taxaAceitacao: number }> {
    const convites = await this.banco.query(
      'SELECT c.status FROM convites c JOIN projetos p ON p.id=c."projetoId" WHERE p."produtorId"=$1',
      [produtorId],
    );
    const aceitos = convites.filter((c: { status: string }) => c.status === 'ACEITO').length;
    const recusados = convites.filter((c: { status: string }) => c.status === 'RECUSADO').length;
    return {
      convites: convites.length,
      aceitos,
      recusados,
      taxaAceitacao: aceitos + recusados ? aceitos / (aceitos + recusados) : 0,
    };
  }
  async saudavel(): Promise<boolean> {
    try {
      await this.banco.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}
