import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-check-'));
const mock=`globalThis.fetch=async (url,opts)=>{
 if(url==='https://local.test/')return new Response('<img src="https://assets.tcgdex.net/en/test/high.png"><img src="/blocked.jpg"><img src="/good.jpg">',{headers:{'content-type':'text/html'}});
 if(url.endsWith('high.png'))return new Response('missing',{status:404});
 if(url.endsWith('blocked.jpg'))return new Response('blocked',{status:403});
 if(url.endsWith('good.jpg'))await new Promise(resolve=>setTimeout(resolve,400));
 return new Response('test',{headers:{'content-type':'image/png'}});
}`;
async function test(stop){
const p=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(mock),'clonador.mjs','https://local.test/','--sem-navegador','-o',path.join(root,'site')],{env:{...process.env,CLONADOR_DESKTOP:'1'}});
let printed='',sent=false;
p.stdout.on('data',b=>{printed+=b;if(stop&&!sent&&printed.includes('Entrada:')){p.stdin.write('stop\n');sent=true}});
p.stderr.pipe(process.stderr);
const timer=setTimeout(()=>p.kill(),9000);
let code=await new Promise(resolve=>p.on('close',resolve));clearTimeout(timer);
console.log(code,printed.slice(-480));
assert.equal(code,stop?130:0);assert(printed.includes('"finished":true'));
}
try{
await test(true);await test(false);
const html=fs.readFileSync(path.join(root,'site','index.html'),'utf8');
assert(html.includes('low.png'));assert(html.includes('data:image/svg+xml'));assert(html.includes('./good.jpg'));console.log('OK');
}finally{if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('desktop-check-'))fs.rmSync(root,{recursive:true})}
