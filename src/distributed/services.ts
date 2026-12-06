import { loggerOptions } from '../observability/telemetry.ts';
import Fastify from 'fastify';
import type { FastifyError } from 'fastify';
import { evento, ErroDominio, validarProfissional, Profissional } from '../domain/model.ts';
import type { DadosProfissional, EventoRecomendacao, Recomendacao } from '../domain/model.ts';
import { RegistroFabricas } from '../domain/factories.ts';
import { profissionaisDemo, profissionaisFamiliasDemo } from '../infrastructure/seed.ts';
import { BarramentoEventos } from '../application/events.ts';
import { criarApp } from '../http/app.ts';
import * as s from '../http/schemas.ts';
import { agendar, transacao } from './db.ts';
import type { Banco } from './db.ts';
import type { Mensageria } from './mq.ts';
import { RepositorioDistribuido } from './repository.ts';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function profissionais(banco: Banco, mq: Mensageria) {
  for (const p of [...profissionaisDemo, ...profissionaisFamiliasDemo])
    await banco.query('INSERT INTO profissionais(id,dados) VALUES($1,$2) ON CONFLICT DO NOTHING', [p.id, JSON.stringify(p)]);
  const listar = async (): Promise<DadosProfissional[]> => (await banco.query('SELECT dados FROM profissionais ORDER BY id')).rows.map(r => r.dados);
  async function salvar(p: DadosProfissional) {
    validarProfissional(p);
    await transacao(banco, async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [p.id]);
      await c.query('INSERT INTO profissionais(id,dados) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET dados=EXCLUDED.dados', [p.id, JSON.stringify(p)]);
    });
    return p;
  }
  await mq.consumir('consulta-profissionais', async pedido => {
    if (pedido.acao === 'listar') return listar();
    if (pedido.acao === 'salvar') return salvar(pedido.profissional);
    if (pedido.acao === 'reservar') {
      const e: Recomendacao = pedido.estado;
      const ids = e.equipe.membros.map(m => m.profissionalId).sort();
      return transacao(banco, async c => {
        for (const id of ids) await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [id]);
        const perfis: DadosProfissional[] = [];
        for (const id of ids) {
          const r = (await c.query('SELECT dados FROM profissionais WHERE id=$1', [id])).rows[0];
          if (!r) throw new ErroDominio('Profissional não encontrado.', 409);
          perfis.push(r.dados);
          const conflito = await c.query('SELECT 1 FROM reservas WHERE profissional_id=$1 AND projeto_id<>$2 AND inicio<=$4 AND fim>=$3', [id, e.projeto.id, e.projeto.inicio, e.projeto.prazo]);
          if (conflito.rowCount) throw new ErroDominio('Profissional já reservado em outro projeto neste período.', 409);
        }
        const fabrica = new RegistroFabricas().obter(e.projeto.tipo);
        const erros = fabrica.criarProjeto(e.projeto, e.equipe, perfis.map(p => new Profissional(p))).aceitar(fabrica.criarValidador());
        if (erros.length) throw new ErroDominio(erros.join(' '));
        for (const id of ids) await c.query('INSERT INTO reservas(projeto_id,profissional_id,inicio,fim) VALUES($1,$2,$3,$4) ON CONFLICT(projeto_id,profissional_id) DO UPDATE SET inicio=EXCLUDED.inicio,fim=EXCLUDED.fim', [e.projeto.id, id, e.projeto.inicio, e.projeto.prazo]);
        return { reservado: true };
      });
    }
    throw new ErroDominio('Operação de profissionais inválida.', 400);
  });
  const app = appBasico(banco, mq);
  app.get('/profissionais', listar);
  app.post<{ Body: DadosProfissional }>('/profissionais', { schema: { body: { type: 'object', required: ['id','nome','email','papeis','competencias','precoMinimo','precoMedio','precoMaximo','disponivelDe','disponivelAte','localizacao','remoto','ativo','avaliacoes','historico'], properties: {
    id: s.uuid, nome: {type:'string',minLength:1}, email: {type:'string',minLength:3}, papeis: {type:'array',minItems:1,items:s.papel}, competencias: {type:'object',additionalProperties:{type:'number'}},
    precoMinimo:{type:'integer',minimum:0}, precoMedio:{type:'integer',minimum:0}, precoMaximo:{type:'integer',minimum:0}, disponivelDe:{type:'string'}, disponivelAte:{type:'string'}, localizacao:{type:'string'}, remoto:{type:'boolean'}, ativo:{type:'boolean'}, avaliacoes:{type:'array'}, historico:{type:'array'},
  }, additionalProperties:false } } }, async (r, reply) => reply.code(201).send(await salvar(r.body)));
  return app;
}

export async function projetos(banco: Banco, mq: Mensageria) {
  const obter = async (id: string) => {
    const r = (await banco.query('SELECT estado,finalizado FROM projetos WHERE id=$1', [id])).rows[0];
    if (!r) throw new ErroDominio('Projeto não encontrado.', 404);
    return { ...r.estado, finalizado: r.finalizado };
  };
  await mq.consumir('consulta-projetos', async pedido => {
    if (pedido.acao === 'obter') return obter(pedido.id);
    if (pedido.acao !== 'sincronizar') throw new ErroDominio('Operação de projetos inválida.', 400);
    const e: Recomendacao = pedido.estado;
    await transacao(banco, async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [e.projeto.id]);
      const antes = (await c.query('SELECT versao FROM projetos WHERE id=$1', [e.projeto.id])).rows[0];
      // Mensagens podem chegar repetidas ou fora de ordem; uma fotografia antiga nunca substitui a nova.
      if (!antes || antes.versao < e.versao) {
        await c.query('INSERT INTO projetos(id,estado,versao) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET estado=EXCLUDED.estado,versao=EXCLUDED.versao', [e.projeto.id, JSON.stringify(e), e.versao]);
        const ev = evento(antes ? 'PROJETO_ATUALIZADO' : 'PROJETO_CRIADO', { projetoId: e.projeto.id, atorId: e.projeto.produtorId, destinatarios: [e.projeto.produtorId] });
        ev.id = `projeto:${e.projeto.id}:${e.versao}`;
        await agendar(c, ev.id, 'eventos-projetos', ev);
      }
      for (const ev of pedido.eventos as EventoRecomendacao[]) await agendar(c, ev.id, 'eventos-projetos', ev);
    });
    return { registrado: true };
  });
  const app = appBasico(banco, mq);
  app.get<{ Params: { id: string } }>('/projetos/:id', { schema: { params: s.objeto({ id: s.uuid }) } }, async r => {
    const e = await obter(r.params.id); conferirAtor(r.headers['x-ator-id'], e.projeto.produtorId); return e;
  });
  app.post<{ Params: { id: string } }>('/projetos/:id/finalizar', { schema: { params: s.objeto({ id: s.uuid }) } }, async r => {
    return transacao(banco, async c => {
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [r.params.id]);
      const e = await obter(r.params.id); conferirAtor(r.headers['x-ator-id'], e.projeto.produtorId);
      if (!e.finalizado) {
        await c.query('UPDATE projetos SET finalizado=true WHERE id=$1', [r.params.id]);
        const ev = evento('PROJETO_FINALIZADO', { projetoId: r.params.id, atorId: e.projeto.produtorId, destinatarios: [e.projeto.produtorId, ...e.equipe.membros.map((m: any) => m.profissionalId)] });
        await agendar(c, ev.id, 'eventos-projetos', ev);
      }
      return { projetoId: r.params.id, finalizado: true };
    });
  });
  return app;
}

export async function notificacoes(banco: Banco, mq: Mensageria) {
  // Observer: os mesmos eventos são entregues aos dois canais locais da AV3.
  // Uma instância por entrega evita compartilhar estado transacional entre consumidores concorrentes.
  await mq.consumir('eventos-projetos', async (ev: EventoRecomendacao) => {
    if (!ev || typeof ev.id !== 'string' || !Array.isArray(ev.dados?.destinatarios) || ev.dados.destinatarios.some(d => typeof d !== 'string')) throw new ErroDominio('Evento inválido.', 400);
    await transacao(banco, async c => {
      const novo = await c.query('INSERT INTO inbox(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id', [ev.id]);
      if (!novo.rowCount) return;
      const bus = new BarramentoEventos();
      for (const canal of ['email', 'interno']) bus.adicionarObservador({ nome: canal, async atualizar(e: EventoRecomendacao) {
        for (const destinatario of new Set(e.dados.destinatarios)) await c.query('INSERT INTO notificacoes(evento_id,destinatario,canal,mensagem) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [e.id, destinatario, canal, JSON.stringify({ ...e, entrega: canal === 'email' ? 'CAIXA_LOCAL' : 'DISPONIVEL' })]);
      } });
      if (typeof ev.dados.tipoProjeto === 'string') bus.adicionarObservador(
        new RegistroFabricas().obter(ev.dados.tipoProjeto).criarNotificador(async (e) => {
          for (const destinatario of new Set(e.dados.destinatarios)) await c.query(
            'INSERT INTO notificacoes(evento_id,destinatario,canal,mensagem) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [e.id, destinatario, 'notificador-projeto', JSON.stringify(e)]);
        }),
      );
      await bus.publicar(ev);
    });
  }, false);
  const listar = async (destinatario: string) => (await banco.query('SELECT mensagem,canal FROM notificacoes WHERE destinatario=$1 ORDER BY criado_em DESC,evento_id,canal LIMIT 200', [destinatario])).rows;
  await mq.consumir('consulta-notificacoes', p => listar(p.destinatario));
  const app = appBasico(banco, mq);
  app.get('/notificacoes', r => listar(conferirAtor(r.headers['x-ator-id'])));
  return app;
}
export function api(banco: Banco, mq: Mensageria) { return criarApp(new RepositorioDistribuido(banco, mq), true); }
function conferirAtor(valor: unknown, esperado?: string): string {
  if (typeof valor !== 'string' || !uuid.test(valor)) throw new ErroDominio('Informe o UUID do responsável em x-ator-id.', 400);
  if (esperado && esperado !== valor) throw new ErroDominio('Projeto pertence a outro produtor.', 403);
  return valor;
}
function appBasico(banco: Banco, mq: Mensageria) {
  const app = Fastify({ logger: loggerOptions,  bodyLimit: 128 * 1024, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  app.setErrorHandler<FastifyError>((e, _r, reply) => { const status = e instanceof ErroDominio ? e.status : e.validation ? 400 : 503; void reply.code(status).send({ erro: status >= 500 ? 'Serviço temporariamente indisponível.' : e.message }); });
  app.get('/health', async (_r, reply) => {
    let db = false; try { await banco.query('SELECT 1'); db = true; } catch { /* indisponível */ }
    const rabbit = await mq.saudavel(); return reply.code(db && rabbit ? 200 : 503).send({ status: db && rabbit ? 'ok' : 'indisponivel', postgres: db, rabbitmq: rabbit });
  });
  return app;
}
