import { spawnSync } from 'node:child_process';
const run=(args)=>{const r=spawnSync('docker',['compose',...args],{stdio:'inherit'});if(r.status!==0)throw new Error('Falha no comando Docker Compose.');};
try{run(['stop','cinebridge-governanca']);run(['run','--rm','--no-deps','cinebridge-governanca','node','dist/verify-governance.js']);}
catch(e){console.error(e.message);process.exitCode=1;}
finally{run(['up','-d','--wait','--wait-timeout','180','cinebridge-governanca']);}
