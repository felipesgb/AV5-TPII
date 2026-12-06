import { headersTrace, span } from '../observability/telemetry.ts';
import pg from 'pg';
import type { PoolClient } from 'pg';
import type { Mensageria } from './mq.ts';

export function criarPool(url: string) {
  return new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 3000, statement_timeout: 10000 });
}
export type Banco = ReturnType<typeof criarPool>;
export async function transacao<T>(banco: Banco, executar: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await banco.connect();
  try { await c.query('BEGIN'); const r = await executar(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); }
}
export async function preparar(banco: Banco, servico: string) {
  await banco.query(`CREATE TABLE IF NOT EXISTS outbox (
    id text PRIMARY KEY, fila text NOT NULL, corpo jsonb NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now(), enviado boolean NOT NULL DEFAULT false);
    CREATE TABLE IF NOT EXISTS inbox (id text PRIMARY KEY, criado_em timestamptz NOT NULL DEFAULT now())`);
  await banco.query("ALTER TABLE outbox ADD COLUMN IF NOT EXISTS trace_headers jsonb NOT NULL DEFAULT '{}'::jsonb");
  if (servico === 'api') await banco.query(`CREATE TABLE IF NOT EXISTS recomendacoes (id uuid PRIMARY KEY, estado jsonb NOT NULL);
    CREATE TABLE IF NOT EXISTS auditoria (id text PRIMARY KEY, ator text NOT NULL, dados jsonb NOT NULL)`);
  if (servico === 'api') await banco.query('ALTER TABLE recomendacoes ADD COLUMN IF NOT EXISTS criado_em timestamptz NOT NULL DEFAULT now()');
  if (servico === 'profissionais') await banco.query(`CREATE TABLE IF NOT EXISTS profissionais (id uuid PRIMARY KEY, dados jsonb NOT NULL);
    CREATE TABLE IF NOT EXISTS reservas (projeto_id uuid NOT NULL, profissional_id uuid NOT NULL, inicio date NOT NULL, fim date NOT NULL,
      PRIMARY KEY (projeto_id, profissional_id))`);
  if (servico === 'projetos') await banco.query(`CREATE TABLE IF NOT EXISTS projetos (
    id uuid PRIMARY KEY, estado jsonb NOT NULL, versao integer NOT NULL, finalizado boolean NOT NULL DEFAULT false)`);
  if (servico === 'notificacoes') await banco.query(`CREATE TABLE IF NOT EXISTS notificacoes (
    evento_id text NOT NULL, destinatario text NOT NULL, canal text NOT NULL, mensagem jsonb NOT NULL,
    criado_em timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (evento_id, destinatario, canal))`);
}
export async function agendar(c: PoolClient, id: string, fila: string, corpo: unknown) {
  await c.query('INSERT INTO outbox(id,fila,corpo,trace_headers) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, fila, JSON.stringify(corpo), JSON.stringify(headersTrace())]);
}
export async function despachar(banco: Banco, mq: Mensageria) {
  await transacao(banco, async c => {
    const { rows } = await c.query('SELECT * FROM outbox WHERE NOT enviado ORDER BY criado_em,id LIMIT 30 FOR UPDATE SKIP LOCKED');
    for (const r of rows) {
      await span('outbox dispatch', async () => {
        if (r.fila === 'consulta-projetos') await mq.consultar(r.fila, r.corpo);
        else await mq.publicar(r.fila, r.corpo, { messageId: r.id });
      }, r.trace_headers);
      await c.query('UPDATE outbox SET enviado=true WHERE id=$1', [r.id]);
    }
  });
}
