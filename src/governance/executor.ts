import type { Decision, Snapshot } from './policy.ts';
import type { Docker } from './docker.ts';
import type { Storage } from './storage.ts';
import type { Mensageria } from '../distributed/mq.ts';
import { log, metrics } from '../observability/telemetry.ts';
export async function executeDecision(decision: Decision, snapshot: Snapshot, docker: Docker, storage: Storage, mq: Mensageria) {
  try {
    if(decision.config) { await storage.save('config.json',decision.config);await mq.transmitir({config:decision.config,action:decision.action}); }
    if(decision.action==='scale_up' || decision.action==='scale_down') await docker.scale(decision.service!,decision.action==='scale_up');
    const record={...decision,snapshot,success:true};await storage.audit(record);await storage.save('last-decision.json',record);
    metrics.changes.inc({action:decision.action});log.info(record,'Decisão autônoma aplicada');
  } catch(err) { await storage.audit({...decision,success:false,error:String(err)});throw err; }
}
