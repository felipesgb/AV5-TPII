import { executeDecision } from './executor.ts';
import Fastify from 'fastify';
import { Policy, services } from './policy.ts';
import type { Snapshot } from './policy.ts';
import { Docker } from './docker.ts';
import { Storage } from './storage.ts';
import { defaults, validConfig } from '../observability/config.ts';
import type { RuntimeConfig } from '../observability/config.ts';
import { startTelemetry,stopTelemetry,instrument,loggerOptions,log,traceFetch,span,metrics } from '../observability/telemetry.ts';
import { Mensageria } from '../distributed/mq.ts';

startTelemetry();
const storage=new Storage(); await storage.init();
const saved=await storage.load<RuntimeConfig>('config.json');
if(saved && !validConfig(saved))throw new Error('Configuração persistida inválida.');
const policy=new Policy(saved ?? {...defaults});
const docker=new Docker();
const mq=new Mensageria(); await mq.iniciar(process.env.AMQP_URL!);
const app=Fastify({logger:loggerOptions,});instrument(app);
let lastOk=0, working=false;
let targets: unknown[] = [];
app.get('/health',async (_r,reply)=>reply.code(mq.pronta && Date.now()-lastOk<120000 ? 200:503).send({status:mq.pronta && Date.now()-lastOk<120000?'ok':'iniciando'}));
app.get('/config',()=>policy.config);
app.get('/targets',()=>targets);
app.get('/audit',async()=>({latest: await storage.load('last-decision.json')}));
const prometheus=process.env.PROMETHEUS_URL ?? 'http://prometheus:9090';
async function query(expr: string) {
  const r=await traceFetch(`${prometheus}/api/v1/query?query=${encodeURIComponent(expr)}`);
  if(!r.ok)throw new Error(`Prometheus: ${r.status}`);
  const data:any=await r.json();if(data.status!=='success')throw new Error('Consulta Prometheus falhou');return data.data.result as any[];
}
const value=(r:any[])=>r.length && Number.isFinite(Number(r[0].value[1]))?Number(r[0].value[1]):null;
async function snapshot():Promise<Snapshot> {
  const [latency,cache,cpu]=await Promise.all([
    query('sum(rate(cinebridge_algorithm_duration_seconds_sum{algorithm!="orcamento"}[1m])) / sum(rate(cinebridge_algorithm_duration_seconds_count{algorithm!="orcamento"}[1m]))'),
    query('sum(rate(cinebridge_cache_requests_total{result="hit"}[5m])) / sum(rate(cinebridge_cache_requests_total[5m]))'),
    query('avg by (target_service) (cinebridge_container_cpu_ratio{target_service=~"api|profissionais|projetos|notificacoes"})'),
  ]);
  return {latency:value(latency),cacheHit:value(cache),cpu:Object.fromEntries(cpu.filter(r=>Number.isFinite(Number(r.value[1]))).map(r=>[r.metric.target_service,Number(r.value[1])]))};
}
let maintenance=0;
async function cycle() {
  if(working)return;working=true;
  if(!mq.pronta) { log.error('RabbitMQ desconectado; reiniciando para recuperar as filas');process.exit(1); }
  try { await span('governance cycle',async()=> {
    await docker.sample();targets=await docker.targets();
    const s=await snapshot();const counts=await docker.counts();
    for(const decision of policy.evaluate(s,Date.now(),counts)) {
      await executeDecision(decision,s,docker,storage,mq);
    }
    // Broadcast também alcança réplicas criadas depois de uma decisão e recupera entregas perdidas.
    if(policy.config.version>0)await mq.transmitir({config:policy.config,action:'reconcile'});
    if(Date.now()-maintenance>60000) {
      maintenance=Date.now();
      const r=await traceFetch('http://jaeger:16686/api/traces?service=cinebridge-api&limit=100&lookback=1h');
      if(r.ok)await storage.save('traces-latest.json',await r.json());
      await storage.maintain();
    }
    lastOk=Date.now();
  });}catch(err){log.error({err},'Ciclo de governança falhou; nenhuma métrica ausente é tratada como zero');}
  finally{working=false;}
}
await app.listen({port:3004,host:'0.0.0.0'});
void cycle();const timer=setInterval(()=>void cycle(),15000);
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>void(async()=>{clearInterval(timer);await app.close();await mq.fechar();await stopTelemetry();})());
