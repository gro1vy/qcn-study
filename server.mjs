import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { initializeDatabase, demoStudyImage, demoStudyResults, handleStudyRequest, publicStudyResults } from './study.mjs';

const port = Number(process.env.PORT ?? 3088);
const origin = new URL(process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`).origin;
const demoEnabled = process.env.ENABLE_STUDY_DEMO === '1';
const allowedOrigins = new Set([origin]);
if (process.env.LOCAL_ORIGIN) allowedOrigins.add(new URL(process.env.LOCAL_ORIGIN).origin);
const publicFiles = new Map([
  ['/study/', ['study.html', 'text/html']],
  ['/study/results/', ['study.html', 'text/html']],
  ['/study/app.js', ['study.js', 'text/javascript']],
  ['/study/quality.js', ['quality.js', 'text/javascript']],
  ['/study/statistics.js', ['statistics.js', 'text/javascript']],
  ['/study/style.css', ['study.css', 'text/css']],
  ['/study/base.css', ['base.css', 'text/css']],
]);
const assets = new Map(await Promise.all([...publicFiles].map(async ([route, [file, type]]) =>
  [route, [await readFile(new URL('./public/' + file, import.meta.url)), type + '; charset=utf-8']]
)));
const actions = new Set(['/study/start', '/study/submit', '/study/reflection', '/study/results']);

function send(res, status, value, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
}

await initializeDatabase();
createServer(async (req, res) => {
  const fail = (status, error) => send(res, status, {error});
  const [route, query] = req.url.split('?', 2);
  if (req.method === 'GET') {
    if (route === '/' || route === '/study') {
      res.writeHead(308, {Location: '/study/'});
      return res.end();
    }
    if (!demoEnabled && route === '/study/results/' && new URLSearchParams(query).get('demo') === '1') {
      res.writeHead(302, {Location: '/study/results/', 'Cache-Control': 'no-store'});
      return res.end();
    }
    if (assets.has(route)) {
      const [body, type] = assets.get(route);
      return send(res, 200, body, type);
    }
    if (demoEnabled && route === '/study/demo-results') {
      try {
        return await demoStudyResults(res, send);
      } catch {
        return fail(500, 'Демонстрационные результаты недоступны.');
      }
    }
    const demoImage = demoEnabled && /^\/study\/demo-images\/([^/]+)\.png$/.exec(route);
    if (demoImage) {
      try {
        const image = await demoStudyImage(demoImage[1]);
        return image ? send(res, 200, image, 'image/png') : fail(404, 'Картинка не найдена.');
      } catch {
        return fail(500, 'Картинка временно недоступна.');
      }
    }
    if (route === '/study/results') {
      try {
        return await publicStudyResults(res, send);
      } catch {
        return fail(500, 'Общие итоги временно недоступны. Попробуй обновить страницу.');
      }
    }
    if (route === '/health') return send(res, 200, {ready: true});
  }
  if (req.method !== 'POST' || !actions.has(route)) return fail(404, 'Страница не найдена.');
  if (!allowedOrigins.has(req.headers.origin) || req.headers['content-type'] !== 'application/json') {
    return fail(403, 'Открой тест по адресу ' + origin);
  }
  let input;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > (route === '/study/reflection' ? 60000 : 4096)) return fail(413, 'Превышен размер запроса.');
      chunks.push(chunk);
    }
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return fail(400, 'Некорректный JSON.');
  }
  return handleStudyRequest(route, input, res, send);
}).listen(port, '0.0.0.0', () => console.log('Тест доступен по адресу ' + origin + '/study/'));
