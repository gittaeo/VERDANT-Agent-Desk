'use strict';
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleList=[['CHIEF','총괄','작업 배분 · 근거 종합'],['SCAN','탐색','실제 자료 · 후보 수집'],['VET','검증','자료 품질 · 조건 검사'],['BOOK','맥락','공시·뉴스 · 반대 근거'],['SIZE','규모','자금 상한 · 수수료'],['FILLS','기록','가상 관찰 · 기록'],['RISK','위험','거래량 · 불확실성']];
const labels={waiting:'대기',running:'실행 중',completed:'완료',partial:'부분 확인',blocked:'보류',rejected:'조건 탈락'};
const money=formatMoneyUSD;
const kst=v=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(v));
let events=[],selected='CHIEF',result=null,abort=null,toastTimer=null,statusInfo=null,paper=null,probeAbort=null;
const browserHistoryKey='verdant-agent-desk-history-v1';
function browserHistory(){try{const rows=JSON.parse(localStorage.getItem(browserHistoryKey)||'[]');return Array.isArray(rows)?rows.filter(r=>r?.version==='agent-desk-v1'&&typeof r.id==='string').slice(0,10):[]}catch{return []}}
function saveBrowserRun(run){try{localStorage.setItem(browserHistoryKey,JSON.stringify([run,...browserHistory().filter(r=>r.id!==run.id)].slice(0,10)))}catch{toast('브라우저 기록 저장 실패 · JSON으로 내보내 주세요.')}}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,4500)}
function showDialog(title,html){$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=html;$('#infoDialog').showModal()}
$('#closeDialog').onclick=()=>{probeAbort?.abort();$('#infoDialog').close();};
$('#infoDialog').addEventListener('cancel',()=>probeAbort?.abort());
async function api(path,body){const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const data=await r.json();if(!r.ok)throw Error(data.error||'조회 실패');return data}
function renderTeam(){
  $('#team').innerHTML=roleList.map(([id,name,job])=>{const e=events.findLast(x=>x.agent===id),state=e?.state||'waiting';return `<button class="agent ${esc(state)}" data-agent="${id}" aria-pressed="${selected===id}"><span class="agent-code">${id}</span><strong>${name}</strong><small>${job}</small><span class="state ${esc(state)}">${labels[state]||state}</span></button>`}).join('');
  $('#team').querySelectorAll('[data-agent]').forEach(button=>button.onclick=()=>{selected=button.dataset.agent;renderTeam();renderDetail()});
}
function renderDetail(){
  $('#selectedAgent').textContent=selected;const own=events.filter(e=>e.agent===selected),last=own.at(-1);
  if(!last){$('#agentDetail').innerHTML='<span class="large-symbol">◈</span><h3>작업을 기다리고 있습니다.</h3><p>서버에서 실행한 검사와 핵심 판단 근거가 여기에 표시됩니다.</p>';window.dispatchEvent(new Event('desk:update'));return}
  $('#agentDetail').innerHTML=`<span class="badge">${esc(labels[last.state]||last.state)}</span><h3>${esc(roleList.find(r=>r[0]===selected)[1])}의 검토 기록</h3>${own.slice(-12).map(e=>`<p><small class="muted">${kst(e.at)} · ${e.engine?'LLM 해석':'규칙·도구 실행'}</small><br>${esc(e.message)}${e.checks?`<table>${e.checks.map(c=>`<tr><td>${esc(c.name)}</td><td>${c.pass?'✓ 통과':'! 미통과'}</td></tr>`).join('')}</table>`:''}${e.evidenceIds?.length?`<br><small class="muted">근거 ${e.evidenceIds.map(esc).join(', ')}</small>`:''}</p>`).join('')}<p class="muted">표시된 내용은 실행 기록과 핵심 검토 요약입니다. 모델의 내부 사고 전체를 표시하지 않습니다.</p>`;
  window.dispatchEvent(new Event('desk:update'));
}
function renderEvents(){
  renderTeam();renderDetail();$('#eventCount').textContent=`${events.length}개 작업`;
  const timeline=$('#timeline'),nearBottom=timeline.scrollTop+timeline.clientHeight>=timeline.scrollHeight-80;
  timeline.innerHTML=events.map(e=>`<li><time>${kst(e.at)}</time><span class="timeline-code">${esc(e.agent)}</span><span>${esc(e.message)}</span></li>`).join('')||'<li class="empty">분석을 시작하면 실제 작업이 표시됩니다.</li>';
  if(nearBottom)timeline.scrollTop=timeline.scrollHeight;
}
function markInterrupted(){for(const [agent] of roleList){const last=events.findLast(e=>e.agent===agent);if(last?.state==='running')events.push({seq:events.length+1,agent,state:'partial',at:new Date().toISOString(),message:'작업 중단 · 완료 결과 없음',source:'browser'})}}
function safeUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null}catch{return null}}
function renderStockDigest(d){
 if(!d)return '';
 const names={dart:'공시',prices:'종가',financials:'재무',news:'뉴스'};
 return '<div class="stock-digest"><h3>먼저 확인할 결론</h3><strong>'+esc(d.conclusion)+'</strong><div class="source-readiness">'+d.sources.map(x=>'<span>'+esc(names[x.key])+' · '+esc(x.status==='available'?'조회 확인':x.status==='partial'?'부분 확인':'미확인')+'</span>').join('')+'</div><p>선별 뉴스 · 긍정 '+(d.news.support??'미확인')+' / 위험 '+(d.news.risk??'미확인')+' / 판단 보류 '+(d.news.watch??'미확인')+'건'+(d.news.partial?' · 일부 검색 실패':'')+'. 기사 수는 상승 확률이 아닙니다.</p><h4>다음에 확인할 조건</h4>'+d.recheck.map(x=>'<p>'+esc(x)+'</p>').join('')+'</div>';
}

function stockSummary(stock,digest){
  if(!stock?.brief)return '';
  const brief=stock.brief,link=(label,url)=>{const safe=safeUrl(url);return safe?`<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:esc(label)};
  const views=['short','long'].map(key=>{const view=brief[key];return `<article class="candidate"><h3>${esc(view.horizon)}</h3><p><strong>${esc(view.label)}</strong></p>${view.reasons.map(r=>`<p>${esc(r)}</p>`).join('')}<p class="muted">추가 확인</p>${view.checks.map(r=>`<p class="muted">${esc(r)}</p>`).join('')}</article>`}).join('');
  const filings = brief.topEvents.map(e => `
    <div class="filing">
      <div><strong>${esc(e.name || stock.company?.name)}</strong><time>${esc(String(e.date).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3'))}</time></div>
      <div>${link(e.title,e.url)}<p>${esc(e.takeaway)}</p></div>
    </div>`).join('') || '<p class="muted">주요 공시 없음</p>';
  const buckets = {support:'긍정 사건',risk:'위험 사건',watch:'방향 판단 보류'};
  const news = Object.entries(buckets).map(([key,title]) => {
    const items = stock.newsEvidence?.[key] || [];
    if (!items.length) return '';
    return `<div class="review"><strong>${title} · ${items.length}건</strong>
      ${items.map(item => `<p>${link(item.title,item.url)}<br>${esc(item.reason)}<br>
      <small class="muted">${esc(item.check)} · ${esc(item.timing)}</small></p>`).join('')}</div>`;
  }).join('');
  return `<section class="stock-brief">
    <h3>${esc(brief.headline)}</h3><p class="muted">${esc(brief.overview)}</p>
    ${renderStockDigest(digest)}
    <div class="candidates">${views}</div>
    <h3>${stock.company ? '주요 공시' : '시장 전체 주요 공시'}</h3>${filings}
    ${stock.company || news ? '<h3>분석 당시 뉴스와 판단 근거</h3>' + (news || '<p>방향을 판단할 기사를 확인하지 못했습니다. 기사 부족은 중립을 뜻하지 않습니다.</p>') : ''}
  </section>`;
}
function cryptoIdentity(c,all){
 const same=new Set(all.filter(x=>x.chain&&String(x.name).toLowerCase()===String(c.name).toLowerCase()).map(x=>x.chain+':'+x.contract)).size;
 const url=safeUrl(c.sourceUrl);
 return '<div class="crypto-identity">'+(same>1?'<strong class="asset-warning">같은 이름의 계약 '+same+'개 · 체인·주소 확인 필요</strong>':'')+'<span>거래쌍 '+esc(c.name)+' / '+esc(c.quoteSymbol||'상대 토큰 미제공')+' · '+esc(c.dex||'DEX 미제공')+'</span><span>'+(c.pairCount?'동일 토큰 '+c.pairCount+'개 페어 중 최대 유동성 페어':'이전 기록 · 다시 조회하면 페어 구분 표시')+'</span>'+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">이 페어의 원본 시세 ↗</a>':'')+'</div>';
}
function renderResult(saved=false){
  $('#exportButton').disabled=!result;if(!result)return;
  research.render(saved);
  $('#candidates').replaceChildren();
  if(result.market==='crypto'){
  const displayCandidates=result.candidates.map((c,i)=>({c,i})).filter(({c,i})=>!c.chain||!result.candidates.slice(0,i).some(other=>other.chain===c.chain&&other.contract===c.contract));
  $('#candidates').innerHTML=displayCandidates.map(({c,i})=>`<article class="candidate"><div class="candidate-top"><h3>${esc(c.name)}</h3><span class="badge">${esc(c.inspection?({PASS_PARTIAL:'추가 검증 필요',REJECT:'조건 미충족'}[c.inspection.decision]||c.inspection.decision):(c.strategy==='short'?'단타 관찰':'장기 관찰'))}</span></div>${c.chain?cryptoIdentity(c,result.candidates):''}<p class="muted asset-address">${esc(c.chain||c.market||'국내 주식')} · ${esc(c.stockCode||c.contract||'')}<br>${esc(c.pairAddress||'')}</p><div class="metrics"><div><small>${c.chain?`1 ${esc(c.name)} 가격 · USD`:'종가 · 원'}</small>${c.chain?formatTokenUSD(c.priceRaw??c.price):esc(Number(c.close).toLocaleString())}</div><div><small>${c.chain?'선택 페어 유동성 · USD':'기준일'}</small>${c.chain?money(c.liquidity):esc(c.asOf)}</div></div>${c.chain?`<p class="quote-caption">달러 표시 · 원화 아님 · ${esc(c.priceAsOf||result.createdAt||'시각 미확인')}</p>`:''}<div class="checks">${c.inspection?c.inspection.checks.map(check=>`<span class="check-item ${check.pass?'':'is-missing'}"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${check.pass?'<path d="m4 10 4 4 8-8"/>':'<circle cx="10" cy="10" r="7"/><path d="M10 6v5m0 2v1"/>'}</svg>${esc(check.name)}</span>`).join(''):(c.reasons||[]).map(esc).join('<br>')}</div>${c.risk?`<p>거래량 비율 ${c.risk.ratio===null?'미확인':Number(c.risk.ratio).toFixed(3)} · ${esc({HOLD_SIGNAL:'거래량 관찰 유지',CLOSE_SIGNAL:'거래량 급감 조건',UNKNOWN:'자료 미확인'}[c.risk.decision]||c.risk.decision)}</p>`:''}<p class="muted">${esc(c.inspection?.reason||'기존 VERDANT의 규칙 기반 후보입니다. 수익률 예측이 아닙니다.')}</p>${!c.chain&&c.stockCode?`<button data-stock-query="${esc(c.stockCode)}">기업·뉴스 상세 검토 ↗</button>`:''}${c.chain?`<button data-observe="${i}" ${c.inspection.decision==='REJECT'?'disabled':''}>관측 가격으로 가상 관찰 기록 +</button>`:''}</article>`).join('')||(result.stock?.company?'<p class="muted">선택한 기업의 상세 근거를 아래에서 확인하세요.</p>':'<p class="muted">조건에 맞는 후보가 없습니다. 임의 후보로 채우지 않습니다.</p>');
  }else if(result.strategy!=='rebound'&&!result.candidates.length&&!result.stock?.company){$('#candidates').innerHTML='<p class="muted">조건에 맞는 후보가 없습니다.</p>'}
  $('#candidates').querySelectorAll('[data-observe]').forEach(b=>b.onclick=()=>observe(Number(b.dataset.observe)));
  $('#reviews').innerHTML=result.reviews.filter(r=>r.status!=='not_configured' && !(r.status==='failed' && r.summary?.includes('Codex'))).sort((a,b)=>['CHIEF','BOOK','RISK'].indexOf(a.role)-['CHIEF','BOOK','RISK'].indexOf(b.role)).map(r=>`<div class="review"><strong>${esc({CHIEF:'종합 검토',BOOK:'근거 검토',RISK:'반대 검토'}[r.role]||r.role)} · ${r.status==='available'?'AI 해석':r.status==='failed'?'검토 실패':'LLM 미연결'}</strong><br>${esc(r.summary)}${r.evidenceIds?.length?`<br><small class="muted">참조 ${r.evidenceIds.map(id=>`<button type="button" class="evidence-citation" data-evidence-link="${esc(id)}">${esc(id)}</button>`).join(' ')}</small>`:''}</div>`).join('');
  const failedCodex = result.reviews.filter(r => r.status === 'failed' && r.summary?.includes('Codex'));
  if (failedCodex.length && !$('#reviews').children.length) {
    $('#reviews').innerHTML = '<p class="review">이 분석에서는 Codex 검토가 완료되지 않아 규칙 기반 결과만 표시합니다. 뉴스 조회는 독립적으로 동작합니다.</p>';
  }
  if(result.modelUsage){const u=result.modelUsage,n=v=>Number.isFinite(v)?Number(v).toLocaleString():'미제공';$('#reviews').insertAdjacentHTML('afterbegin',`<div class="usage-card"><strong>Codex 절약 검토 · ${u.cached?'캐시 재사용':'1회 통합 요청'}</strong><p>입력 ${n(u.input_tokens)} · 출력 ${n(u.output_tokens)} 토큰 / 전달 자료 ${n(u.inputCharacters)}자</p><small>BOOK·RISK·CHIEF를 한 번에 검토합니다. 캐시 토큰 0은 새 요청이 없는 경우에만 표시합니다.</small></div>`);}
  $('#reviews').insertAdjacentHTML('afterbegin',stockSummary(result.stock,result.stockDigest));
  $('#evidence').innerHTML=result.evidence.map(e=>{const url=safeUrl(e.url);return `<details data-evidence-id="${esc(e.id)}"><summary>${esc(e.id)} · ${esc(e.kind)} · ${esc(e.observedAt)}</summary>${url?`<p><a target="_blank" rel="noopener noreferrer" href="${esc(url)}">조회 출처 열기 ↗</a></p>`:''}<pre>${esc(JSON.stringify(e.value,null,2))}</pre></details>`}).join('');
}
$('#runForm').onsubmit=async e=>{
  e.preventDefault();if(abort||!research.begin())return;abort=new AbortController();events=[];result=null;renderEvents();
  $('#conclusion').textContent='실제 자료를 확인하고 있습니다.';$('#candidates').innerHTML='';$('#warnings').innerHTML='';$('#reviews').innerHTML='';$('#evidence').innerHTML='';$('#exportButton').disabled=true;
  $('#runButton').disabled=true;$('#cancelButton').hidden=false;$('#runState').textContent='팀 분석 실행 중';
  try{
    const response=await fetch('/api/desk/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({strategy:research.strategy(),market:$('#market').value,query:$('#query').value.trim(),modelMode:$('#modelMode').value}),signal:abort.signal});
    if(!response.ok)throw Error('분석 요청 실패');
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',received=false;
    const process=line=>{if(!line.trim())return;const data=JSON.parse(line);if(data.type==='event'){events.push(data.data);if(research.strategy()==='rebound'&&data.data.agent==='SCAN')$('#conclusion').textContent=data.data.message;renderEvents()}else if(data.type==='result'){result=data.data;received=true;if(statusInfo?.execution==='hosted')saveBrowserRun(result);renderResult()}else if(data.type==='error')throw Error(data.data.message)};
    while(true){const {value,done}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const lines=buffer.split('\n');buffer=lines.pop();for(const line of lines)process(line)}
    buffer+=decoder.decode();if(buffer.trim())process(buffer);if(!received)throw Error('완료 결과를 받지 못했습니다. 연결을 확인해 주세요.');
  }catch(error){const cancelled=error.name==='AbortError';$('#runState').textContent=cancelled?'분석 취소':'분석 실패';$('#conclusion').textContent=cancelled?'분석을 취소했습니다. 완료 결과로 저장하지 않습니다.':error.message;markInterrupted();renderEvents();toast(cancelled?'분석 취소':error.message)}finally{abort=null;research.busy(false);$('#runButton').disabled=false;$('#cancelButton').hidden=true;window.dispatchEvent(new Event('desk:update'))}
};
$('#cancelButton').onclick=()=>abort?.abort();

$('#exportButton').onclick=()=>{if(!result)return;const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));a.href=url;a.download=`verdant-${result.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
research.init();
$('#settingsButton').onclick=()=>{
 const models=statusInfo?.models||{},options=Object.entries(models).filter(([id,m])=>id!=='rules'&&m.configured).map(([id,m])=>'<option value="'+esc(id)+'">'+esc(id==='codex'?'Codex · PC 로그인':id==='ollama'?'로컬 LLM':'외부 API')+'</option>').join('');
 showDialog('연결·엔진 점검','<p>자료 키 설정과 실제 응답 성공은 구분합니다. 아래 상태는 서버 설정 여부이며, 실제 조회 결과는 각 분석에서 확인합니다.</p><div class="source-readiness">'+Object.entries(statusInfo?.sources||{}).map(([id,set])=>'<span>'+esc({dart:'DART',krx:'KRX',news:'뉴스',flow:'외인·기관 수급'}[id]||id)+' · '+(set?'키 설정':'미설정')+'</span>').join('')+'</div><h3>Codex · PC 로그인 연결</h3><p>'+ (models.codex?.configured?'이 PC의 Codex CLI를 사용하도록 설정됐습니다. 로그인 성공 여부는 실제 점검으로 확인합니다.':'PC 실행본에서 VERDANT_CODEX_ENABLED=1로 설정하고 Codex CLI에 로그인하세요. 웹 서버에서는 PC의 로그인을 사용할 수 없습니다.')+'</p><p>규칙 검사는 모델 토큰을 사용하지 않습니다. Codex는 실행 시 압축 자료로 한 번만 요청하고 15분간 동일 자료의 캐시를 재사용합니다. 자동 반복·재시도는 하지 않습니다. 입력 자료는 최대 약 6천 자이며 CLI 기본 지침 토큰은 별도입니다. 실제 토큰은 완료 결과에 표시합니다.</p><label>점검할 엔진<select id="probeMode">'+(options||'<option value="rules">설정된 LLM 없음</option>')+'</select></label><p><button id="probeModel" '+(!options?'disabled':'')+'>예제 응답 1회 점검</button></p><div id="probeResult" role="status">짧은 가상 예제로 응답·JSON·근거 ID 형식을 확인합니다. 원장과 기존 분석은 변경하지 않습니다.</div><details><summary>다른 엔진 설정</summary><p>.env.local의 VERDANT_OLLAMA_MODEL/URL 또는 VERDANT_API_MODEL/BASE_URL/KEY를 설정한 후 PC 서버를 재시작합니다. 모델 다운로드는 자동으로 하지 않습니다.</p></details>');
 $('#probeModel').onclick=async()=>{const button=$('#probeModel'),output=$('#probeResult');button.disabled=true;probeAbort=new AbortController();output.textContent='엔진 응답과 근거 ID를 확인하고 있습니다…';try{const response=await fetch('/api/desk/diagnostics',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({modelMode:$('#probeMode').value}),signal:probeAbort.signal});const data=await response.json();if(!response.ok)throw Error(data.error||'점검 실패');const usage=data.usage;output.textContent=(data.status==='available'?'응답 확인 · ':'점검 보류 · ')+data.message+(usage?' 입력 '+(usage.input_tokens??'미제공')+' / 출력 '+(usage.output_tokens??'미제공')+' 토큰'+(data.cached?' · 캐시 재사용':''):'');}catch(e){output.textContent=e.name==='AbortError'?'점검을 취소했습니다.':'응답을 확인하지 못했습니다. 서버 설정·로그인·사용 한도를 확인하세요.';}finally{button.disabled=false;probeAbort=null;}};
};
async function loadPaper(){paper=await api('/api/desk/paper');renderPaper()}
function renderPaper(){
  const unpriced=paper.positions.some(p=>p.status==='unpriced');
  const marked=paper.positions.reduce((s,p)=>s+(p.quote?.price||p.entryPrice)*p.quantity,0);
  $('#paperSummary').innerHTML=`<div><small>가상 현금</small>${money(paper.cash)}</div><div><small>최근 관측 총자산 · 매도 수수료 전${unpriced?' · 미평가 포함':''}</small>${money(paper.cash+marked)}</div><div><small>열린 관찰</small>${paper.positions.length} / 7</div>`;
  $('#positions').innerHTML=paper.positions.map(p=>`<div class="position"><div><strong>${esc(p.name)}</strong><p>${money(p.dollars)} · ${esc(p.status)} · ${esc(p.risk?.decision||'첫 감시 전')}<br>최근 관측 ${esc(p.quote.at)}<br>${esc(p.assumption)}</p></div><button data-close="${esc(p.id)}">관찰 종료</button></div>`).join('')||'<p class="muted">열린 관찰이 없습니다. 자동 진입은 필수 검증 부족으로 보류됩니다.</p>';
  $('#positions').querySelectorAll('[data-close]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{paper=await api('/api/desk/paper',{type:'close',id:b.dataset.close});renderPaper();toast('원장 확인 완료. 가격 미확인 시 관찰이 유지됩니다.')}catch(e){toast(e.message);b.disabled=false}});
  $('#closed').innerHTML=paper.closed.slice().reverse().map(p=>`<div class="position"><div>${esc(p.name)} · ${esc(p.reason)}<p>${esc(p.closedAt)}</p></div><span>${money(p.pnl)}</span></div>`).join('')||'<p class="muted">종료 기록 없음</p>';
  window.dispatchEvent(new Event('desk:update'));
}
function observe(index){const c=result?.candidates[index];if(!c)return;showDialog('관측 가격으로 가상 관찰',`<p><strong>${esc(c.name)} · ${esc(c.chain)}</strong></p><p>검증되지 않은 자산의 관측 가격을 기록하는 실험입니다. 실제 주문이나 실행 가능한 모의 체결이 아닙니다. 수수료는 0.45%, 최소 $0.95로 계산합니다.</p><form id="observeForm"><label>가상 금액 USD (최소 50, 남은 현금의 최대 6%)<input id="observeAmount" type="number" min="50" step="0.01" value="50" required></label><p><button class="primary">가상 관찰 기록</button></p><p id="observeError" role="status"></p></form>`);$('#observeForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{paper=await api('/api/desk/paper',{type:'observe',chain:c.chain,pair:c.pairAddress,name:c.name,dollars:Number($('#observeAmount').value)});renderPaper();$('#infoDialog').close();toast('가상 관찰을 기록했습니다.')}catch(e){$('#observeError').textContent=e.message;button.disabled=false}}}
$('#paperButton').onclick=()=>$('#paperSection').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
$('#refreshPaper').onclick=async()=>{const b=$('#refreshPaper');b.disabled=true;try{paper=await api('/api/desk/paper',{type:'refresh'});renderPaper();toast('가격·위험 확인 완료')}catch(e){toast(e.message)}finally{b.disabled=false}};
renderTeam();
api('/api/desk/status').then(data=>{statusInfo=data;$('#connection').textContent=data.execution==='hosted'?'웹 연결됨':'PC 서버 연결됨';$('#connection').dataset.ready='';research.restore();for(const id of ['codex','ollama','compatible']){const model=data.models?.[id],option=$('#modelMode').querySelector(`[value="${id}"]`);option.disabled=!model?.configured;option.textContent=`${id==='codex'?'Codex · 1회 절약 검토':id==='ollama'?'로컬 LLM':'외부 API'} · ${model?.configured?(model.model||'PC 로그인 사용'):'미설정'}`}$('#modeNote').textContent=`실제 주문 없음 · ${data.background} · 근거 ID로 검토 내용을 확인하세요.`;if(data.execution==='hosted'){$('#paperSummary').textContent='모의 원장·5분 감시는 PC 서버에서 사용할 수 있습니다. 웹 분석 기록은 이 브라우저에 저장됩니다.';$('#refreshPaper').disabled=true}else loadPaper().catch(()=>$('#paperSummary').textContent='원장 연결을 확인해 주세요.')}).catch(()=>{$('#connection').textContent='데스크 API 연결 실패';$('#paperSummary').textContent='데스크 API 연결을 확인해 주세요.'});
setInterval(()=>{if(statusInfo?.execution==='local'&&document.visibilityState==='visible')loadPaper().catch(()=>{})},30000);

document.addEventListener('click',event=>{const button=event.target.closest('[data-evidence-link]');if(!button)return;const item=[...document.querySelectorAll('[data-evidence-id]')].find(node=>node.dataset.evidenceId===button.dataset.evidenceLink);if(!item)return;item.open=true;const parent=item.parentElement.closest('details');if(parent)parent.open=true;item.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});item.querySelector('summary')?.focus({preventScroll:true});});
