import test from 'node:test';
import assert from 'node:assert/strict';
import {quietSignal,quietPool} from '../lib/short-screen.mjs';
import {screenMarket,rankCandidates} from '../lib/candidate-screen.mjs';
import {selectNewsEvidence} from '../lib/news-evidence.mjs';

const now=new Date('2026-12-30T08:00:00Z');
const dates=[];
for (let d=new Date(now);dates.length<21;d.setUTCDate(d.getUTCDate()-1))
  if (d.getUTCDay()%6) dates.unshift(d.toISOString().slice(0,10).replaceAll('-',''));
function history(code='000001',prices={}) {
  const closes=dates.map((_,i)=>prices[i]??(i===19?10100:10000));
  return closes.map((close,i)=>({date:dates[i],name:'종목'+code,stockCode:code,market:'KOSPI',
    close,open:close,low:close-(i===19?300:50),high:close+100,
    changePercent:i?(close/closes[i-1]-1)*100:0,marketCap:4e11,volume:i===20?80:100,turnover:4e9}));
}
test('Quiet, lower close with a higher low sets observation levels from past bars',()=>{
  const s=quietSignal(history());
  assert.ok(s.day<0);
  assert.equal(s.five,0);
  assert.equal(s.downDays,1);
  assert.equal(s.recovery,10200);
  assert.equal(s.floor,9800);
  assert.equal(s.volumeRatio,.8);
  assert.ok(quietSignal(history('000001',{20:10100}))); // exactly +1% in five sessions
});
test('Reject a winner, a spike, a large historic loss, illiquidity, or incomplete records',()=>{
  const edit=(i,values)=>history().map((row,j)=>j===i?{...row,...values}:row);
  for(const rows of [history('000001',{20:10110}),history('000001',{19:9900}),
    history('000001',{15:9790}),history('000001',{5:9300}),history('000001',{16:10400}),
    history().slice(1),edit(17,{close:null}),edit(10,{changePercent:10}),edit(20,{volume:100}),
    edit(20,{turnover:900000000}),edit(20,{low:9800}),edit(20,{marketCap:2e11}),
    edit(1,{date:dates[0]}),edit(3,{volume:0}),edit(8,{open:0})]) assert.equal(quietSignal(rows),null);
});
test('Lower past loss takes priority regardless of larger turnover or gains elsewhere',()=>{
  const a=history('000001'),b=history('000002',{19:10050});
  const items=quietPool(a.map((r,i)=>[r,b[i]]));
  assert.deepEqual(items.map(i=>i.quote.stockCode),['000002','000001']);
  assert.deepEqual(rankCandidates(items).short,[]);
});
const base={
  key:'test',now,
  loadDay:async({date,market})=>{
    const i=dates.indexOf(date);
    if(i<0) return [];
    if(market==='KOSDAQ')return [{...history('888888')[i],market,volume:0}];
    return [history('000001')[i],history('000002')[i],history('000003')[i],
      {...history('000004',{20:10900})[i],turnover:2e10}];
  },
  reviewFor:async code=>{
    if(code==='000003')throw Error('missing');
    return [{title:code==='000002'?'[기재정정]거래처와의거래중단':'풍문또는보도에대한해명(미확정)'}];
  },
  financialFor:async()=>({revenue:{growth:5},operating:{growth:4,value:2},period:{label:'표본'}})
};
test('Market scan goes beyond turnover leaders, blocks missing and risky filings, shows caution',async()=>{
  const result=await screenMarket(base);
  assert.equal(result.methodVersion,'pullback-v1');
  assert.equal(result.asOf,dates[20]);
  assert.deepEqual(result.shortScreen,{sessions:21,pricePassed:3,reviewed:3,risky:1,missing:1});
  assert.deepEqual(result.short.map(c=>c.stockCode),['000001']);
  assert.equal(result.short[0].cautions.length,1);
  assert.equal(result.short[0].scenario.evidence.observations,21);
  assert.equal(result.short[0].scenario.returns,null);
  assert.equal(result.flowCoverage.short.mode,'preliminary');
  assert.deepEqual(result.long.map(c=>c.stockCode),['000004']);
});
test('Zero candidates stays empty with failed disclosure checks or a missing exchange',async()=>{
  assert.deepEqual((await screenMarket({...base,reviewFor:undefined})).short,[]);
  const partial=await screenMarket({...base,loadDay:a=>a.market==='KOSDAQ'&&a.date===dates[8]?[]:base.loadDay(a)});
  assert.equal(partial.short.length,0);
  assert.equal(partial.shortScreen.sessions,12);
  assert.equal(partial.long.length,1);
});
test('Short ticker matching excludes sports teams and unrelated ticker substrings',()=>{
  const items=['KT 유니폼 그대로 FA 도장','KT, 창단 멤버와 20억 FA 계약','SKT 실적 호조',
    'KTX 열차 운행','KT&G 자사주 매입','KTX 예매 KT AI도 가능','KT 영업이익 증가']
    .map((title,i)=>({title,url:'https://example.org/'+i,publishedAt:now.toISOString()}));
  const s=selectNewsEvidence({company:{name:'KT'},news:{status:'available',items},now});
  assert.equal(s.excluded,5);
  assert.equal(s.watch.length,1);
  assert.equal(s.support.length,1);
});
