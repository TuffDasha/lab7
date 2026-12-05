// benchmark.js: порівняння швидкості відповідей API без кешу та з кешем
const BASE = process.env.BASE || 'http://localhost:3000';
const N = parseInt(process.argv[2]) || 100;

async function timeOnce(path) {
  const t = process.hrtime.bigint();
  const res = await fetch(BASE + path);
  await res.arrayBuffer();
  return Number(process.hrtime.bigint() - t) / 1e6;
}
async function runN(path) { const a = []; for (let i = 0; i < N; i++) a.push(await timeOnce(path)); return a; }
const stat = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return { avg: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2),
           median: +s[Math.floor(s.length / 2)].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2) };
};

(async () => {
  const cases = [
    ['Дашборд статистики', '/api/stats/dashboard'],
    ['Список постів (сторінка 1)', '/api/posts?page=1&perPage=9'],
    ['Пошук «MongoDB»', '/api/posts?q=MongoDB'],
    ['Популярні теги', '/api/tags']
  ];
  const out = [];
  for (const [name, path] of cases) {
    await timeOnce(path);                                              // прогрів: кеш заповнено
    const sep = path.includes('?') ? '&' : '?';
    const cold = stat(await runN(path + sep + 'nocache=1'));          // кеш обходиться
    const warm = stat(await runN(path));                              // відповіді з кешу
    out.push({ запит: name, 'без кешу, сер. мс': cold.avg, 'з кешем, сер. мс': warm.avg,
               'без кешу, p95': cold.p95, 'з кешем, p95': warm.p95, прискорення: '×' + (cold.avg / warm.avg).toFixed(1) });
  }
  console.log('\n=== Кешування: ' + N + ' послідовних запитів на кожен режим ===');
  console.table(out);
  const stats = await (await fetch(BASE + '/api/cache/stats')).json();
  console.log('\nСтатистика кешу: записів ' + stats.entries + ', влучань ' + stats.hits + ', промахів ' + stats.misses +
              ', частка влучань ' + stats.hit_rate_percent + '%');
})();