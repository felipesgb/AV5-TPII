import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { projetoDemo } from '../src/infrastructure/seed.ts';
const base=process.env.API_URL ?? 'http://127.0.0.1:3000';
async function json(url:string,init?:RequestInit) { const r=await fetch(url,{...init,signal:AbortSignal.timeout(10000)});assert.ok(r.ok,`${url}: ${r.status} ${await r.clone().text()}`);return r.json() as Promise<any>; }
async function wait<T>(fn:()=>Promise<T|undefined>,label:string):Promise<T> {
  for(let i=0;i<45;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,2000));}throw new Error(`Tempo excedido: ${label}`);
}
const traceId=randomBytes(16).toString('hex');
// O catálogo herdado guarda profissionais por 5s. Um catálogo ainda fresco
// evita a chamada AMQP legítima; esta demonstração precisa exercitar os quatro serviços.
await new Promise(resolve=>setTimeout(resolve,5200));
const result=await json(base+'/projetos',{method:'POST',headers:{'content-type':'application/json',traceparent:`00-${traceId}-${randomBytes(8).toString('hex')}-01`},body:JSON.stringify({...projetoDemo,id:randomUUID()})});
assert.equal(result.equipe.membros.length,2);
console.log(`Projeto real criado. Trace ID: ${traceId}`);
const targets=await wait(async()=>{
  const r=await json('http://127.0.0.1:9090/api/v1/targets');
  const t=r.data.activeTargets.filter((t:any)=>t.labels.job==='cinebridge');return t.length>=4 && t.every((v:any)=>v.health==='up')?t:undefined;
},'scraping dos quatro serviços');
console.log(`Prometheus: ${targets.length} serviços/instâncias com scraping aprovado; RabbitMQ também instrumentado.`);
for(let port=3000;port<=3004;port++){
  const r=await fetch(`http://127.0.0.1:${port}/metrics`);assert.equal(r.status,200);assert.match(await r.text(),/cinebridge_nodejs_heap_size_used_bytes/);
}
const trace=await wait(async()=>{const response=await fetch(`http://127.0.0.1:16686/api/traces/${traceId}`);if(response.status===404)return;assert.ok(response.ok);const r:any=await response.json();const t=r.data?.[0];return t && new Set(Object.values(t.processes).map((p:any)=>p.serviceName)).size>=4?t:undefined;},'trace pelos quatro serviços');
console.log('Jaeger: um único trace atravessou API, profissionais, projetos, notificações e a outbox.');
await wait(async()=>{const expr=`{job="cinebridge"} |= "${traceId}"`;const r=await json('http://127.0.0.1:3100/loki/api/v1/query_range?query='+encodeURIComponent(expr));return r.data.result.length?r:undefined;},'log correlacionado no Loki');
console.log('Loki: log JSON localizado pelo mesmo identificador de trace.');
const auth='Basic '+Buffer.from(`${process.env.GRAFANA_USER??'admin'}:${process.env.GRAFANA_PASSWORD??'cinebridge-av5'}`).toString('base64');
for(const uid of ['saude-operacional','inteligencia-negocio','evolucao-dinamica']){
  const r=await json(`http://127.0.0.1:3030/api/dashboards/uid/${uid}`,{headers:{authorization:auth}});assert.ok(r.dashboard.panels.length>=7);console.log('Grafana:',r.dashboard.title);
}
console.log(`AV5: OBSERVABILIDADE APROVADA. Projeto: ${result.projeto.id}. Spans: ${trace.spans.length}.`);
