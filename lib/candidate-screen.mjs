import {priceEvidence} from './price-evidence.mjs';
import {flowEvidence} from './investor-flow.mjs';
import {fetchKrxDay} from './krx-market.mjs';
import {quietPool,ordinary,shortRules,shortMethod,riskTitle,cautionTitle} from './short-screen.mjs';

export function scenarioFor(series,financials,horizon) {
  const evidence=priceEvidence(series);
  if (!evidence) return null;
  return {version:'observations-v1',status:'withheld',horizon:horizon==='long'?'12개월':'5거래일',
    basePrice:evidence.rows.at(-1).close,asOf:evidence.rows.at(-1).date,returns:null,paths:{},evidence,
    method:'실제 비수정 종가·고가·저가·거래량으로 관측 구간을 요약합니다. 미래 가격은 생성하지 않습니다.',
    limitations:'종가 '+evidence.observations+'개 기준입니다. 기업행동과 시장·업종 영향을 반영한 검증이 부족해 예상 수익률과 상승 확률은 제공하지 않습니다.'};
}

function pack(x,h) {
  const {quote:q,signal:s,financials:f,series,flow}=x;
  const short=h==='short';
  return {stockCode:q.stockCode,name:q.name,market:q.market,close:q.close,asOf:q.date,turnover:q.turnover,
    scenario:scenarioFor(series,f,h),flow,flowEvidence:flowEvidence(flow,h),financials:f,series,
    ...(short?{shortSignal:s,cautions:x.cautions}:{}),
    reasons:short?[
      '저가 '+s.priorLow.toLocaleString('ko-KR')+'원 → '+s.todayLow.toLocaleString('ko-KR')+'원 · 거래량은 직전 20일 평균의 '+Math.round(s.volumeRatio*100)+'%',
      (s.atLow?'장중 최저가로 마감 · ':'')+'반등 확인 전'+(x.cautions?.length?' · 주의 공시 확인 필요':'')
    ]:['매출 전년 동기 +'+f.revenue.growth.toFixed(1)+'%','영업이익 전년 동기 +'+f.operating.growth.toFixed(1)+'% · '+f.period.label]};
}

// Only pass the price-ranked, filing-checked list to the short side. No momentum fallback.
export function rankCandidates(items,reviewed=[]) {
  const valid=items.filter(x=>x.series.length>=3&&x.quote.turnover>0&&!x.risk);
  const quiet=reviewed.filter(x=>x.signal&&!x.risk);
  const coverage=(pool,h)=>{
    const checked=pool.filter(x=>flowEvidence(x.flow,h).checked).length;
    return {checked,total:pool.length,mode:checked?'flow_screened':'preliminary'};
  };
  const stats={short:coverage(quiet,'short'),long:coverage(valid,'long')};
  const passes=(x,h)=>!stats[h].checked||flowEvidence(x.flow,h).qualified;
  const short=quiet.filter(x=>passes(x,'short')).slice(0,4);
  const used=new Set(short.map(x=>x.quote.stockCode));
  const score=x=>Math.min(100,x.financials.revenue.growth)+Math.min(100,x.financials.operating.growth)+
    (x.financials.cash?.value>0?10:0)+flowEvidence(x.flow,'long').score;
  const long=valid.filter(x=>passes(x,'long')&&!used.has(x.quote.stockCode)&&
    x.financials?.revenue?.growth>0&&x.financials?.operating?.growth>0&&x.financials?.operating?.value>0)
    .sort((a,b)=>score(b)-score(a)).slice(0,4);
  return {short:short.map(x=>pack(x,'short')),long:long.map(x=>pack(x,'long')),flowCoverage:stats};
}

async function collect({key,now,signal,onProgress,fetcher,loadDay}) {
  const d=new Date(now.getTime()+9*3600000),days=[];
  if (d.getUTCHours()<16) d.setUTCDate(d.getUTCDate()-1);
  for (let i=0;i<48&&days.length<shortRules.window;i++,d.setUTCDate(d.getUTCDate()-1)) {
    signal?.throwIfAborted();
    if (d.getUTCDay()%6===0) continue;
    const date=d.toISOString().slice(0,10).replaceAll('-','');
    const timeout=AbortSignal.timeout(25000);
    const requestSignal=signal?AbortSignal.any([timeout,signal]):timeout;
    try {
      const [a,b]=await Promise.all(['KOSPI','KOSDAQ'].map(market=>
        loadDay({key,date,market,signal:requestSignal,fetcher})));
      if (!a.length&&!b.length) continue;
      if (!a.length||!b.length||a.some(q=>q.date!==date)||b.some(q=>q.date!==date)) break;
      days.unshift(a.concat(b));
    } catch(error) {
      signal?.throwIfAborted();
      if (!days.length) throw error;
      break;
    }
    if (days.length===1||days.length%5===0) onProgress({stage:'coverage',message:'KRX 시세 · '+days.length+' / 21거래일'});
  }
  return days;
}

export async function screenMarket({key,now=new Date(),signal,onProgress=()=>{},disclosures=[],financialFor,reviewFor,flowFor,fetcher=fetch,loadDay=fetchKrxDay}) {
  const empty=message=>({methodVersion:shortMethod,status:'unavailable',short:[],long:[],message});
  if (!key) return empty('KRX 연결이 필요합니다.');
  const days=await collect({key,now,signal,onProgress,fetcher,loadDay});
  const latest=days.at(-1);
  if (!latest) return empty('두 시장의 같은 날짜 시세를 확인하지 못했습니다.');
  const flows=new Map();
  const flow=async (quote,series)=>{
    const {stockCode,date:asOf}=quote;
    if (!flows.has(stockCode)) flows.set(stockCode,flowFor?
      await flowFor({stockCode,asOf,series,signal}):{status:'not_connected'});
    return flows.get(stockCode);
  };
  const passed=quietPool(days),checked=[];
  const info={sessions:days.length,pricePassed:passed.length,reviewed:0,risky:0,missing:0};
  for (const item of passed.slice(0,12)) {
    signal?.throwIfAborted();
    const {quote,series}=item;
    info.reviewed++;
    onProgress({stage:'coverage',message:'단타 · '+quote.name+' 최근 30일 공시 점검'});
    let filings;
    try {
      filings=await reviewFor(quote.stockCode);
      if (!Array.isArray(filings)||filings.some(f=>!f.title)) throw Error('incomplete');
    } catch {
      signal?.throwIfAborted();
      info.missing++;
      continue;
    }
    if (filings.some(f=>riskTitle.test(f.title))) { info.risky++; continue; }
    const cautions=filings.filter(f=>cautionTitle.test(f.title)).map(({title,url,receiptDate})=>({title,url,receiptDate}));
    checked.push({...item,cautions,flow:await flow(quote,series)});
  }

  const pool=latest.filter(x=>ordinary(x)&&x.close>0&&x.turnover>=1e10)
    .sort((a,b)=>b.turnover-a.turnover).slice(0,24);
  const items=[];
  for (const quote of pool) {
    signal?.throwIfAborted();
    onProgress({stage:'coverage',message:'장기 '+(items.length+1)+'/'+pool.length+' · '+quote.name+' 실적·위험 공시 확인'});
    const series=days.slice(-5).map(rows=>rows.find(r=>r.stockCode===quote.stockCode)).filter(Boolean);
    let financials;
    try { financials=await financialFor(quote.stockCode); }
    catch { signal?.throwIfAborted(); financials={status:'unavailable'}; }
    items.push({quote,series,financials,flow:await flow(quote,series),
      risk:disclosures.some(e=>e.stockCode===quote.stockCode&&/유상증자|전환사채|영업정지|소송/.test(e.title))});
  }
  const ranked=rankCandidates(items,checked);
  return {status:'available',...ranked,asOf:latest[0].date,universe:latest.length,reviewed:pool.length,
    shortScreen:info,methodVersion:shortMethod,
    message:(days.length<21?'시세가 21거래일 미만이라 단타 선별을 보류합니다.':
      '단타는 당일 −2~0%, 5일 −3~+1%에서 저가가 높아지고 거래량이 줄어든 종목을 찾습니다. 20일 최대 낙폭이 작은 순으로 최대 12곳의 공시를 확인합니다.')+
      ' 장기는 거래대금 100억원 이상 상위 24곳의 실적 성장을 비교합니다. 각 최대 4곳만 표시합니다.',
    limitations:'단타는 비수정 종가 기준 5일 최대 낙폭 3%, 20일 최대 낙폭 6% 이내입니다. 과거 낙폭은 미래 손실 한도가 아닙니다. 최근 30일 공시 제목으로 위험을 걸러내며 기사와 공시 본문은 따로 확인해야 합니다. 수급 자료가 없으면 예비 후보로만 표시합니다.'};
}
