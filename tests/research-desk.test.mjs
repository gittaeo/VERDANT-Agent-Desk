import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = readFileSync(new URL('../public/research.js', import.meta.url), 'utf8');
const { quotes } = runInNewContext(src + '\nresearch');

test('Observed prices are sorted and a corrected close replaces the same trading day', () => {
  const raw = [
    { date:'20260105', close:90 },
    { date:'20260102', close:80 },
    { date:'20260105', close:100, volume:0 }
  ];
  const { points, change } = quotes(raw);
  assert.equal(points.length, 2);
  assert.equal(points[0].x, 0);
  assert.equal(points.at(-1).x, 100);
  assert.equal(points.at(-1).volume, 0);
  assert.equal(change, 25);
  assert.equal(raw[0].close, 90);
});

test('Missing, nonpositive, and malformed values do not produce a fake return', () => {
  for (const data of [undefined, [], [null, {close:900}, {date:'20260101', close:0},
    {date:'20260102',close:-1}, {date:'20260103',close:NaN}, {date:'20260104',close:100}]]) {
    const result = quotes(data);
    assert.equal(result.change, null);
    assert.ok(result.points.length <= 1);
    assert.doesNotMatch(result.path, /Infinity|NaN/);
  }
});

test('Flat prices stay flat and declines retain their sign', () => {
  const raw = [100,100,100].map((close,i) => ({date:'2026010'+(i+1),close}));
  assert.equal(quotes(raw).change, 0);
  assert.ok(quotes(raw).points.every(p => p.y === 50));
  raw.at(-1).close = 95;
  assert.equal(quotes(raw).change.toFixed(2), '-5.00');
  assert.equal(quotes(raw).points.at(-1).y, 90);
});

test('Restoring the last scan never submits a new analysis or changes the selected engine', async () => {
  const requests = [], fields = new Map();
  const el = key => {
    if (!fields.has(key)) fields.set(key, {value:'',classList:{toggle(){}},setCustomValidity(){}});
    return fields.get(key);
  };
  el('#modelMode').value = 'rules';
  const report = {market:'stocks',query:'',id:'scan',events:[],modelMode:'codex'};
  const calls = {
    statusInfo:{execution:'local'},result:null,abort:null,$:el,
    document:{querySelectorAll:()=>[]},window:{dispatchEvent(){}},Event,
    api:async path => {
      requests.push(path);
      return path.endsWith('/history') ? [{id:'coin',market:'crypto',query:'BONK'},report] : report;
    },renderResult(saved){assert.equal(saved,true);},renderEvents(){},toast(x){assert.fail(x);}
  };
  const desk = runInNewContext(src + '\nresearch',calls);
  await desk.restore();
  assert.equal(calls.result,report);
  assert.equal(el('#modelMode').value,'rules');
  assert.equal(el('#query').value,'');
  assert.deepEqual(requests,['/api/desk/history','/api/desk/history/scan']);
});

test('Starting an analysis wins over a late history response', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const calls = {statusInfo:{execution:'local'},result:null,abort:null,api:()=>pending,
    $:()=>({replaceChildren(){},classList:{remove(){}},setAttribute(){}}),document:{querySelectorAll:()=>[]}};
  const desk = runInNewContext(src + '\nresearch',calls);
  const restored = desk.restore();
  assert.equal(desk.begin(),true);
  resolve([{market:'stocks',id:'old',query:''}]);
  await restored;
  assert.equal(calls.result,null);
});
