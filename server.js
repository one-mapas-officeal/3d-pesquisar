// Servidor sem dependências: serve index.html e junta resultados de Sketchfab + Printables.
// Não grava nada: sem banco, sem logs de busca.
const http = require('http'), fs = require('fs');
const J = (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(12000) }).then(r => r.ok ? r.json() : Promise.reject(r.status));

async function sketchfab(q, v) {
  const p = new URLSearchParams({ type: 'models', q, count: 24 });
  if (v.ord) p.set('sort_by', v.ord);
  if (v.anim) p.set('animated', 'true');
  const list = (await J('https://api.sketchfab.com/v3/search?' + p)).results || [];
  // A busca não traz preço; o detalhe do modelo traz (price preenchido = precisa pagar).
  return Promise.all(list.map(async m => {
    let paid = false;
    try { paid = !!(await J('https://api.sketchfab.com/v3/models/' + m.uid)).price; } catch {}
    const img = (m.thumbnails?.images || []).sort((a, b) => a.width - b.width).find(i => i.width >= 200)?.url || '';
    return { site: 'Sketchfab', name: m.name, url: m.viewerUrl, img, author: m.user?.displayName || '', paid };
  }));
}

async function printables(q) {
  const query = 'query($q:String!){searchPrints2(query:$q,printType:print,limit:24){items{id name slug price image{filePath} user{publicUsername}}}}';
  const r = await J('https://api.printables.com/graphql/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: { q } }) });
  return r.data.searchPrints2.items.map(i => ({
    site: 'Printables', name: i.name, url: `https://www.printables.com/model/${i.id}-${i.slug}`,
    img: i.image ? 'https://media.printables.com/' + i.image.filePath : '', author: i.user?.publicUsername || '', paid: !!i.price }));
}

async function search(v) {
  const q = [v.q, v.fmt].filter(Boolean).join(' ').slice(0, 100);
  const jobs = [sketchfab(q, v)];
  if (v.uso !== 'digital') jobs.push(printables(q));
  const res = await Promise.allSettled(jobs);
  let items = res.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  if (v.preco === 'free') items = items.filter(i => !i.paid);
  if (v.preco === 'paid') items = items.filter(i => i.paid);
  return { items, failed: res.filter(r => r.status === 'rejected').length };
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/search') {
    const v = Object.fromEntries(u.searchParams);
    if (!v.q || !v.q.trim()) { res.writeHead(400); return res.end('{}'); }
    try { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(await search(v))); }
    catch { res.end('{"items":[],"failed":2}'); }
  } else {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(__dirname + '/index.html'));
  }
}).listen(process.env.PORT || 3000);
