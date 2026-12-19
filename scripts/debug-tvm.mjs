const res = await fetch('https://www.tvmatchen.nu/fotboll/premier-league/', { headers: { 'User-Agent': 'Mozilla/5.0 (Tablakoll)' } });
const html = await res.text();
console.log('STATUS', res.status, html.length);
const i = html.indexOf('Brentford') > 0 ? html.indexOf('Brentford') : html.indexOf('/match/');
const chunk = html.slice(Math.max(0, i - 3000), i + 5000).replace(/\s+/g, ' ');
for (let k = 0; k < chunk.length; k += 900) console.log('HTML ' + chunk.slice(k, k + 900));
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1].slice(0, 300).replace(/\s+/g, ' ')).filter(Boolean);
for (const s of scripts.slice(0, 15)) console.log('SCRIPT ' + s);
