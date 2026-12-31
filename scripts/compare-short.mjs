// Local diagnostic only. No trading, API calls, or forward-filled prices.
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {ordinary,quietPool} from '../lib/short-screen.mjs';

const dir=new URL('../data/krx-daily/',import.meta.url);
const files=new Set(readdirSync(dir));
const end=process.argv[2] || '20261230';
const dates=Array.from(files).filter(f=>f.startsWith('KOSPI-') && files.has(f.replace('KOSPI-','KOSDAQ-')))
  .map(f=>f.slice(6,14)).filter(d=>d<=end).sort().slice(-125);
if (dates.length!==125) throw Error('125 complete local KRX sessions are needed');
const days=dates.map(date=>['KOSPI','KOSDAQ'].flatMap(market=>
  JSON.parse(gunzipSync(readFileSync(new URL(market+'-'+date+'.json.gz',dir))))));
const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;

function legacy(snapshot) {
  const pool=snapshot.at(-1).filter(q=>ordinary(q)&&q.close>0&&q.turnover>=1e10)
    .sort((a,b)=>b.turnover-a.turnover).slice(0,24);
  return pool.map(q=>{
    const series=snapshot.slice(-5).map(day=>day.find(r=>r.stockCode===q.stockCode)).filter(Boolean);
    if (series.length<3 || q.close<=series[0].close) return null;
    const vol=mean(series.slice(0,-1).map(r=>r.volume));
    return {code:q.stockCode,score:(q.close/series[0].close-1)*100+2*Math.min(3,q.volume/Math.max(1,vol))};
  }).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,4).map(x=>x.code);
}

function measure(code,next) {
  const bars=next.map(day=>day.find(r=>r.stockCode===code));
  if (bars.some((r,i)=>!r || !r.open || !r.close || !r.low || !r.volume ||
    (i>0 && Math.abs(100*(r.close/bars[i-1].close-1)-r.changePercent)>.1))) return null;
  const entry=bars[0].open;
  return {code,ret:100*(bars.at(-1).close/entry-1),adverse:100*(Math.min(...bars.map(b=>b.low))/entry-1)};
}

// Exclude the current 21-session signal window. Hold for five sessions without overlapping periods.
const windows=[];
for(let i=20;i+5<days.length-21;i+=5) {
  const past=days.slice(i-20,i+1),next=days.slice(i+1,i+6);
  const baseline=legacy(past), quiet=quietPool(past).slice(0,4).map(x=>x.quote.stockCode);
  windows.push({date:dates[i],end:dates[i+5],baseline:baseline.map(c=>measure(c,next)),quiet:quiet.map(c=>measure(c,next))});
}
function summary(windows,key) {
  const trades=windows.flatMap(w=>w[key]),rows=trades.filter(Boolean);
  if (!rows.length) return {count:0};
  return {count:rows.length,unpriced:trades.length-rows.length,symbols:new Set(rows.map(r=>r.code)).size,
    lossCount:rows.filter(r=>r.ret<0).length,flat:rows.filter(r=>r.ret===0).length,
    avgReturn:mean(rows.map(r=>r.ret)),avgAdverse:mean(rows.map(r=>r.adverse)),
    worstAdverse:Math.min(...rows.map(r=>r.adverse)),below3:rows.filter(r=>r.adverse<=-3).length};
}
const common=windows.filter(w=>w.quiet.some(Boolean)&&w.baseline.some(Boolean));
console.log(JSON.stringify({from:windows[0].date,until:windows.at(-1).end,windows:windows.length,matched:common.length,
 baseline:summary(common,'baseline'),quiet:summary(common,'quiet'),allBaseline:summary(windows,'baseline')},null,2));
