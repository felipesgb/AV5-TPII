import { context, propagation, trace, SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from 'prom-client';
import pino from 'pino';
import { hostname } from 'node:os';
import type { FastifyInstance } from 'fastify';

export const service = `cinebridge-${process.env.SERVICO ?? 'api'}`;
export const registry = new Registry();
registry.setDefaultLabels({ service });
collectDefaultMetrics({ register: registry, prefix: 'cinebridge_' });
const counter = (name: string, help: string, labelNames: string[] = []) => new Counter({ name, help, labelNames, registers: [registry] });
const gauge = (name: string, help: string, labelNames: string[] = []) => new Gauge({ name, help, labelNames, registers: [registry] });
const histogram = (name: string, help: string, labelNames: string[], buckets: number[]) => new Histogram({ name, help, labelNames, buckets, registers: [registry] });
export const metrics = {
  requests: counter('cinebridge_http_requests_total', 'Respostas HTTP por rota normalizada', ['method','route','status']),
  duration: histogram('cinebridge_http_duration_seconds', 'Latência HTTP', ['method','route'], [.005,.01,.025,.05,.1,.25,.5,1,2,5,10]),
  payload: histogram('cinebridge_http_payload_bytes', 'Tamanho das respostas HTTP', ['route'], [100,500,1000,5000,10000,50000,100000]),
  algorithm: histogram('cinebridge_algorithm_duration_seconds', 'Tempo real do algoritmo de recomendação', ['algorithm'], [.001,.005,.01,.05,.1,.5,1,2,5,10]),
  recommendations: counter('cinebridge_recommendations_total', 'Recomendações calculadas com sucesso', ['algorithm']),
  score: histogram('cinebridge_recommendation_score', 'Pontuação média dos membros; proxy sem rótulos de verdade', ['algorithm'], [0,.1,.25,.5,.75,.9,1]),
  cache: counter('cinebridge_cache_requests_total', 'Acessos ao cache de ranking', ['result']),
  professionals: gauge('cinebridge_professionals', 'Profissionais cadastrados por especialidade', ['specialty']),
  projects: gauge('cinebridge_active_projects', 'Projetos não finalizados por gênero', ['genre']),
  invitations: gauge('cinebridge_invitations', 'Convites persistidos por estado', ['status']),
  revenue: gauge('cinebridge_potential_revenue_centavos', 'Soma do custo das equipes sugeridas; não é receita recebida'),
  teamSeconds: gauge('cinebridge_team_formation_seconds_sum', 'Soma dos segundos entre criação e confirmação'),
  teamCount: gauge('cinebridge_team_formation_count', 'Equipes confirmadas'),
  deliveries: gauge('cinebridge_notification_deliveries', 'Entregas locais persistidas por canal', ['channel']),
  deliveryErrors: counter('cinebridge_notification_failures_total', 'Falhas nas entregas locais', ['channel']),
  changes: counter('cinebridge_config_changes_total', 'Configurações efetivamente aplicadas', ['action']),
  config: gauge('cinebridge_runtime_config', 'Estado da configuração dinâmica', ['setting']),
  dockerCpu: gauge('cinebridge_container_cpu_ratio', 'Fração de um núcleo de CPU consumida pelo container', ['container','target_service']),
  dockerMemory: gauge('cinebridge_container_memory_bytes', 'Memória do container sem cache de páginas', ['container','target_service']),
  replicas: gauge('cinebridge_extra_replicas', 'Réplicas extras geridas pela governança', ['target_service']),
  storage: gauge('cinebridge_storage_bytes', 'Bytes em arquivos de telemetria', ['kind']),
};
export const loggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service }, timestamp: () => ',"timestamp":'+JSON.stringify(new Date().toISOString()),
  formatters: { level: (label: string) => ({ level: label }) },
  mixin() { const s = trace.getSpan(context.active())?.spanContext(); return { trace_id: s?.traceId, span_id: s?.spanId, correlation_id: s?.traceId }; },
  redact: ['req.headers.authorization','req.headers.cookie','password','DATABASE_URL','AMQP_URL'],
};
export const log = pino(loggerOptions);
let sdk: NodeSDK | undefined;
export function startTelemetry() {
  if (sdk) return;
  sdk = new NodeSDK({ resource: resourceFromAttributes({ 'service.name': service }),
    traceExporter: new OTLPTraceExporter({ url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? 'http://jaeger:4318/v1/traces' }),
  });
  sdk.start();
}
export async function stopTelemetry() { await sdk?.shutdown(); }
export const tracer = trace.getTracer('cinebridge', '5.0.0');
export function headersTrace(): Record<string, string> { const h: Record<string,string> = {}; propagation.inject(context.active(), h); return h; }
export async function span<T>(name: string, run: () => Promise<T>, headers?: Record<string, any>, kind = SpanKind.INTERNAL): Promise<T> {
  const parent = headers ? propagation.extract(context.active(), headers) : context.active();
  return context.with(parent, () => tracer.startActiveSpan(name, { kind }, async s => {
    try { return await run(); }
    catch (e) { s.recordException(e instanceof Error ? e : new Error(String(e))); s.setStatus({ code: SpanStatusCode.ERROR }); throw e; }
    finally { s.end(); }
  }));
}
export async function traceFetch(url: string, init: RequestInit = {}) {
  return span(`HTTP ${init.method ?? 'GET'} ${new URL(url).hostname}`, () => fetch(url, {
    ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headersTrace() }, signal: init.signal ?? AbortSignal.timeout(5000),
  }), undefined, SpanKind.CLIENT);
}
export function instrument(app: FastifyInstance, collect?: () => Promise<void>) {
  const active = new WeakMap<object, { started: number; span: ReturnType<typeof tracer.startSpan> }>();
  app.addHook('onRequest', (req, reply, done) => {
    const parent = propagation.extract(context.active(), req.headers);
    context.with(parent, () => tracer.startActiveSpan(`${req.method} ${req.routeOptions.url ?? '/unmatched'}`, { kind: SpanKind.SERVER }, s => {
      active.set(req, { started: performance.now(), span: s });
      reply.header('x-trace-id', s.spanContext().traceId);
      reply.header('x-instance-id', hostname());
      done();
    }));
  });
  app.addHook('onResponse', async (req, reply) => {
    const a = active.get(req); if (!a) return;
    const route = req.routeOptions.url ?? '/unmatched';
    if (route !== '/metrics' && route !== '/health') {
      metrics.requests.inc({ method: req.method, route, status: String(reply.statusCode) });
      metrics.duration.observe({ method: req.method, route }, (performance.now()-a.started)/1000);
      a.span.setAttribute('http.route', route); a.span.setAttribute('http.response.status_code', reply.statusCode);
      if (reply.statusCode >= 500) a.span.setStatus({ code: SpanStatusCode.ERROR });
      log.info({ trace_id: a.span.spanContext().traceId, correlation_id: a.span.spanContext().traceId, route, method: req.method, status: reply.statusCode }, 'Requisição concluída');
    }
    a.span.end(); active.delete(req);
  });
  app.addHook('onSend', async (req, _reply, payload) => {
    if (typeof payload === 'string' || Buffer.isBuffer(payload)) metrics.payload.observe({ route: req.routeOptions.url ?? '/unmatched' }, Buffer.byteLength(payload));
    return payload;
  });
  app.get('/metrics', async (_req, reply) => {
    try { await collect?.(); } catch (err) { log.error({ err }, 'Falha na coleta de métricas de domínio'); return reply.code(503).send('Coleta indisponível'); }
    return reply.type(registry.contentType).send(await registry.metrics());
  });
}
