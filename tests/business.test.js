import test from 'node:test';
import assert from 'node:assert/strict';
import {businessRows,businessMetrics,businessStatus,businessWeek,formatUnits,businessCsv} from '../src/business.js';
const now=new Date(2026,11,11,12).getTime();
const createdAt=new Date(2026,11,11,9).toISOString(),confirmedAt=new Date(2026,11,11,10).toISOString();
const base={id:'a',amount:'10.0000001',assetCode:'XLM',assetIssuer:'',status:'paid',hash:'a'.repeat(64),createdAt,confirmedAt,concept:'Cafe',memo:'AQ1'};
const requests=[base,{...base,id:'b',amount:'0.0000002',hash:'b'.repeat(64)},{...base,id:'c',amount:'99',assetCode:'USDC',assetIssuer:'G'+'A'.repeat(55)},{...base,id:'d',status:'pending',hash:'',expiresAt:new Date(now+10000).toISOString()},{...base,id:'e',status:'pending',hash:'',expiresAt:new Date(now-10000).toISOString()},{...base,id:'f',hash:'',amount:'100'}];
test('business counts only proof-linked paid requests and sums XLM precisely',()=>{
 const m=businessMetrics(requests,now);
 assert.equal(m.total,100000003n);assert.equal(m.paid,3);assert.equal(m.pending,1);assert.equal(m.expired,1);assert.equal(m.average,50000002n);assert.equal(formatUnits(m.total,'en-US'),'10.0000003');assert.equal(businessStatus(requests[5],now),'other');
});
test('period uses confirmation date for paid requests and supports search, status and expiration',()=>{
 const old={...base,id:'old',createdAt:new Date(2026,10,1).toISOString(),confirmedAt};
 assert.equal(businessRows([...requests,old],{period:'today',status:'paid',query:'cafe',now}).length,4);
 assert.deepEqual(businessRows(requests,{status:'expired',now}).map(r=>r.id),['e']);
 assert.equal(businessWeek(requests,now).length,7);assert.equal(businessWeek(requests,now)[6].total,100000003n);
});
test('CSV protects formula cells, quotes and newlines and uses only requested rows',()=>{
 const csv=businessCsv([{...base,concept:' =HYPERLINK("bad")'}],{headers:['id','concept'],status:{paid:'paid'}},now);
 assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes("' =HYPERLINK"));assert.ok(csv.includes('""bad""'));assert.ok(csv.includes(base.hash));assert.ok(!csv.includes('undefined'));
});

test('explicitly expired records never count as pending',()=>{
 const r={...base,status:'expired',hash:''};
 assert.equal(businessStatus(r,now),'expired');
 assert.equal(businessMetrics([r],now).pending,0);
});
