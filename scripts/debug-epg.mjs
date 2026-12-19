import { gunzipSync } from 'node:zlib';
for (const f of ['SE1', 'SE2']) {
  const url = `https://epgshare01.online/epgshare01/epg_ripper_${f}.xml.gz`;
  try {
    const res = await fetch(url);
    console.log('URL', url, res.status);
    if (!res.ok) continue;
    const xml = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
    console.log('SIZE', xml.length);
    const ch = [...xml.matchAll(/<channel id="([^"]+)">\s*<display-name[^>]*>([^<]+)/g)].map((m) => m[1] + '=' + m[2]);
    console.log('CHANNELS ' + ch.length + ' ' + ch.join(' | ').slice(0, 3000));
    const i = xml.indexOf('<programme', xml.indexOf('channel="SVT1'));
    console.log('PROG ' + xml.slice(i, i + 2500).replace(/\s+/g, ' '));
    const j = xml.indexOf('Brynolf');
    if (j > 0) console.log('BRY ' + xml.slice(xml.lastIndexOf('<programme', j), j + 1500).replace(/\s+/g, ' '));
  } catch (e) { console.log('ERR', f, e.message); }
}
