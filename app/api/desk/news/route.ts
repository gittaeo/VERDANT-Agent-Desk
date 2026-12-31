import {env} from 'cloudflare:workers';
import {deskNews} from '../../../../lib/desk-news.mjs';

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return Response.json({error:'허용되지 않은 요청'}, {status:403});
  if (!request.headers.get('content-type')?.startsWith('application/json')) return Response.json({error:'JSON 입력 필요'}, {status:400});
  if (Number(request.headers.get('content-length')) > 2048) return Response.json({error:'요청 크기 초과'}, {status:413});
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2048) return Response.json({error:'요청 크기 초과'}, {status:413});
    body = JSON.parse(raw);
  } catch { return Response.json({error:'JSON 입력 오류'}, {status:400}); }
  const e = env as any;
  const {data,status} = await deskNews(body,{
    newsClientId:e.NAVER_NEWS_CLIENT_ID || process.env.NAVER_NEWS_CLIENT_ID,
    newsClientSecret:e.NAVER_NEWS_CLIENT_SECRET || process.env.NAVER_NEWS_CLIENT_SECRET
  });
  return Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
}
