import { rm, mkdir, cp, copyFile } from 'node:fs/promises';
const output = new URL('../dist/', import.meta.url);
await rm(output,{recursive:true,force:true});
await mkdir(output,{recursive:true});
await copyFile(new URL('../index.html',import.meta.url),new URL('index.html',output));
await cp(new URL('../src/',import.meta.url),new URL('src/',output),{recursive:true});
await cp(new URL('../assets/',import.meta.url),new URL('assets/',output),{recursive:true});
console.log('Build complete: dist/ (zero runtime build dependencies).');