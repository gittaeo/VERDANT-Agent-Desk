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
    if (mode !== 'scan') drafts[mode] = field.value;
    mode = next;
    $('#market').value = mode === 'crypto' ? 'crypto' : 'stocks';
    $('#scope').hidden = mode !== 'scan';
    $('.runbar .query').hidden = field.disabled = mode === 'scan';
    field.required = !field.disabled;
    field.value = mode === 'scan' ? '' : query ?? drafts[mode];
    field.placeholder = mode === 'crypto' ? '코인 이름 또는 계약 주소' : '기업명 또는 종목코드';
    field.setCustomValidity('');
    $('#runButton span').textContent = {scan:'시장 탐색 시작', company:'기업 분석 시작', crypto:'시세 조회'}[mode];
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
    setMode(isScan(run) ? 'scan' : run.market === 'crypto' ? 'crypto' : 'company', run.query);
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
        `<button class="history-row" data-index="${i}">${esc(r.query || '시장 탐색')} · ${r.market === 'stocks'?'국내 주식':'코인'}<small>${esc(stamp(r.createdAt))} · ${r.status === 'degraded'?'일부 자료 누락':'완료'}</small></button>`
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
    return `<div class="price-graph" role="group" aria-label="관측 종가와 거래량. 방향키로 날짜 이동">
      <div class="plot">${guides}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="priceWash" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity=".01"/></linearGradient></defs>
          <polygon points="0,100 ${path} 100,100" fill="url(#priceWash)"/>
          <polyline points="${path}" vector-effect="non-scaling-stroke"/>
        </svg>
        ${points.map((p,i) => `<button class="sample" data-point="${i}" style="left:${p.x}%;--y:${p.y}%;--bar:${maximum && Number.isFinite(p.volume) ? 32*p.volume/maximum : 0}px" aria-label="${esc(day(p.date))} 종가 ${fmt(p.close)}원 거래량 ${fmt(p.volume)}주"><i></i><b></b><span>${esc(day(p.date).slice(5))}</span></button>`).join('')}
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
  function detail(stock, data, canDrill) {
    focusedCode = stock.stockCode;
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
      ${stock.reasons?.length ? `<div class="reason"><strong>선정 이유</strong><span>${stock.reasons.map(esc).join(' · ')}</span></div>` : ''}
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

  function compare(list) {
    const items = list.map(stock => ({stock, data:quotes(stock.scenario?.evidence?.rows)}));
    const groups = [['short','단타'],['long','장기']].filter(([key]) => items.some(i => i.stock.strategy === key));
    if (!groups.length) return;
    $('#board').innerHTML = `<div class="comparison"><div class="picker">
      <div class="strategies" role="group" aria-label="후보 전략">${groups.map(([key,label]) =>
        `<button data-strategy="${key}">${label} <span>${items.filter(i => i.stock.strategy === key).length}</span></button>`).join('')}</div>
      <div class="pick-labels"><span>종목명</span><span>종가 · 구간 등락</span></div>
      <div id="stockList"></div><p class="observation">등락률은 관측 기간의 첫 종가와 마지막 종가를 비교한 값입니다.</p>
    </div><div id="focusStock"></div></div>`;
    const strategies = [...document.querySelectorAll('[data-strategy]')];
    function group(key, selectedCode) {
      strategies.forEach(b => b.setAttribute('aria-pressed',b.dataset.strategy === key));
      const rows = items.filter(i => i.stock.strategy === key);
      $('#stockList').innerHTML = rows.map(({stock:s,data:d}) =>
        `<button class="pick" type="button">
          <span class="ticker"><strong>${esc(s.name)}</strong><small>${esc(s.market)} · ${esc(s.stockCode)}</small></span>
          <svg class="spark ${tone(d.change)}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline vector-effect="non-scaling-stroke" points="${d.path}"/></svg>
          <span class="pick-price">${fmt(d.points.at(-1)?.close ?? s.close)}<small class="${tone(d.change)}">${pct(d.change)}</small></span>
        </button>`
      ).join('');
      const buttons = [...document.querySelectorAll('#stockList .pick')];
      function pick(i) {
        buttons.forEach((b,j) => b.setAttribute('aria-pressed',i===j));
        detail(rows[i].stock,rows[i].data,true);
      }
      buttons.forEach((b,i) => b.onclick = () => {
        pick(i);
        if (matchMedia('(max-width: 760px)').matches) $('#focusStock').scrollIntoView({block:'nearest'});
      });
      pick(Math.max(0,rows.findIndex(i => i.stock.stockCode === selectedCode)));
    }
    strategies.forEach(b => b.onclick = () => group(b.dataset.strategy));
    group(items.find(i => i.stock.stockCode === focusedCode)?.stock.strategy || groups[0][0],focusedCode);
  }

  function render(saved) {
    const r = result, scan = isScan(r), company = r.stock?.company;
    if (scan && r.candidates?.length) previousScan = r;
    $('#board').replaceChildren();
    $('#reportTitle').textContent = scan ? '시장 후보' : company?.name || r.query || '분석 결과';
    $('#runState').textContent = [saved ? '저장된 분석' : '분석 완료',stamp(r.createdAt),r.status === 'degraded' ? '일부 자료 누락' : ''].filter(Boolean).join('  ·  ');
    $('#backToScan').hidden = !previousScan || previousScan.id === r.id;
    $('#rawEvidence').hidden = !r.evidence?.length;
    $('#rawEvidence').open = false;
    if (scan && r.candidates.length) compare(r.candidates);
    if (company && r.stockDigest?.observed?.rows?.length) {
      $('#board').innerHTML = '<div id="focusStock" class="standalone"></div>';
      detail(company, quotes(r.stockDigest.observed.rows), false);
    }
    const warnings = new Set((r.warnings || []).map(w => {
      if (/^(prices|news|financials): company_required$/.test(w)) return '기업별 가격·재무·뉴스는 기업 상세 분석에서 확인할 수 있습니다.';
      if (w === 'intraday: not_connected') return '장중 실시간 시세는 연결되지 않았습니다.';
      return w;
    }));
    $('#conclusion').textContent = r.conclusion;
    $('#conclusion').classList.toggle('has-chart',!!$('#focusStock'));
    $('#warnings').innerHTML = warnings.size ? `<details><summary>자료 범위와 유의사항 · ${warnings.size}건</summary>${[...warnings].map(w=>'<p>'+esc(w)+'</p>').join('')}</details>` : '';
  }

  function begin() {
    const f = $('#query');
    if (f.required && !f.value.trim()) {
      f.setCustomValidity('분석할 대상을 입력하세요.');
      f.reportValidity();
      return false;
    }
    revision++;
    $('#board').replaceChildren();
    $('#conclusion').classList.remove('has-chart');
    $('#reportTitle').textContent = {scan:'시장 탐색',company:'기업 분석',crypto:'코인 시세'}[mode];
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
  return {init, restore, render, begin, busy, quotes};
})();
