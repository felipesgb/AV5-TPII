import { loggerOptions } from '../observability/telemetry.ts';
import { runtime } from '../observability/config.ts';
import { gzipSync } from 'node:zlib';
import type { Adaptadores } from '../application/adapters.ts';
import { criarAdaptadores } from '../infrastructure/adapters.ts';
import Fastify from 'fastify';
import type { FastifyRequest, FastifyError } from 'fastify';
import { ErroDominio } from '../domain/model.ts';
import type { DadosProjeto, Papel } from '../domain/model.ts';
import type { Repositorio } from '../application/ports.ts';
import { CatalogoResiliente } from '../application/ports.ts';
import { SistemaRecomendacao } from '../application/service.ts';
import * as s from './schemas.ts';
import { RegistroFabricas } from '../domain/factories.ts';

export function criarApp(repo: Repositorio, logger = false, fabricas = new RegistroFabricas(), adaptadores?: Adaptadores) {
  const app = Fastify({
    logger: logger ? loggerOptions : false,

    bodyLimit: 128 * 1024,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });
  app.addSchema(s.servico);
  app.addHook('onSend', async (req, reply, payload) => {
    // Negotiation respects gzip;q=0 and never changes responses for other clients.
    const codificacoes = (req.headers['accept-encoding'] ?? '').split(',').map(item => {
      const [nome, ...params] = item.trim().toLowerCase().split(';');
      const q = params.find(p => p.trim().startsWith('q='));
      return { nome, qualidade: q ? Number(q.trim().slice(2)) : 1 };
    });
    const aceita = (codificacoes.find(c => c.nome === 'gzip') ?? codificacoes.find(c => c.nome === '*'))?.qualidade ?? 0;
    const body = req.body as Partial<DadosProjeto> | undefined;
    let politica = body?.decoradores;
    if (!politica && typeof payload === 'string' && reply.getHeader('content-type')?.toString().includes('json')) {
      try { politica = (JSON.parse(payload) as { projeto?: DadosProjeto }).projeto?.decoradores; } catch { /* outra resposta */ }
    }
    if (politica?.includes('compressao')) {
      reply.header('Vary', 'Accept-Encoding');
      if (aceita > 0 && typeof payload === 'string' && reply.statusCode < 400) {
        const compactado = gzipSync(payload, { level: runtime.enabled ? runtime.config.compressionLevel : 6 });
        if (compactado.length < Buffer.byteLength(payload)) {
          reply.header('Content-Encoding', 'gzip'); reply.removeHeader('Content-Length');
          return compactado;
        }
      }
    }
    return payload;
  });
  const catalogo = new CatalogoResiliente(repo);
  const sistema = new SistemaRecomendacao(repo, catalogo, fabricas);
  sistema.configurarAdaptadores(adaptadores ?? criarAdaptadores(repo));
  // Identificação para os casos de uso e auditoria local; não é autenticação.
  const ator = (req: FastifyRequest): string => {
    const id = req.headers['x-ator-id'];
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    )
      throw new ErroDominio('Informe o UUID do responsável em x-ator-id.', 400);
    req.log.info({ atorId: id }, 'Ação solicitada');
    return id;
  };
  app.setErrorHandler<FastifyError>((erro, req, reply) => {
    const status =
      erro instanceof ErroDominio
        ? erro.status
        : erro.validation
          ? 400
          : erro.statusCode && erro.statusCode < 500
            ? erro.statusCode
            : 503;
    req.log[status >= 500 ? 'error' : 'warn'](
      { err: erro, requestId: req.id },
      'Requisição não concluída',
    );
    void reply.status(status).send({
      erro: status >= 500 ? 'Serviço temporariamente indisponível.' : erro.message,
      requestId: req.id,
    });
  });
  app.get('/health', async (_req, reply) => {
    const ok = await repo.saudavel();
    return reply.status(ok ? 200 : 503).send({ status: ok ? 'ok' : 'indisponivel' });
  });
  app.get('/projetos/modelos', () => ({ modelos: sistema.listarModelos() }));
  app.post<{
    Params: { modelo: string };
    Body: Partial<DadosProjeto> & Pick<DadosProjeto, 'produtorId' | 'inicio' | 'prazo' | 'orcamento' | 'localizacao'>;
  }>('/projetos/modelos/:modelo', {
    schema: {
      params: s.objeto({ modelo: { type: 'string', minLength: 1, maxLength: 50 } }),
      body: { ...s.projeto, required: ['produtorId', 'inicio', 'prazo', 'orcamento', 'localizacao'] },
    },
  }, async (req, reply) => reply.code(201).send(await sistema.criarDoModelo(req.params.modelo, req.body)));
  app.post<{ Body: DadosProjeto }>(
    '/projetos',
    { schema: { body: { ...s.projeto, anyOf: [{ required: ['requisitos'] }, { required: ['servicoPrincipal'] }] } } },
    async (req, reply) => {
      req.log.info({ atorId: req.body.produtorId, acao: 'recomendar' }, 'Recomendação solicitada');
      return reply.code(201).send(await sistema.criar(req.body));
    },
  );
  const params = s.objeto({ id: s.uuid });
  app.get<{ Params: { id: string } }>('/projetos/:id', { schema: { params } }, (req) =>
    sistema.obter(req.params.id, ator(req)),
  );
  app.get<{ Params: { id: string } }>('/projetos/:id/relatorio', { schema: { params } }, (req) =>
    sistema.relatorio(req.params.id, ator(req)),
  );
  app.post<{
    Params: { id: string };
    Body: {
      versao: number;
      papel: Papel;
      acao: 'aceitar' | 'rejeitar' | 'substituir';
      profissionalId?: string;
    };
  }>(
    '/projetos/:id/membros',
    {
      schema: {
        params,
        body: s.objeto(
          {
            versao: s.versao,
            papel: s.papel,
            acao: { type: 'string', enum: ['aceitar', 'rejeitar', 'substituir'] },
            profissionalId: s.uuid,
          },
          ['versao', 'papel', 'acao'],
        ),
      },
    },
    (req) =>
      sistema.decidir(
        req.params.id,
        ator(req),
        req.body.versao,
        req.body.papel,
        req.body.acao,
        req.body.profissionalId,
      ),
  );
  app.post<{
    Params: { id: string };
    Body: { versao: number } & Partial<
      Pick<DadosProjeto, 'orcamento' | 'inicio' | 'prazo' | 'estrategia' | 'parametros' | 'decoradores'>
    >;
  }>(
    '/projetos/:id/reavaliar',
    {
      schema: {
        params,
        body: s.objeto(
          {
            versao: s.versao,
            orcamento: s.projeto.properties.orcamento,
            inicio: s.projeto.properties.inicio,
            prazo: s.projeto.properties.prazo,
            estrategia: s.algoritmo,
            parametros: s.parametros,
            decoradores: s.projeto.properties.decoradores,
          },
          ['versao'],
        ),
      },
    },
    (req) => {
      const { versao, ...mudancas } = req.body;
      return sistema.reavaliar(req.params.id, ator(req), versao, mudancas);
    },
  );
  app.post<{
    Params: { id: string; conviteId: string };
    Body: { versao: number; aceitar: boolean };
  }>(
    '/projetos/:id/convites/:conviteId/resposta',
    {
      schema: {
        params: s.objeto({ id: s.uuid, conviteId: s.uuid }),
        body: s.objeto({ versao: s.versao, aceitar: { type: 'boolean' } }),
      },
    },
    async (req) => {
      const estado = await sistema.responder(
        req.params.id,
        req.params.conviteId,
        ator(req),
        req.body.versao,
        req.body.aceitar,
      );
      return { projetoId: estado.projeto.id, versao: estado.versao, status: estado.equipe.status };
    },
  );
  app.get('/auditoria/decoradores', req => sistema.auditoriaDecoradores(ator(req)));
  app.get('/metricas/cache', req => sistema.metricasCache(ator(req)));
  app.get<{ Querystring: { papel?: string } }>('/fontes/profissionais', {
    schema: { querystring: s.objeto({ papel: s.papel }, []) },
  }, req => { ator(req); return sistema.listarFonte(req.query.papel); });
  app.post<{ Params: { id: string } }>('/fontes/profissionais/:id/importar', { schema: { params } },
    req => sistema.importarProfissional(req.params.id, ator(req)));
  app.post<{ Params: { id: string }; Body: { conteudoBase64: string } }>('/projetos/:id/arquivos', {
    schema: { params, body: s.objeto({ conteudoBase64: { type: 'string', minLength: 4, maxLength: 100000, pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' } }) },
  }, async (req, reply) => reply.code(201).send({ arquivoId: await sistema.salvarArquivo(req.params.id, ator(req), Buffer.from(req.body.conteudoBase64, 'base64')) }));
  app.get<{ Params: { id: string } }>('/projetos/:id/arquivos', { schema: { params } },
    req => sistema.listarArquivos(req.params.id, ator(req)));
  app.get<{ Params: { id: string }; Querystring: { arquivoId: string } }>('/projetos/:id/arquivo', {
    schema: { params, querystring: s.objeto({ arquivoId: { type: 'string', minLength: 1, maxLength: 200 } }) },
  }, async (req, reply) => reply.type('application/octet-stream').send(await sistema.recuperarArquivo(req.params.id, ator(req), req.query.arquivoId)));
  app.post<{ Params: { id: string }; Body: { profissionalId: string; chaveOperacao?: string } }>('/projetos/:id/pagamentos', {
    schema: { params, body: s.objeto({ profissionalId: s.uuid,
      chaveOperacao: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,100}$' },
    }, ['profissionalId']) },
  }, (req, reply) => sistema.pagar(req.params.id, ator(req), req.body.profissionalId, req.body.chaveOperacao).then(r => reply.code(201).send(r)));
  const pagamentoParams = s.objeto({ id: s.uuid, pagamentoId: { type: 'string', minLength: 1, maxLength: 100 } });
  app.get<{ Params: { id: string; pagamentoId: string } }>('/projetos/:id/pagamentos/:pagamentoId', { schema: { params: pagamentoParams } },
    req => sistema.consultarPagamento(req.params.id, ator(req), req.params.pagamentoId));
  app.delete<{ Params: { id: string; pagamentoId: string } }>('/projetos/:id/pagamentos/:pagamentoId', { schema: { params: pagamentoParams } },
    req => sistema.consultarPagamento(req.params.id, ator(req), req.params.pagamentoId, true));
  app.get('/notificacoes', (req) => repo.notificacoes(ator(req)));
  app.get('/convites', (req) => repo.convites(ator(req)));
  app.get('/auditoria', (req) => repo.auditar(ator(req)));
  app.get('/metricas', (req) => repo.metricas(ator(req)));
  return app;
}
