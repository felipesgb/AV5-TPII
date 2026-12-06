// Integração controlada: relógio e amostras simulados, RabbitMQ, Docker e consumidores reais.
import assert from 'node:assert/strict';
import { Policy } from '../src/governance/policy.ts';
import { Docker } from '../src/governance/docker.ts';
import { Storage } from '../src/governance/storage.ts';
import { executeDecision } from '../src/governance/executor.ts';
import { Mensageria } from '../src/distributed/mq.ts';
import { defaults } from '../src/observability/config.ts';
import type { RuntimeConfig } from '../src/observability/config.ts';
import { projetoDemo } from '../src/infrastructure/seed.ts';
import { randomUUID } from 'node:crypto';
const storage=new Storage();await storage.init();
const original=await storage.load<RuntimeConfig>('config.json') ?? {...defaults};
const policy=new Policy({...defaults,version:original.version+1});
const docker=new Docker();const mq=new Mensageria();await mq.iniciar(process.env.AMQP_URL!);
async function wait<T>(fn:()=>Promise<T|undefined>):Promise<T>{for(let i=0;i<60;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,500));}throw new Error('Timeout aguardando integração.');}
try{
  // Exactly the production thresholds: simulated samples every 15s for 10 minutes.
  let counts=await docker.counts();
  for(let now=0;now<=600000;now+=15000){
    const snapshot={latency:2.5,cacheHit:.1,cpu:{profissionais:.8}};
    for(const decision of policy.evaluate(snapshot,now,counts)){
      await executeDecision(decision,snapshot,docker,storage,mq);
      console.log('Ação real aplicada com relógio controlado:',decision.action);
      counts=await docker.counts();
    }
  }
  assert.equal(counts.profissionais,1);
  assert.equal(policy.config.strategy,'orcamento');assert.ok(policy.config.cacheTtlMs>5000);
  await mq.transmitir({config:policy.config,action:'integration_reconcile'});
  for(const service of ['api','profissionais','projetos','notificacoes']){
    const port=3000+['api','profissionais','projetos','notificacoes'].indexOf(service);
    const config=await wait(async()=>{const r=await fetch(`http://cinebridge-${service}:${port}/config`);if(!r.ok)return;const c=await r.json() as RuntimeConfig;return c.version===policy.config.version?c:undefined;});
    assert.equal(config.strategy,'orcamento');
  }
  const recommendation=await fetch('http://cinebridge-api:3000/projetos',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...projetoDemo,id:randomUUID(),estrategia:'cosseno'})});
  assert.equal(recommendation.status,201);const body:any=await recommendation.json();assert.equal(body.projeto.estrategia,'orcamento');
  assert.equal(body.equipe.membros.length,2);console.log('Uma recomendação real usou orçamento após a decisão automática.');
  await wait(async()=>{
    const all=await docker.containers();const c=all.find(c=>c.Labels?.['cinebridge.extra']==='true');if(!c)return;
    const inspected=await docker.request(`/containers/${c.Id}/json`);return inspected.State.Health?.Status==='healthy'?true:undefined;
  });
  const seen=new Set<string>();for(let i=0;i<40;i++){const r=await fetch('http://gateway:3001/profissionais');assert.ok(r.ok);seen.add(r.headers.get('x-instance-id')!);}
  assert.equal(seen.size,2);console.log('Nginx distribuiu requisições reais entre o serviço original e a réplica.');
  const snapshot={latency:.1,cacheHit:.9,cpu:{profissionais:.2}};
  for(const d of policy.evaluate(snapshot,915000,await docker.counts()))await executeDecision(d,snapshot,docker,storage,mq);
  assert.equal((await docker.counts()).profissionais??0,0);
  const audit=await storage.load<any>('last-decision.json');assert.equal(audit.success,true);
  console.log('AV5: GOVERNANÇA APROVADA. Limiares simulados; configuração, fanout, auditoria, criação, tráfego e remoção reais.');
}finally{
  await docker.scale('profissionais',false);
  const restored={...original,version:policy.config.version+1};await storage.save('config.json',restored);await mq.transmitir({config:restored,action:'integration_restore'});
  await mq.fechar();
}
