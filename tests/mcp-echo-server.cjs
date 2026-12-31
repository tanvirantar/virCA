const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
function send(o){ process.stdout.write(JSON.stringify(o)+'\n'); }
rl.on('line', (line)=>{
  line=line.trim(); if(!line) return;
  let msg; try{ msg=JSON.parse(line); }catch{return;}
  if(msg.method==='initialize'){ send({jsonrpc:'2.0',id:msg.id,result:{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'echo',version:'1.0.0'}}}); return; }
  if(msg.method==='notifications/initialized'){ return; }
  if(msg.method==='tools/list'){ send({jsonrpc:'2.0',id:msg.id,result:{tools:[{name:'echo',description:'Echo back the input',inputSchema:{type:'object',properties:{message:{type:'string'}}}}]}}); return; }
  if(msg.method==='tools/call'){ const args=msg.params&&msg.params.arguments?msg.params.arguments:{}; send({jsonrpc:'2.0',id:msg.id,result:{content:[{type:'text',text:JSON.stringify(args)}]}}); return; }
});
