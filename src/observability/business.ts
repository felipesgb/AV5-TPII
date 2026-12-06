import type { Banco } from '../distributed/db.ts';
import { metrics } from './telemetry.ts';

export async function collectBusiness(db: Banco, name: string) {
  if (name === 'profissionais') {
    const { rows } = await db.query(`SELECT key AS specialty,count(*)::int AS n FROM profissionais,LATERAL jsonb_object_keys(dados->'competencias') key GROUP BY key`);
    metrics.professionals.reset(); for (const r of rows) metrics.professionals.set({ specialty: r.specialty }, r.n);
    metrics.professionals.set({ specialty: 'total' }, Number((await db.query('SELECT count(*) n FROM profissionais')).rows[0].n));
  }
  if (name === 'projetos') {
    const { rows } = await db.query(`SELECT estado->'projeto'->>'genero' AS genre,count(*)::int AS n FROM projetos WHERE NOT finalizado GROUP BY 1`);
    metrics.projects.reset(); for (const r of rows) metrics.projects.set({ genre: r.genre }, r.n);
  }
  if (name === 'api') {
    const { rows } = await db.query(`SELECT c->>'status' status,count(*)::int n FROM recomendacoes,LATERAL jsonb_array_elements(estado->'convites') c GROUP BY 1`);
    metrics.invitations.reset();for (const status of ['PENDENTE','ACEITO','RECUSADO','CANCELADO'])metrics.invitations.set({status},0);
    for (const r of rows) metrics.invitations.set({ status: r.status }, r.n);
    const revenue = await db.query(`SELECT coalesce(sum((m->>'custo')::numeric),0) n FROM recomendacoes,LATERAL jsonb_array_elements(estado->'equipe'->'membros') m`);
    metrics.revenue.set(Number(revenue.rows[0].n));
    const times = await db.query(`SELECT coalesce(sum(extract(epoch FROM ((estado->'equipe'->>'dataFormacao')::timestamptz-criado_em))),0) seconds,count(*) n FROM recomendacoes WHERE estado->'equipe'->>'status'='CONFIRMADA'`);
    metrics.teamSeconds.set(Math.max(0,Number(times.rows[0].seconds))); metrics.teamCount.set(Number(times.rows[0].n));
  }
  if (name === 'notificacoes') {
    const { rows } = await db.query('SELECT canal,count(*)::int n FROM notificacoes GROUP BY canal');
    metrics.deliveries.reset(); for (const r of rows) metrics.deliveries.set({ channel: r.canal }, r.n);
  }
}
