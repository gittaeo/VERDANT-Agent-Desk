import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDeskNews} from '../lib/desk-news.mjs';

const config = {newsClientId:'test',newsClientSecret:'fake'};
const stock = {name:'예시기업',code:'123456',asOf:'20260101'};
const now = Date.parse('2026-01-03T02:00:00Z');

test('Selected candidate news is cached for ten minutes and labeled relative to the price date',async()=>{
  let calls=0,time=now;
  const lookup=createDeskNews({clock:()=>time,load:async({query})=>{
    calls++;
    return {status:'available',items:[{title:query+' 공급계약',url:'https://example.org/a',publishedAt:'2026-01-02T01:00:00Z'}]};
  }});
  const [a,b]=await Promise.all([lookup(stock,config),lookup(stock,config)]);
  assert.equal(a.data.support[0].timing,'기준 종가 이후 기사');
  assert.equal(a.data.reviewed,1);
  assert.deepEqual(a,b);
  assert.equal(calls,1);
  assert.ok(!JSON.stringify(a).includes(config.newsClientSecret));
  await lookup({...stock,code:'654321',name:'다른기업'},config);
  assert.equal(calls,2);
  time+=600001;
  await lookup(stock,config);
  assert.equal(calls,3);
});

test('An empty news result, an invalid query and an unconfigured provider are distinct',async()=>{
  let calls=0;
  const lookup=createDeskNews({load:async()=>{calls++;return {status:'available',items:[]};}});
  assert.equal((await lookup({...stock,name:''},config)).status,400);
  assert.equal((await lookup({...stock,code:'bad'},config)).status,400);
  assert.equal((await lookup(stock,{})).data.status,'not_connected');
  assert.equal(calls,0);
  const empty=await lookup(stock,config);
  assert.equal(empty.data.status,'available');
  assert.equal(empty.data.reviewed,0);
});

test('Provider failures can be retried without waiting for the cache to expire',async()=>{
  let calls=0;
  const lookup=createDeskNews({load:async()=>({status:++calls===1?'unauthorized':'available',items:[]})});
  assert.equal((await lookup(stock,config)).data.status,'unauthorized');
  assert.equal((await lookup(stock,config)).data.status,'available');
  assert.equal(calls,2);
});
