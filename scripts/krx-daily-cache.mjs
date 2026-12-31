import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {fetchKrxDay} from '../lib/krx-market.mjs';

// Persist only the trading data. An empty response on a holiday or a late close is never cached.
export function localMarketDays(root) {
  const directory = join(root,'data','krx-daily');
  return async function loadDay(args) {
    const {date,market,key} = args;
    if (!key || !/^\d{8}$/.test(date) || !['KOSPI','KOSDAQ'].includes(market)) throw Error('KRX 설정을 확인하세요.');
    const file = join(directory, market + '-' + date + '.json.gz');
    try {
      const saved = JSON.parse(gunzipSync(await readFile(file)).toString());
      if (Array.isArray(saved) && saved.length && saved.every(row=>row.date===date)) return saved;
    } catch { /* Re-fetch if absent or corrupt. */ }
    const rows = await fetchKrxDay(args);
    if (rows.length && rows.every(row=>row.date===date)) {
      try {
        await mkdir(directory,{recursive:true});
        await writeFile(file,gzipSync(JSON.stringify(rows),{level:2}));
      } catch { /* Quotes remain usable when local caching is unavailable. */ }
    }
    return rows;
  };
}
