import {loadCompanyNews} from './news-search.mjs';
import {selectNewsEvidence} from './news-evidence.mjs';

// Live headlines intentionally stay separate from the immutable report and its price date.
export function createDeskNews({load = loadCompanyNews, clock = Date.now} = {}) {
  const cache = new Map();
  return async function deskNews(input, config) {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    const asOf = String(input?.asOf || '');
    if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name) ||
        !/^\d{6}$/.test(input?.code) || (asOf && !/^\d{8}$/.test(asOf))) {
      return {status:400, data:{error:'종목명과 종목코드, 기준일을 확인하세요.'}};
    }
    const {newsClientId:clientId, newsClientSecret:clientSecret} = config;
    if (!clientId || !clientSecret) return {status:200,data:{status:'not_connected'}};
    const key = JSON.stringify([input.code,name,asOf]);
    const previous = cache.get(key);
    if (previous && previous.clientId === clientId && previous.secret === clientSecret && previous.until > clock()) {
      return previous.promise;
    }
    const entry = {clientId,secret:clientSecret,until:clock()+600000};
    entry.promise = (async () => {
      const now = new Date(clock());
      const news = await load({query:name,clientId,clientSecret,now,signal:AbortSignal.timeout(12000)});
      if (news.status !== 'available' && cache.get(key) === entry) cache.delete(key);
      if (news.partial) entry.until = clock() + 60000;
      const evidence = selectNewsEvidence({company:{name},news,asOf,now});
      return {status:200, data:{...evidence,checkedAt:now.toISOString(),code:input.code}};
    })().catch(() => {
      if (cache.get(key) === entry) cache.delete(key);
      return {status:200,data:{status:'unavailable'}};
    });
    if (cache.size >= 96) cache.delete(cache.keys().next().value);
    cache.set(key,entry);
    return entry.promise;
  };
}
export const deskNews = createDeskNews();
