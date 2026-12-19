for (const url of ['https://www.tvmatchen.nu/fotboll/premier-league/', 'https://www.tvmatchen.nu/ishockey/shl/']) {
  const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Tablakoll)' } })).text();
  let flight = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) flight += JSON.parse(m[1]);
  const keys = new Set();
  for (const m of flight.matchAll(/"([a-zA-Z_]{3,40})":/g)) if (/stand|table|rank|position|point|played|tabell|group/i.test(m[1])) keys.add(m[1]);
  console.log('KEYS ' + url + ' ' + [...keys].join(','));
  for (const k of ['"standings"', '"table"', '"position"', '"points"']) {
    const i = flight.indexOf(k);
    if (i > 0) { console.log('AT ' + k + ' ' + flight.slice(i - 300, i + 1200).replace(/\s+/g, ' ')); break; }
  }
}
