import http from 'node:http';
import smartQuote from '../api/smart-quote.js';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPublicConfig, toConfigJavaScript } from './public-config.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const config = loadPublicConfig(root);
const types = {'.webp':'image/webp','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.json':'application/json'};
const port = Number(process.env.PORT || 5173);
http.createServer(async (req,res)=>{
  try {
    const url = new URL(req.url,'http://localhost');
    let name = decodeURIComponent(url.pathname);
    if(name==='/api/smart-quote'){await smartQuote(req,res);return;}
    if (name === '/config.js') { res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(toConfigJavaScript(config)); return; }
    if (name === '/') name = '/index.html';
    if (!(/^\/src\/[A-Za-z0-9_./-]+\.(js|css)$/.test(name) || /^\/assets\/[A-Za-z0-9_.-]+\.(png|jpe?g|webp)$/.test(name) || name==='/index.html')) {res.writeHead(404);res.end('Not found');return;}
    const target=path.resolve(root,'.'+name);
    if (!target.startsWith(root+path.sep)) { res.writeHead(403);res.end();return; }
    if (!(await stat(target)).isFile()) throw new Error('not file');
    const body=await readFile(target);
    res.writeHead(200,{'Content-Type':types[path.extname(target)] || 'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(body);
  } catch {res.writeHead(404);res.end('Not found');}
}).listen(port,'127.0.0.1',()=>console.log(`AYNQORA http://127.0.0.1:${port}`));
