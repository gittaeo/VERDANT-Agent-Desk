import {priceEvidence} from './price-evidence.mjs';

export const shortRules = Object.freeze({
  window:21, minCap:3000e8, minTurnover:20e8, minToday:10e8,
  minFive:-3, maxFive:1, maxDayLoss:2, maxDrawdown:6, maxFiveDrawdown:3,
  maxDailyLoss:4, maxDeviation:2, maxDownDays:10, maxMonth:10
});
export const shortMethod = 'pullback-v1';
export const riskTitle = /유상증자|전환사채|신주인수권|영업정지|거래정지|거래중단|상장폐지|감자결정|소송|회생절차|부도발생|공개매수|불성실공시|감사의견거절|횡령|배임|계약해지|관리종목/;
export const cautionTitle = /미확정|해명|조회공시|투자주의|투자경고|채무보증/;
const mean = numbers => numbers.reduce((sum,n)=>sum+n,0)/numbers.length;
const pct = (v,base) => 100*(v-base)/base;
const positive = n => Number.isFinite(n) && n>0;
export const ordinary = q => /^\d{6}$/.test(q.stockCode) &&
  !/스팩|리츠|우선주|[0-9]우|우B$|우$/.test(q.name);

// All inputs end at the signal close. Do not use subsequent highs, lows, news or returns.
export function quietSignal(series) {
  const r=shortRules;
  if (series.length!==r.window) return null;
  const z=series.at(-1), prev=series.at(-2);
  if (!ordinary(z) || !positive(z.marketCap) || z.marketCap<r.minCap || z.turnover<r.minToday) return null;
  for (const [i,row] of series.entries()) {
    if (row.stockCode!==z.stockCode || row.market!==z.market || !/^\d{8}$/.test(row.date) ||
        ![row.close,row.high,row.low,row.open,row.turnover,row.volume].every(positive) ||
        row.high<Math.max(row.open,row.close) || row.low>Math.min(row.open,row.close)) return null;
    if (i && (row.date<=series[i-1].date || !Number.isFinite(row.changePercent) ||
        Math.abs(pct(row.close,series[i-1].close)-row.changePercent)>.1)) return null;
  }
  const day=pct(z.close,prev.close), five=pct(z.close,series.at(-6).close);
  if (day>0 || day < -r.maxDayLoss || five>r.maxFive || five<r.minFive) return null;
  const last20=series.slice(1), avgTurnover=mean(last20.map(v=>v.turnover));
  const downDays=last20.filter((row,i)=>row.close<series[i].close).length;
  if (avgTurnover<r.minTurnover || downDays>r.maxDownDays) return null;
  const stats=priceEvidence(series), recent=priceEvidence(series.slice(-6));
  if (stats.drawdown < -r.maxDrawdown-1e-9 || recent.drawdown < -r.maxFiveDrawdown-1e-9 ||
      stats.worstDay < -r.maxDailyLoss-1e-9 || stats.dailyDeviation>r.maxDeviation+1e-9 ||
      stats.change>r.maxMonth+1e-9 || recent.bestDay>3.5+1e-9) return null;

  // Require a higher low with lighter trading and a close near the 20-session mean.
  const ma20=mean(last20.map(v=>v.close)), distance=pct(z.close,ma20);
  const volumeRatio=z.volume/mean(series.slice(0,-1).map(v=>v.volume));
  if (z.low<=prev.low || volumeRatio>=1 || distance < -2 || distance>3) return null;
  const recovery=Math.max(...series.slice(-3).map(v=>v.high));
  const floor=Math.min(prev.low,z.low);
  return {day,five,downDays,avgTurnover,ma20,volumeRatio,recovery,floor,
    priorLow:prev.low,todayLow:z.low,atLow:z.close===z.low,
    drawdown:stats.drawdown,worst:stats.worstDay,deviation:stats.dailyDeviation,
    fiveDrawdown:recent.drawdown,change20:stats.change};
}

export function quietPool(days) {
  if (days.length!==shortRules.window) return [];
  const byCode=new Map();
  for (const q of days.at(-1)) if (ordinary(q) && q.marketCap>=shortRules.minCap && q.turnover>=shortRules.minToday)
    byCode.set(q.stockCode,[]);
  for (const rows of days) for (const r of rows) byCode.get(r.stockCode)?.push(r);
  const list=[];
  for (const series of byCode.values()) {
    const signal=quietSignal(series);
    if (signal) list.push({quote:series.at(-1),series,signal});
  }
  return list.sort((a,b)=>b.signal.drawdown-a.signal.drawdown ||
    b.signal.worst-a.signal.worst || a.signal.deviation-b.signal.deviation ||
    b.signal.avgTurnover-a.signal.avgTurnover || a.quote.stockCode.localeCompare(b.quote.stockCode));
}
