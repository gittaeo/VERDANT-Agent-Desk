import test from 'node:test';
import assert from 'node:assert/strict';
import {reboundMetrics, screenRebounds} from '../lib/rebound.mjs';
import {runDesk} from '../lib/agent-desk.mjs';

function series(code='123450',market='KOSPI') {
  const prices=Array.from({length:60},(_,i)=>10100 + Math.round(55*Math.sin(i)));
  prices.splice(55,5,10020,9950,9970,10000,10030);
  return prices.map((close,i)=>({
    stockCode:code,name:'예시기업',market,date:new Date(Date.UTC(2025,10,1+i)).toISOString().slice(0,10).replaceAll('-',''),
    close,high:close+50,low:close-50,turnover:1e10,volume:1000000,marketCap:1e12,
    changePercent:i?(close/prices[i-1]-1)*100:0
  }));
}
function change(r,i,p){
  r[i].close=p;r[i].low=p-20;r[i].high=p+20;
  for(let j=i;j<r.length&&j<i+2;j++)r[j].changePercent=(r[j].close/r[j-1].close-1)*100;
  return r;
}
test('A quiet recovery uses sixty closes and twenty daily changes',()=>{
  const x=reboundMetrics(series());
  assert.equal(x.low,9950);
  assert.equal(x.streak,3);
  assert.equal(x.age,3);
  assert.equal(x.ma5,9994);
  assert.equal(x.dist.toFixed(2),'0.80');
  assert.ok(x.deviation<1.6 && x.drawdown<0);
});
test('Rejects missing or stale quotes, trading halts, sharp drops and price discontinuities',()=>{
  const bad=series(); bad[15].changePercent=20;
  const frozen=series();frozen[3].volume=0;
  const duplicate=series();duplicate[5].date=duplicate[4].date;
  const wide=series();wide.slice(-20).forEach(x=>x.high+=500);
  for (const r of [series().slice(1),bad,frozen,duplicate,wide,change(series(),59,9900),change(series(),43,11000)])
    assert.equal(reboundMetrics(r),null);
});
const fixture=()=>{
  let i=59;
  const a=series(),b=series('456780','KOSDAQ');
  return {key:'x',krxKey:'y',review:async()=>[],loadDay:async({market,date})=>{
    const item={...(market==='KOSPI'?a[i]:b[i]),date};
    if(market==='KOSDAQ')i--;
    return [item];
  }};
};
test('DART risk and missing checks cannot be replaced with stock picks',async()=>{
  const s=await screenRebounds({...fixture(),review:async({stockCode})=>{
    if(stockCode==='123450') return [{title:'유상증자결정'}];
    throw Error('missing');
  }});
  assert.deepEqual([s.passed,s.missing,s.risky,s.candidates.length],[2,1,1,0]);
});
test('Inconsistent exchange coverage and user cancellation fail closed',async()=>{
  await assert.rejects(screenRebounds({...fixture(),loadDay:async({date,market})=>market==='KOSPI'?[{date}]:[]}),/불완전/);
  await assert.rejects(screenRebounds({...fixture(),signal:AbortSignal.abort()}),{name:'AbortError'});
});
test('Monthly research uses no model calls, stores the strategy and preserves actual observations',async()=>{
  let called=false;
  const r=await runDesk({strategy:'rebound',market:'stocks',query:'',stockConfig:fixture(),llm:{provider:'codex',enabled:true},
    batchReviewer:()=>{called=true;}});
  assert.equal(called,false);
  assert.equal(r.strategy,'rebound');
  assert.equal(r.candidates[0].scenario.evidence.observations,60);
  assert.equal(r.candidates[0].scenario.returns,undefined);
  assert.equal(r.candidates.length,2);
  assert.equal(r.paper.orders.length,0);
});
