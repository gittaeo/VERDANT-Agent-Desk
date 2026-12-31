import {fetchKrxDay} from './krx-market.mjs';
import {priceEvidence} from './price-evidence.mjs';
import {dateRange,reviewFilings} from './market-research.mjs';

const average = a => a.reduce((s,x)=>s+x,0)/a.length;
const positive = n => Number.isFinite(n) && n > 0;
const pct = (last,base) => (last/base-1)*100;
const rules = Object.freeze({
  sessions:60, breadth:20, maxDistance:5, maxAge:15, volatility:1.6, maxMove:4,
  maxDrawdown:8, maxRange:2.8, maxBelowHigh:20, turnover:3e9, cap:3e11
});

// Require all sessions. Never replace a missing close with a carry-forward or a zero.
export function reboundMetrics(rows) {
  if (rows.length !== rules.sessions) return null;
  const last = rows.at(-1);
  if (!/^\d{6}$/.test(last.stockCode) || !positive(last.marketCap) || last.marketCap < rules.cap ||
      /스팩|리츠|우선주|[0-9]우|우B$|우$/.test(last.name)) return null;
  for (const [i,r] of rows.entries()) {
    const prev = rows[i-1];
    if (!/^\d{8}$/.test(r.date) || r.stockCode !== last.stockCode || r.market !== last.market ||
        ![r.close,r.low,r.high,r.turnover,r.volume].every(positive) || r.high < r.close || r.low > r.close ||
        (prev && (prev.date >= r.date || !Number.isFinite(r.changePercent) ||
        Math.abs(pct(r.close,prev.close)-r.changePercent) > 0.1))) return null;
  }
  const prices = rows.map(r=>r.close), c = last.close, low = Math.min(...prices);
  const dist = pct(c,low), age = prices.length-1-prices.lastIndexOf(low);
  const recent = rows.slice(-rules.breadth);
  const avgValue = average(recent.map(r=>r.turnover));
  const ma5 = average(prices.slice(-5)), ma20 = average(prices.slice(-20));
  const change3 = pct(c,prices.at(-4)), belowHigh = pct(c,Math.max(...prices));
  if (avgValue < rules.turnover || dist <= 0 || dist > rules.maxDistance || age > rules.maxAge ||
      belowHigh <= -rules.maxBelowHigh || change3 <= 0 || c < ma5) return null;
  // Twenty close-to-close returns require twenty-one actual closes.
  const track = priceEvidence(rows.slice(-21));
  const range = average(recent.map(r=>pct(r.high,r.low)));
  const maxMove = Math.max(Math.abs(track.bestDay),Math.abs(track.worstDay));
  if (track.dailyDeviation > rules.volatility || maxMove > rules.maxMove ||
      track.drawdown < -rules.maxDrawdown || range > rules.maxRange) return null;
  let streak = 0;
  for (let i=prices.length-1;i>0 && prices[i]>prices[i-1];i--) streak++;
  return {low,lowDate:rows[prices.lastIndexOf(low)].date,age,dist,change3,streak,ma5,ma20,
    gap:pct(ma20,c),deviation:track.dailyDeviation,drawdown:track.drawdown,
    maxMove,range,avgValue,belowHigh,change20:track.change};
}

export function rankRebounds(byCode) {
  const passed = [];
  for (const series of byCode.values()) {
    const metrics = reboundMetrics(series);
    if (!metrics) continue;
    const {stockCode,name,market,close,date} = series.at(-1);
    passed.push({stockCode,name,market,close,asOf:date,strategy:'rebound',metrics,
      scenario:{evidence:priceEvidence(series)}, reasons:[
        '60일 최저 종가 대비 +' + metrics.dist.toFixed(2) + '%',
        '3거래일 등락 +' + metrics.change3.toFixed(2) + '%',
        metrics.ma5 === close ? '5일선 도달' : '5일선 상회'
      ]});
  }
  return passed.sort((a,b)=>a.metrics.deviation-b.metrics.deviation ||
    a.metrics.dist-b.metrics.dist || b.metrics.avgValue-a.metrics.avgValue);
}

async function collect({krxKey,signal,now,fetcher,loadDay=fetchKrxDay,progress}) {
  const today = dateRange(1,now).end;
  const d = new Date(Date.UTC(+today.slice(0,4),+today.slice(4,6)-1,+today.slice(6)));
  const byCode = new Map();
  let sessions=0,asOf,start,universe;
  for (let i=0;i<112 && sessions<rules.sessions;i++) {
    signal?.throwIfAborted();
    const date = d.toISOString().slice(0,10).replaceAll('-','');
    const weekday = d.getUTCDay();
    d.setUTCDate(d.getUTCDate()-1);
    if (weekday % 6 === 0) continue;
    const timeout = AbortSignal.timeout(25000);
    const requestSignal = signal ? AbortSignal.any([timeout,signal]) : timeout;
    const [a,b] = await Promise.all(['KOSPI','KOSDAQ'].map(market =>
      loadDay({key:krxKey,market,date,fetcher,signal:requestSignal})));
    if (!a.length && !b.length) continue;
    if (!a.length || !b.length || a.some(r=>r.date!==date) || b.some(r=>r.date!==date))
      throw Error('하루치 시세가 불완전합니다.');
    const all = a.concat(b);
    if (!sessions) {
      asOf=date;
      universe=all.length;
      for (const r of all) if (r.marketCap>=rules.cap) byCode.set(r.stockCode,[]);
    }
    for (const row of all) byCode.get(row.stockCode)?.push(row);
    start=date;
    sessions++;
    if (sessions===1 || sessions%5===0) progress('KRX 일별 시세 확인 중 · '+sessions+' / 60거래일');
  }
  if (sessions<rules.sessions) throw Error('60거래일 시세가 부족합니다.');
  for (const rows of byCode.values()) rows.reverse();
  return {asOf,start,sessions,universe,byCode};
}

export async function screenRebounds({key,krxKey,signal,now=new Date(),fetcher=fetch,loadDay,
  review=reviewFilings,progress=()=>{}}={}) {
  if (!krxKey || !key) throw Error('KRX와 DART 연결이 필요합니다.');
  const {byCode,...coverage}=await collect({krxKey,signal,now,fetcher,loadDay,progress});
  const passed=rankRebounds(byCode);
  const candidates=[];
  let risky=0,missing=0,checked=0;
  for (const candidate of passed.slice(0,12)) {
    signal?.throwIfAborted();
    progress(candidate.name+' · 최근 30일 공시 확인 중');
    checked++;
    let filings;
    try { filings=await review({key,stockCode:candidate.stockCode,now,signal,fetcher}); }
    catch { signal?.throwIfAborted(); missing++; continue; }
    if (filings.some(f=>/유상증자|전환사채|신주인수권|영업정지|거래정지|상장폐지|감자결정|소송|회생절차|부도발생/.test(f.title))) {
      risky++; continue;
    }
    candidates.push({...candidate,filings});
    if (candidates.length===4) break;
  }
  return {...coverage,candidates,rules,passed:passed.length,checked,missing,risky};
}
