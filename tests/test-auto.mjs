import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'clonador-auto-'));
const out=path.join(root,'site');
const server=http.createServer((req,r)=>{
 r.setHeader('content-type','text/html');
 if(req.url==='/')return r.end('<a href="/script">JS</a><a href="/plain">static</a>');
 if(req.url==='/script')return r.end('<body><script>document.body.innerHTML="<h1>DINAMICO</h1>"</script></body>');
 if(req.url==='/plain')return r.end('<p>ESTATICO</p>');
 r.writeHead(404);r.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
async function run(...args){
 const child=spawn(process.execPath,['clonador.mjs','http://127.0.0.1:'+server.address().port,'-d','1','-o',out,...args],{stdio:'inherit'});
 assert.equal(await new Promise(resolve=>child.on('exit',resolve)),0);
}
try{
 await run();
 assert.equal(fs.readFileSync(path.join(out,'plain.html'),'utf8'),'<p>ESTATICO</p>');
 assert(fs.readFileSync(path.join(out,'script.html'),'utf8').includes('<body><h1>DINAMICO</h1>'));
 await run();
 await run('--max-pages','1');
 console.log('OK');
} finally {
 server.close();
 if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('clonador-auto-'))fs.rmSync(root,{recursive:true});
}
