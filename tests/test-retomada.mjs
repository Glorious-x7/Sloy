import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'clonador-check-'));
const out=path.join(root,'site');
const count=Number(process.argv[2]||1000);
let hits=new Map(), overlap=false, loaded=false;
const server=http.createServer((req,r)=>{
 const u=req.url;
 hits.set(u,(hits.get(u)||0)+1);
 r.setHeader('content-type','text/html');
 if(u==='/')return r.end('<button data-src="species">Species</button><img src="/denied.png"><img src="/missing.png"><a href="/next.html">next</a><link rel="stylesheet" href="/main.css">'+Array.from({length:count},(_,i)=>'<img src="/images/'+i+'.png">').join(''));
 if(u==='/next.html')return setTimeout(()=>{loaded=true;r.end('<a href="/last.html">last</a>')},150);
 if(u==='/last.html')return r.end('<img src="/third.png">');
 if(!loaded)overlap=true;
 if(u==='/denied.png'||u==='/missing.png'){r.statusCode=u==='/denied.png'?403:404;return r.end('error')}
 if(u==='/main.css'){r.setHeader('content-type','text/css');return r.end('a{background:url(/bg.png)}')}
 if(u==='/third.png'&&hits.get(u)===1){r.statusCode=429;return r.end('busy')}
 r.setHeader('content-type','image/png');r.end(Buffer.alloc(1024));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
async function run(stop=false){
 const args=['clonador.mjs','http://127.0.0.1:'+server.address().port,'--sem-navegador','-m','-d','2','-o',out];
 if(stop)args.unshift('--import','data:text/javascript,'+encodeURIComponent("import fs from 'node:fs';const t=setInterval(()=>{if(fs.existsSync(process.argv.at(-1)+'/images/10.png')){clearInterval(t);process.emit('SIGINT')}},10)"));
 const child=spawn(process.execPath,args,{stdio:'inherit'});
 assert.equal(await new Promise(resolve=>child.on('exit',resolve)),stop?130:0);
}
try{
 await run(true);
 const first=fs.readdirSync(path.join(out,'images'));
 assert(first.length>0&&first.length<count);
 assert(overlap);
 assert(!hits.has('/species'));
 assert.equal(hits.get('/denied.png'),1);
 assert.equal(hits.get('/missing.png'),1);
 hits.clear();await run();
 for(const name of first)assert(!hits.has('/images/'+name));
 assert.equal(fs.readdirSync(path.join(out,'images')).length,count);
 assert.equal(hits.get('/third.png'),2);
 assert(!hits.has('/species')&&!hits.has('/denied.png')&&!hits.has('/missing.png'));
 assert.equal(JSON.parse(fs.readFileSync(out+'.falhas.json','utf8')).length,2);
 assert(fs.existsSync(path.join(out,'bg.png')));
 assert(fs.readFileSync(path.join(out,'main.css'),'utf8').includes('./bg.png'));
 fs.unlinkSync(path.join(out,'images','10.png'));
 hits.clear();await run();
 assert.deepEqual([...hits.keys()].sort(),['/images/10.png']);
 hits.clear();await run();
 assert.equal(hits.size,0);
 const dir=out+'.paginas';
 fs.writeFileSync(path.join(dir,fs.readdirSync(dir)[0]),'corrupt');
 await run();
 assert.equal(hits.size,1);
 console.log('OK');
}finally{
 server.close();
 if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('clonador-check-'))fs.rmSync(root,{recursive:true});
}
