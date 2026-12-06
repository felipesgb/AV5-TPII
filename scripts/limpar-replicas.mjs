import { spawnSync } from 'node:child_process';
for(const args of [['stop','cinebridge-governanca'],['run','--rm','--no-deps','cinebridge-governanca','node','dist/cleanup-replicas.js']]){
  const r=spawnSync('docker',['compose',...args],{stdio:'inherit'});if(r.status!==0){process.exitCode=r.status??1;break;}
}
