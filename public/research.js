'use strict';

// The desk replays completed reports locally. Only submitting the form starts research.
const research = (() => {
  let mode = 'scan', revision = 0, previousScan = null, focusedCode = '';
  const drafts = {company:'', crypto:''};
  const watchKey = 'verdant-research-watch-v1';
  const fmt = n => Number.isFinite(n) ? n.toLocaleString('ko-KR') : '—';
  const pct = n => Number.isFinite(n) ? (n > 0 ? '+' : '') + n.toFixed(2) + '%' : '—';
  const tone = n => n > 0 ? 'rise' : n < 0 ? 'fall' : '';
  const day = d => String(d || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3');
  const stamp = d => new Date(d).toLocaleString('sv-SE', {timeZone:'Asia/Seoul'}).slice(0,16).replaceAll('-', '.');
  const isScan = r => r.market === 'stocks' && !r.query?.trim();
  const hosted = () => statusInfo?.execution === 'hosted';
  const history = () => hosted() ? browserHistory() : api('/api/desk/history');
  const getReport = row => hosted() ? row : api('/api/desk/history/' + encodeURIComponent(row.id));

  function setMode(next, query, focus = false) {
    if (abort) return;
    revision++;
    const field = $('#query');
    if (mode === 'crypto' || mode === 'company') drafts[mode] = field.value;
    mode = next;
    $('#market').value = mode === 'crypto' ? 'crypto' : 'stocks';
    const screening = mode === 'scan' || mode === 'rebound';
    $('#scope').hidden = !screening;
    $('#scope').textContent = mode === 'rebound' ? '60일 저점 · 낮은 변동성 · 초기 반등' : '단타 · 눌림 관찰 / 장기 · 실적 성장';
    $('#runForm').classList.toggle('is-rebound',mode==='rebound');
    if (mode==='rebound') $('#modelMode').value='rules';
    $('.engine').hidden=mode==='rebound';
    $('.runbar .query').hidden = field.disabled = screening;
    field.required = !field.disabled;
    field.value = screening ? '' : query ?? drafts[mode];
    field.placeholder = mode === 'crypto' ? '코인 이름 또는 계약 주소' : '기업명 또는 종목코드';
    field.setCustomValidity('');
    $('#runButton span').textContent = {scan:'시장 탐색 시작',rebound:'저점 후보 찾기', company:'기업 분석 시작', crypto:'시세 조회'}[mode];
    for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    if (focus && field.required) field.focus();
    window.dispatchEvent(new Event('desk:update'));
  }

  function readWatch() {
    try {
      const data = JSON.parse(localStorage.getItem(watchKey));
      return Array.isArray(data) ? data.filter(s => /^\d{6}$/.test(s?.stockCode) && typeof s.name === 'string') : [];
    } catch { return []; }
  }

  function drawWatch() {
    const list = readWatch(), el = $('#watchlist');
    el.hidden = !list.length;
    el.innerHTML = '<span>관심 종목</span>' + list.map(s =>
      `<span class="saved"><button data-pick="${esc(s.stockCode)}" title="기업 분석에 입력">${esc(s.name)}</button><button data-remove="${esc(s.stockCode)}" aria-label="${esc(s.name)} 관심 해제">×</button></span>`
    ).join('');
    const star = $('#starStock');
    if (star) star.setAttribute('aria-pressed',list.some(s => s.stockCode === star.dataset.code));
  }

  function toggleStock(stockCode, name) {
    const list = readWatch().filter(s => s.stockCode !== stockCode);
    if (name && !readWatch().some(s => s.stockCode === stockCode)) list.push({stockCode,name});
    try { localStorage.setItem(watchKey,JSON.stringify(list)); drawWatch(); }
    catch { toast('이 브라우저의 저장 공간을 확인해 주세요.'); }
  }

  function showSaved(run, scroll) {
    if (!run || abort) return;
    setMode(run.strategy==='rebound' ? 'rebound' : isScan(run) ? 'scan' : run.market === 'crypto' ? 'crypto' : 'company', run.query);
    result = run;
    events = run.events || [];
    renderResult(true);
    renderEvents();
    if (scroll) {
      setDeskTab('research');
      $('#results').focus({preventScroll:true});
      $('#results').scrollIntoView({block:'start'});
    }
  }

  async function restore() {
    if (revision || abort || result) return;
    try {
      const entries = await history();
      const latest = entries.find(isScan) || entries[0];
      if (!latest || revision) return;
      const report = await getReport(latest);
      if (!revision && !abort && !result) showSaved(report, false);
    } catch { if (!revision) toast('지난 기록을 불러오지 못했습니다. 분석 기록에서 다시 시도하세요.'); }
  }

  async function openHistory() {
    if (abort) return toast('진행 중인 분석을 먼저 완료하거나 취소하세요.');
    const token = ++revision;
    try {
      const rows = await history();
      if (token !== revision) return;
      showDialog('분석 기록 · ' + (hosted() ? '이 브라우저' : '이 PC'),rows.map((r,i) =>
        `<button class="history-row" data-index="${i}">${esc(r.strategy==='rebound' ? '한 달 저점' : r.query || '시장 탐색')} · ${r.market === 'stocks'?'국내 주식':'코인'}<small>${esc(stamp(r.createdAt))} · ${r.status === 'degraded'?'일부 자료 누락':'완료'}</small></button>`
      ).join('') || '<p>저장된 분석이 없습니다.</p>');
      for (const button of document.querySelectorAll('.history-row')) button.onclick = async () => {
        const request = ++revision;
        try {
          const run = await getReport(rows[button.dataset.index]);
          if (request !== revision || !$('#infoDialog').open) return;
          $('#infoDialog').close();
          showSaved(run, true);
        } catch { toast('해당 기록을 열지 못했습니다.'); }
      };
    } catch (e) { toast(e.message); }
  }

  function quotes(rows) {
    const clean = Array.isArray(rows) ? rows.filter(r => r && Number.isFinite(r.close) && r.close > 0 && r.date) : [];
    const sorted = [...new Map(clean.map(r => [String(r.date), r])).values()].sort((a,b) => String(a.date).localeCompare(String(b.date)));
    const change = sorted.length > 1 ? (sorted.at(-1).close / sorted[0].close - 1) * 100 : null;
    const prices = sorted.map(r => r.close);
    const lo = Math.min(...prices), hi = Math.max(...prices);
    const points = sorted.map((r,i) => ({
      ...r, x:sorted.length === 1 ? 50 : i * 100 / (sorted.length - 1),
      y:hi === lo ? 50 : 90 - (r.close - lo) * 80 / (hi - lo)
    }));
    return {points, change, hi, lo, path:points.map(p => p.x + ',' + p.y).join(' ')};
  }

  function chart(data) {
    const {points,hi,lo,path} = data;
    if (points.length < 2) return '<p class="no-prices">종가가 2개 이상 있어야 추이를 비교할 수 있습니다.</p>';
    const maximum = Math.max(...points.map(p => p.volume || 0));
    const ticks = (hi === lo ? [hi] : [...new Set([hi,Math.round((hi+lo)/2),lo])]);
    const guides = ticks.map(t => `<div class="price-guide" style="top:${hi === lo ? 50 : 90 - (t-lo)*80/(hi-lo)}%"><span>${fmt(t)}</span></div>`).join('');
    return `<div class="price-graph ${points.length > 8 ? 'dense-graph' : ''}" style="--sample-width:${100/(points.length-1)}%" role="group" aria-label="관측 종가와 거래량. 방향키로 날짜 이동">
      <div class="plot">${guides}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="priceWash" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
          <polygon points="0,100 ${path} 100,100" fill="url(#priceWash)"/>
          <polyline points="${path}" vector-effect="non-scaling-stroke"/>
        </svg>
        ${points.map((p,i) => `<button class="sample ${points.length < 9 || [0,1,2,3,4].some(t=>Math.round(t*(points.length-1)/4)===i) ? 'tick' : ''}" data-point="${i}" style="left:${p.x}%;--y:${p.y}%;--bar:${maximum && Number.isFinite(p.volume) ? 32*p.volume/maximum : 0}px" aria-label="${esc(day(p.date))} 종가 ${fmt(p.close)}원 거래량 ${fmt(p.volume)}주"><i></i><b></b><span>${esc(day(p.date).slice(5))}</span></button>`).join('')}
      </div>
    </div><div class="chart-key"><span>종가</span><span>거래량</span><output id="quoteReadout"></output></div>`;
  }

  function bindChart({points}) {
    const plot = $('#board .plot');
    if (!plot) return;
    const buttons = [...plot.querySelectorAll('button')];
    function select(index) {
      const p = points[index];
      buttons.forEach((b,i) => {
        b.tabIndex = index === i ? 0 : -1;
        b.setAttribute('aria-pressed', index === i);
      });
      $('#quoteReadout').textContent = day(p.date).slice(5) + '  ·  ' + fmt(p.close) + '원  /  ' + (Number.isFinite(p.volume) ? fmt(p.volume) + '주' : '거래량 미확인');
    }
    buttons.forEach((b,i) => {
      b.onfocus = b.onclick = () => select(i);
      b.onkeydown = e => {
        const next = {ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:buttons.length-1}[e.key];
        if (next === undefined) return;
        e.preventDefault();
        buttons[next]?.focus();
      };
    });
    const track = e => {
      const rect = plot.getBoundingClientRect();
      const index = Math.round((e.clientX-rect.left) / rect.width * (points.length - 1));
      if (buttons[index] && buttons[index].tabIndex !== 0) select(index);
    };
    plot.onpointermove = track;
    plot.onpointerdown = track;
    select(points.length-1);
  }
  function relevance(title) {
    if (/실적|매출|영업이익|순이익|수주|공급계약|배당|자사주|유상증자|전환사채|공시|리콜|제재|소송/.test(title)) return 2;
    if (/특가|할인|세일|쿠폰|경품|프로모션/.test(title)) return 0;
    return 1;
  }
  let newsDelay;
  function newsPanel(stock) {
    clearTimeout(newsDelay);
    const box = document.createElement('section');
    box.className = 'company-news';
    box.setAttribute('aria-label', stock.name + ' 관련 뉴스');
    $('#board').append(box);
    const name = esc(stock.name);
    const heading = `<h3>${name} 관련 뉴스</h3>`;
    const input = {name:stock.name, code:String(stock.stockCode), asOf:String(stock.asOf || '').replace(/\D/g,'')};
    if (statusInfo?.execution === 'local' && statusInfo.runtimeVersion === 'research-desk-v4') {
      box.innerHTML = heading + '<p>이 탭은 이전 서버에 연결되어 있습니다. 바탕화면의 VERDANT 바로가기로 새 데스크를 열어 주세요.</p>';
      return;
    }
    const describe = {
      not_connected:'네이버 뉴스 인증 정보가 설정되지 않았습니다.',
      unauthorized:'네이버에서 인증을 거부했습니다. 앱의 뉴스 검색 권한과 인증 정보를 확인하세요.',
      unavailable:'네이버가 응답하지 않았습니다. 잠시 후 다시 시도하세요.'
    };
    async function load() {
      if (!box.isConnected) return;
      box.setAttribute('aria-busy','true');
      box.innerHTML = heading + '<p role="status">네이버 뉴스에서 관련 기사를 확인하고 있습니다.</p>';
      let data;
      try { data = await api('/api/desk/news', input); }
      catch { data = {status:'unavailable'}; }
      if (!box.isConnected) return;
      box.setAttribute('aria-busy','false');
      if (data.status !== 'available') {
        box.innerHTML = heading + '<p role="status">' + (describe[data.status] || describe.unavailable) + '</p><button>다시 조회</button>';
        box.querySelector('button').onclick = load;
        return;
      }
      const titles = {support:'긍정 단서',risk:'위험 단서',watch:'판단 보류'};
      const stories = Object.keys(titles).flatMap(key => data[key].map(item => ({...item,key})))
        .filter(item => safeUrl(item.url))
        .sort((a,b) => relevance(b.title) - relevance(a.title));
      const count = stories.length;
      const article = item => `<article class="news-item">
        <div><strong class="news-${item.key}">${titles[item.key]}</strong>
          <span>${esc(item.sourceHost)} · ${esc(stamp(item.publishedAt))}</span></div>
        <a href="${esc(safeUrl(item.url))}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
        <p>${esc(item.reason)} <span>${esc(item.timing)}</span></p>
        <details><summary>어떤 점을 확인할까요?</summary><p>${esc(item.check)}</p></details>
      </article>`;
      const first = Object.keys(titles).map(key => stories.find(item => item.key === key)).filter(Boolean);
      for (const item of stories) if (first.length < 3 && !first.includes(item)) first.push(item);
      const more = stories.filter(item => !first.includes(item));
      const empty = data.reviewed ? '제목에서 기업명과 관련성을 확인한 기사가 없습니다.' : '최근 30일 검색 결과가 없습니다.';
      box.innerHTML = `<div class="news-title">${heading}<span>네이버 뉴스 · ${esc(stamp(data.checkedAt))} 조회</span></div>
        <p role="status">검색 ${fmt(data.reviewed)}건 · 선별 ${count}건${data.partial ? ' · 일부 검색 실패' : ''} · 제목과 검색 요약 기준</p>
        ${first.map(article).join('') || '<p>'+empty+'</p>'}
        ${more.length ? '<details class="more-news"><summary>기사 '+more.length+'건 더 보기</summary>'+more.map(article).join('')+'</details>' : ''}
        <p>최신 기사는 위 분석과 별도로 조회합니다. 기준일 이후 보도는 당시 가격의 근거로 사용하지 않습니다.</p>`;
    }
    box.innerHTML = heading + '<p>관련 기사 준비 중</p>';
    newsDelay = setTimeout(load,230);
  }

  function detail(stock, data, canDrill) {
    focusedCode = stock.stockCode;
    $('#board .company-news')?.remove();
    if (canDrill && stock.stockCode) newsPanel(stock);
    const point = data.points.at(-1);
    const price = point?.close ?? stock.close;
    const date = day(point?.date || stock.asOf);
    const codes = [stock.market, stock.stockCode].filter(Boolean).join(' · ');
    $('#focusStock').innerHTML = `
      <div class="quote-header">
        <div><div class="company-line"><h3>${esc(stock.name)}</h3>
        ${/^\d{6}$/.test(stock.stockCode) ? `<button type="button" id="starStock" data-code="${esc(stock.stockCode)}" aria-label="${esc(stock.name)} 관심 종목" title="관심 종목 저장 또는 해제"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.7 2.85 6 6.6.95-4.75 4.6 1.12 6.55-5.82-3.1-5.82 3.1 1.12-6.55-4.75-4.6 6.6-.95Z"/></svg></button>` : ''}
        </div><span>${esc(codes)}</span></div>
        <div class="price"><strong>${Number.isFinite(price) ? fmt(price)+'원' : '종가 미확인'}</strong><span>${esc(date)} 종가</span></div>
      </div>
      ${chart(data)}
      ${stock.shortSignal ? `<div class="reason"><strong>반등 확인 전</strong><span>최근 3일 고가까지 ${pct(100*(stock.shortSignal.recovery/price-1))} · 2일 저가까지 ${pct(100*(stock.shortSignal.floor/price-1))}</span></div>` : ''}
      ${stock.reasons?.length && !stock.shortSignal ? `<div class="reason"><strong>선정 이유</strong><span>${stock.reasons.map(esc).join(' · ')}</span></div>` : ''}
      ${canDrill ? '<button id="drill">기업 상세 분석</button>' : ''}
    `;
    bindChart(data);
    drawWatch();
    if ($('#starStock')) $('#starStock').onclick = () => toggleStock(stock.stockCode,stock.name);
    if ($('#drill')) $('#drill').onclick = () => {
      if (abort) return;
      setMode('company',stock.stockCode || stock.name);
      if ($('#modelMode').value !== 'rules') {
        $('#runButton').focus();
        toast('선택한 엔진을 확인하고 기업 분석을 시작하세요.');
      } else {
        $('#runForm').requestSubmit();
        $('#results').scrollIntoView({block:'start'});
      }
    };
  }

  function shortIntro(selection) {
    const s=selection.shortScreen;
    if (!s) return '<div class="monthly-intro">'+esc(selection.message)+'</div>';
    const count=selection.short.length;
    return `<div class="monthly-intro"><span>${esc(day(selection.asOf))} 종가 · ${fmt(selection.universe)}개 중
      ${s.sessions<21 ? '자료 부족으로 단타 보류' :
        '가격 조건 통과 '+s.pricePassed+'개 · 공시 점검 '+s.reviewed+'개 중 위험 '+s.risky+'개'+
        (s.missing?' · 미확인 '+s.missing+'개':'')+' 제외'} · <strong>단타 관찰 ${count}개</strong></span>
      <details><summary>단타 선별 기준</summary>
        <p>당일 −2~0%, 최근 5거래일 −3~+1%, 20거래일 +10% 이하입니다. 최근 5일 중 하루라도 3.5% 넘게 오른 종목은 제외합니다.</p>
        <p>20일 평균선 대비 −2~+3%에서 전일보다 장중 저가가 높고 거래량은 직전 20일 평균보다 적어야 합니다. 시가총액 3천억 원 이상, 거래대금은 당일 10억 원 이상, 20일 평균 20억 원 이상입니다.</p>
        <p>종가 기준 최대 낙폭은 5일 3%, 20일 6% 이내입니다. 20일 중 하락일 10일 이하, 하루 하락폭 4% 이내, 일별 변동성 2% 이내로 제한합니다.</p>
        <p>20일 최대 낙폭, 하루 최대 하락폭, 변동성이 작은 순으로 최대 12곳의 30일 공시 제목을 확인합니다. 거래중단, 유상증자 등 위험 단서가 있거나 확인하지 못한 곳은 제외합니다. 외국인·기관 수급을 확인한 곳이 있으면 5일 누적 순매수가 모두 양수이고 2일 이상 동반 순매수한 곳만 남깁니다.</p>
        <p>비수정 종가 21개로 계산합니다. 뉴스는 선정 후 조회합니다. 이 조건으로 상승 확률이나 손실 한도를 알 수 없습니다.</p>
      </details></div>`;
  }

  function chartPeriods(series,initial,labels) {
    const graph=$('#focusStock .price-graph');
    graph.insertAdjacentHTML('beforebegin',`<div class="periods" role="group" aria-label="차트 기간">
      <button type="button" aria-pressed="true">${labels[0]}</button><button type="button" aria-pressed="false">${labels[1]}</button>
    </div>`);
    const periods=[...document.querySelectorAll('#focusStock .periods button')];
    periods.forEach((b,i)=>b.onclick=()=>{
      const data=quotes(i ? series : series.slice(-initial));
      $('#focusStock .chart-key').remove();
      $('#focusStock .price-graph').outerHTML=chart(data);
      periods.forEach(tab=>tab.setAttribute('aria-pressed',tab===b));
      bindChart(data);
    });
  }

  function watchLevels(stock) {
    chartPeriods(stock.scenario.evidence.rows,6,['5거래일','20거래일']);
    const s=stock.shortSignal;
    const figure=(label,value)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`;
    $('#shortFigures').innerHTML=`<h4>최근 20거래일</h4><dl>
      ${figure('최대 낙폭',pct(s.drawdown))}${figure('하루 최대 하락',pct(s.worst))}
      ${figure('하락 일수',s.downDays+' / 20일')}${figure('일별 변동성',s.deviation.toFixed(2)+'%')}
      ${figure('5일 등락',pct(s.five))}${figure('20일 등락',pct(s.change20))}
      </dl><p>최대 낙폭은 기간 중 고점에서 이후 저점까지 가장 크게 내린 비율입니다. 종가 기준이며 앞으로의 손실은 더 클 수 있습니다.</p>`;
    const flags=stock.cautions||[];
    $('#shortReview').innerHTML=`<div class="month-check short-check">
      <div><h3>다음 1~5거래일에 볼 신호</h3>
      <p>저가가 ${fmt(s.priorLow)}원에서 ${fmt(s.todayLow)}원으로 높아졌습니다. 거래량은 이전 20일 평균의 ${Math.round(s.volumeRatio*100)}%입니다.${s.atLow?' 장중 최저가로 마감해 매수세 회복은 불확실합니다.':''}</p>
      <p>${esc(stock.flowEvidence?.label||'수급 미확인')}${stock.flowEvidence?.checked?'':' · 예비 후보'}</p></div>
      <div><h4>반등 확인선 · 3일 고가</h4><strong>${fmt(s.recovery)}원</strong><p>종가가 이 선을 넘고 거래량도 회복하는지 확인</p></div>
      <div><h4>관찰 중단선 · 2일 저가</h4><strong>${fmt(s.floor)}원</strong><p>이 선을 밑돌면 저점이 높아진다는 가정 철회</p></div>
      ${flags.length?'<div class="filing-flag">주의 공시'+flags.map(f=>`<a href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener noreferrer">${esc(day(f.receiptDate))} · ${esc(f.title.trim())} ↗</a>`).join('')+'</div>':''}
      </div>`;
  }

  function compare(list,selection) {
    const items = list.map(stock => ({stock, data:quotes(stock.scenario?.evidence?.rows)}));
    const quiet = selection?.methodVersion==='pullback-v1';
    const groups = [['short',quiet?'단타 관찰':'단타'],['long','장기']].filter(([key]) => quiet || items.some(i => i.stock.strategy === key));
    if (!groups.length) return;
    $('#board').innerHTML = (quiet ? shortIntro(selection) : '<p class="observation">이전 방식으로 저장된 결과입니다. 시장 탐색을 다시 시작하면 새 단타 기준을 적용합니다.</p>') + `<div class="comparison"><div class="picker">
      <div class="strategies" role="group" aria-label="후보 전략">${groups.map(([key,label]) =>
        `<button data-strategy="${key}">${label} <span>${items.filter(i => i.stock.strategy === key).length}</span></button>`).join('')}</div>
      <div class="pick-labels"><span>종목명</span><span>종가 · 구간 등락</span></div>
      <div id="stockList"></div><div id="shortFigures"></div>
    </div><div id="focusStock"></div></div><div id="shortReview"></div>`;
    const strategies = [...document.querySelectorAll('[data-strategy]')];
    function group(key, selectedCode) {
      strategies.forEach(b => b.setAttribute('aria-pressed',b.dataset.strategy === key));
      const rows = items.filter(i => i.stock.strategy === key);
      const watching = key==='short' && quiet;
      $('.pick-labels span:last-child').textContent = watching ? '종가 · 당일 등락' : '종가 · 구간 등락';
      $('#shortFigures').innerHTML = watching || !rows.length ? '' : '<p class="observation">등락률은 관측 기간의 첫 종가와 마지막 종가를 비교한 값입니다.</p>';
      $('#shortReview').replaceChildren();
      if (!rows.length) {
        $('#stockList').replaceChildren();
        $('#board .company-news')?.remove();
        $('#focusStock').textContent = selection.status==='unavailable'?selection.message:
          watching?(selection.shortScreen.sessions<21?'두 시장의 21거래일 자료가 부족합니다. 단타 선별을 보류합니다.':
            '조건을 모두 확인한 단타 후보가 없습니다. 기준을 완화해 빈자리를 채우지 않습니다.'):'실적 조건을 통과한 장기 후보가 없습니다.';
        return;
      }
      $('#stockList').innerHTML = rows.map(({stock:s,data:d}) =>
        `<button class="pick" type="button">
          <span class="ticker"><strong>${esc(s.name)}</strong><small>${esc(s.market)} · ${esc(s.stockCode)}</small></span>
          <svg class="spark ${tone(s.shortSignal?.day ?? d.change)}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline vector-effect="non-scaling-stroke" points="${watching?quotes(s.scenario.evidence.rows.slice(-6)).path:d.path}"/></svg>
          <span class="pick-price">${fmt(d.points.at(-1)?.close ?? s.close)}<small class="${tone(s.shortSignal?.day ?? d.change)}">${pct(s.shortSignal?.day ?? d.change)}</small></span>
        </button>`
      ).join('');
      const buttons = [...document.querySelectorAll('#stockList .pick')];
      function pick(i) {
        buttons.forEach((b,j) => b.setAttribute('aria-pressed',i===j));
        detail(rows[i].stock,watching?quotes(rows[i].stock.scenario.evidence.rows.slice(-6)):rows[i].data,true);
        if (watching) watchLevels(rows[i].stock);
      }
      buttons.forEach((b,i) => b.onclick = () => {
        pick(i);
        if (matchMedia('(max-width: 760px)').matches) $('#focusStock').scrollIntoView({block:'nearest'});
      });
      pick(Math.max(0,rows.findIndex(i => i.stock.stockCode === selectedCode)));
    }
    strategies.forEach(b => b.onclick = () => group(b.dataset.strategy));
    group(quiet?'short':items.find(i => i.stock.stockCode === focusedCode)?.stock.strategy || groups[0][0],focusedCode);
  }

  function reboundList(r) {
    const s = r.screen;
    const intro = `<div class="monthly-intro">
      <span><strong>${fmt(s.universe)}개</strong> 종목 중 가격 조건 ${s.passed}개 통과 · 공시 확인 후 ${r.candidates.length}개 표시</span>
      <details><summary>선별 기준 보기</summary><p>코스피와 코스닥의 60거래일 연속 자료를 사용합니다. 최근 15거래일 이내에 최저 종가를 찍고, 현재 종가가 그보다 0~5% 높으며 5일선 이상이고 3거래일 수익률이 양수인 종목을 찾습니다.</p>
        <p>20거래일 수익률의 일별 표준편차 1.6% 이하, 하루 최대 등락폭 4% 이하, 최대 낙폭 8% 이하, 평균 장중 고저 차이 2.8% 이하를 적용합니다. 60일 최고 종가에서 20% 이상 하락한 종목은 제외합니다.</p>
        <p>시가총액 3천억 원 이상, 20일 평균 거래대금 30억 원 이상을 대상으로 합니다. 변동성이 낮은 순으로 최대 12개 기업의 최근 30일 공시 제목을 확인하고, 자금조달·소송 등 위험 단서가 있거나 확인에 실패한 기업은 제외합니다. 최대 4개까지 표시합니다.</p>
        <p>주식 분할 등으로 등락률에 큰 차이가 나는 자료는 제외합니다. 비수정 종가 기준이며 배당, 수급과 뉴스는 순위에 반영하지 않습니다. 상승 확률이나 기대수익률은 산출하지 않습니다.</p>
      </details></div>`;
    $('#board').innerHTML = intro;
    if (!r.candidates.length) return;
    const rows = r.candidates;
    $('#board').insertAdjacentHTML('beforeend',`<div class="comparison monthly-board"><div class="picker">
      <div class="pick-labels"><span>관찰 종목</span><span>종가 · 60일 저점 대비</span></div>
      <div id="stockList">${rows.map(s=>`<button class="pick" type="button">
        <span class="ticker"><strong>${esc(s.name)}</strong><small>${esc(s.market)} · ${esc(s.stockCode)}</small></span>
        <svg class="spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline vector-effect="non-scaling-stroke" points="${quotes(s.scenario.evidence.rows.slice(-21)).path}"/></svg>
        <span class="pick-price">${fmt(s.close)}<small>${pct(s.metrics.dist)}</small></span></button>`).join('')}
      </div>
      <div id="monthFigures"></div>
    </div><div id="focusStock"></div></div><div id="monthReview"></div>`);
    const buttons=[...document.querySelectorAll('#stockList .pick')];
    function choose(index) {
      const stock=rows[index], m=stock.metrics, series=stock.scenario.evidence.rows;
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',i===index));
      const figure=(label,value)=>`<div><dt>${label}</dt><dd>${value}</dd></div>`;
      $('#monthFigures').innerHTML = `<h4>최근 20거래일</h4><dl>
        ${figure('구간 등락률',pct(m.change20))}
        ${figure('일별 변동성',m.deviation.toFixed(2)+'%')}
        ${figure('하루 최대 등락폭',m.maxMove.toFixed(2)+'%')}
        ${figure('최대 낙폭',pct(m.drawdown))}
        ${figure('하루 평균 거래대금',fmt(Math.round(m.avgValue/1e8))+'억 원')}
      </dl><p class="observation">일별 변동성이 낮아도 하락이 누적되면 손실이 커질 수 있습니다.</p>`;
      detail(stock,quotes(series.slice(-21)),true);
      chartPeriods(series,21,['20거래일','60개 종가']);
      const above = stock.close >= m.ma20;
      const sentence = m.streak >= 2 ? m.streak+'거래일 연속 상승했습니다.' : '3거래일 전보다 '+m.change3.toFixed(2)+'% 올랐습니다.';
      $('#monthReview').innerHTML = `<div class="month-check">
        <div><h3>한 달 동안 확인할 신호</h3><p>${sentence} 현재 5일 평균은 <strong>${fmt(Math.round(m.ma5))}원</strong>입니다.
          ${above ? '20일 평균 위에서 유지되는지 확인하세요.' : '아직 20일 평균 아래에 있어 반등이 이어질지는 불확실합니다.'}</p></div>
        <div><h4>20일 평균선</h4><strong>${fmt(Math.round(m.ma20))}원</strong><p>종가와의 차이 ${pct(m.gap)} · 목표가 아님</p></div>
        <div><h4>60일 최저 종가 · ${esc(day(m.lowDate).slice(5))}</h4><strong>${fmt(m.low)}원</strong><p>종가가 이보다 낮아지면 저점 재확인</p></div>
      </div>
      <details class="month-filings"><summary>${esc(stock.name)} · 30일 공시 ${stock.filings.length}건</summary>
        ${stock.filings.map(f=>`<p>${esc(day(f.receiptDate))} · <a rel="noopener noreferrer" target="_blank" href="${esc(safeUrl(f.url))}">${esc(f.title)}</a></p>`).join('') || '<p>조회 기간에 공시가 없습니다.</p>'}
      </details>`;
    }
    buttons.forEach((b,i)=>b.onclick=()=>{choose(i);if(matchMedia('(max-width:760px)').matches)$('#focusStock').scrollIntoView({block:'nearest'});});
    choose(Math.max(0,rows.findIndex(s=>s.stockCode===focusedCode)));
  }

  function render(saved) {
    const r = result, scan = isScan(r), company = r.stock?.company;
    if (scan && r.candidates?.length) previousScan = r;
    $('#board').replaceChildren();
    $('#reportTitle').textContent = r.strategy==='rebound' ? '한 달 저점 후보' : scan ? '시장 후보' : company?.name || r.query || '분석 결과';
    $('#runState').textContent = [saved ? '저장된 분석' : '분석 완료',stamp(r.createdAt),r.status === 'degraded' ? '일부 자료 누락' : ''].filter(Boolean).join('  ·  ');
    $('#backToScan').hidden = !previousScan || previousScan.id === r.id;
    $('#rawEvidence').hidden = !r.evidence?.length;
    $('#rawEvidence').open = false;
    if (r.strategy==='rebound') reboundList(r);
    else if (scan && (r.candidates.length || r.stock?.selection)) compare(r.candidates,r.stock?.selection);
    if (company && r.stockDigest?.observed?.rows?.length) {
      $('#board').innerHTML = '<div id="focusStock" class="standalone"></div>';
      detail(company, quotes(r.stockDigest.observed.rows), false);
    }
    if (company?.stockCode) newsPanel({...company,asOf:r.stock.priceContext?.latest?.date});
    const warnings = new Set((r.warnings || []).map(w => {
      if (/^(prices|news|financials): company_required$/.test(w)) return '기업별 재무와 상세 가격은 기업 분석에서 확인하세요. 관련 뉴스는 선택한 종목에 맞춰 따로 조회합니다.';
      if (w === 'intraday: not_connected') return '장중 실시간 시세는 연결되지 않았습니다.';
      return w;
    }));
    $('#conclusion').textContent = r.conclusion;
    $('#conclusion').classList.toggle('has-chart',!!$('#focusStock'));
    $('#warnings').innerHTML = warnings.size ? `<details><summary>자료 범위와 유의사항 · ${warnings.size}건</summary>${[...warnings].map(w=>'<p>'+esc(w)+'</p>').join('')}</details>` : '';
    if (r.market === 'stocks' && r.strategy!=='rebound') {
      const coverage = r.stock?.coverage || {};
      const verified = [
        'DART ' + (coverage.dart === 'available' ? '공시 ' + fmt(r.stock.count) + '건' : '미확인'),
        'KRX ' + (r.candidates.some(c => c.scenario?.evidence?.rows?.length) || coverage.prices === 'available' ? '일별 시세 확인' : '시세 미확인'),
        '외국인·기관 수급 ' + (statusInfo?.sources?.flow ? '설정됨' : '미연결'),
        '장중 시세 ' + (coverage.intraday === 'available' ? '확인' : '미연결')
      ];
      $('#warnings').insertAdjacentHTML('afterbegin','<div class="source-summary">'+verified.map(v=>'<span>'+esc(v)+'</span>').join('')+'</div>');
    }
  }

  function begin() {
    if (statusInfo?.execution==='local' && ((mode==='rebound' && /^research-desk-/.test(statusInfo.runtimeVersion)) ||
        (mode==='scan' && /^(research-desk-|rebound-v6|quiet-v7)/.test(statusInfo.runtimeVersion)))) {
      toast('이전 서버입니다. 바탕화면의 VERDANT 바로가기로 새 버전을 열어 주세요.');
      return false;
    }
    const f = $('#query');
    if (f.required && !f.value.trim()) {
      f.setCustomValidity('분석할 대상을 입력하세요.');
      f.reportValidity();
      return false;
    }
    revision++;
    $('#board').replaceChildren();
    $('#conclusion').classList.remove('has-chart');
    $('#reportTitle').textContent = {scan:'시장 탐색',rebound:'한 달 저점 탐색',company:'기업 분석',crypto:'코인 시세'}[mode];
    $('#rawEvidence').hidden = $('#backToScan').hidden = true;
    busy(true);
    return true;
  }

  function busy(flag) {
    for (const el of document.querySelectorAll('[data-mode],#modelMode,#watchlist button')) el.disabled = flag;
    $('#query').readOnly = flag;
    $('#runForm').setAttribute('aria-busy',flag);
    if (!flag && !result) $('#backToScan').hidden = !previousScan;
  }

  function init() {
    const menu = $('#menuToggle');
    const toggle = on => menu.setAttribute('aria-expanded',on);
    menu.onclick = () => toggle(menu.getAttribute('aria-expanded') !== 'true');
    document.addEventListener('click',e => { if (!menu.contains(e.target)) toggle(false); });
    document.addEventListener('keydown',e => {
      if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') { toggle(false); menu.focus(); }
    });
    for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => setMode(b.dataset.mode,undefined,true);
    $('#query').addEventListener('input',() => $('#query').setCustomValidity(''));
    $('#watchlist').onclick = e => {
      if (e.target.dataset.pick) setMode('company',e.target.dataset.pick,true);
      if (e.target.dataset.remove) toggleStock(e.target.dataset.remove);
    };
    $('#backToScan').onclick = () => { if (previousScan) showSaved(previousScan,true); };
    $('#historyButton').onclick = openHistory;
    $('#firstSetup').onclick = () => $('#settingsButton').click();
    drawWatch();
  }
  return {init, restore, render, begin, busy, quotes, strategy:()=>mode==='rebound'?'rebound':undefined};
})();
