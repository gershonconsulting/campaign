/** Reads the public pages of a company website as plain text, for its Knowledge.
 * The address is typed by a user, so every hop is checked before it is opened. */
import { readWebsite, siteName } from '../../../src/onboarding.ts';

/** Problems the user can act on; the text is shown as is. */
export class WebsiteError extends Error {}
export type Page = { url: string; title: string; text: string };
export type Site = { site: string; pages: { url: string; title: string }[]; body: string };
type Get = (url: string) => Promise<{ url: string; html: string }>;

const maxPages = 6;
const maxBytes = 1_500_000;
const maxText = 50_000;
const unreadable =
  'This website could not be read. Check the address, or add your brochure or a text instead.';

const named: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  agrave: 'à',
  acirc: 'â',
  ccedil: 'ç',
  ocirc: 'ô',
  ugrave: 'ù',
  icirc: 'î',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  euro: '€',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
};
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, name: string) => {
    if (name[0] !== '#') return named[name] ?? named[name.toLowerCase()] ?? all;
    const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
  });
const oneLine = (s: string) =>
  decode(s.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

export function pageText(html: string): { title: string; text: string } {
  const title = oneLine(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 160);
  const meta = html.match(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]*>/i)?.[0];
  const about = oneLine(meta?.match(/content=(["'])([\s\S]*?)\1/i)?.[2] || '');
  const lines = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(
      /<(br|\/?(p|div|li|ul|ol|h[1-6]|section|article|header|footer|nav|tr|td|th|main|form|button|figure))\b[^>]*>/gi,
      '\n',
    )
    .split('\n')
    .map(oneLine)
    .filter((l) => /\p{L}{2}/u.test(l));
  return { title, text: [about, ...lines].filter(Boolean).join('\n') };
}

/** The pages that say what a company sells and to whom, most telling first. */
const telling: RegExp[] = [
  /about|a-propos|apropos|qui-sommes|company|entreprise|who-we|notre-histoire|our-story/,
  /product|produit|solution|service|offre|offer|prestation|platform|what-we|expertise|metier/,
  /client|customer|case|reference|realisation|portfolio|project|projet|testimonial|success/,
  /industr|secteur|sector|pricing|tarif|how-it|why|pourquoi|features|fonctionnalit/,
];
export function linksToRead(html: string, base: string): string[] {
  const home = new URL(base);
  const found = new Map<string, number>();
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"'#]+)[^>]*>/gi)) {
    let u: URL;
    try {
      u = new URL(decode(m[1]), base);
    } catch {
      continue;
    }
    u.hash = u.search = '';
    if (siteName(u.href) !== siteName(base) || u.pathname === home.pathname) continue;
    if (/\.[a-z0-9]{2,5}$/i.test(u.pathname) && !/\.(html?|php|aspx?)$/i.test(u.pathname)) continue;
    const path = u.pathname.toLowerCase();
    if (/legal|privacy|cookie|terms|mention|cgv|login|signin|cart|panier|account/.test(path))
      continue;
    const rank = telling.findIndex((re) => re.test(path));
    // A page deep in the site is one article or one product: the shorter path says more.
    if (rank >= 0 && !found.has(u.href))
      found.set(u.href, rank + path.split('/').filter(Boolean).length * 2);
  }
  return [...found]
    .sort((a, b) => a[1] - b[1])
    .map(([url]) => url)
    .slice(0, maxPages - 1);
}

/** Menus and footers come back on every page: a line already read is not kept twice. */
export async function readSite(address: string, get: Get = openPage): Promise<Site> {
  const url = readWebsite(address);
  if (!url) throw new WebsiteError('Enter the address of your company website, like company.com.');
  let home: { url: string; html: string };
  try {
    home = await get(url);
  } catch (e) {
    if (e instanceof WebsiteError) throw e;
    throw new WebsiteError(unreadable);
  }
  const others = await Promise.allSettled(linksToRead(home.html, home.url).map(get));
  const seen = new Set<string>();
  const pages: Page[] = [];
  for (const p of [home, ...others.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []))]) {
    const { title, text } = pageText(p.html);
    const fresh = text.split('\n').filter((l) => !seen.has(l) && seen.add(l));
    if (fresh.length) pages.push({ url: p.url, title: title || p.url, text: fresh.join('\n') });
  }
  const body = pages
    .map((p) => `${p.title}\n${p.url}\n${p.text}`)
    .join('\n\n')
    .slice(0, maxText);
  // Some sites are empty until a browser runs them: say so rather than invent from a title.
  if (pages.reduce((n, p) => n + p.text.length, 0) < 200)
    throw new WebsiteError(
      'This website shows almost no text to read. Add your brochure or paste a text instead.',
    );
  return { site: siteName(home.url), pages: pages.map(({ url, title }) => ({ url, title })), body };
}

/** Addresses that only exist inside a private network or this server. */
export function privateAddress(ip: string): boolean {
  const v4 = ip.match(/^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/i);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  // Public IPv6 is 2000::/3; the rest is local, private or reserved.
  return !/^[23][0-9a-f]{3}:/i.test(ip);
}
async function checkHost(host: string) {
  const answers = await Promise.allSettled([
    Deno.resolveDns(host, 'A'),
    Deno.resolveDns(host, 'AAAA'),
  ]);
  const ips = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : []));
  if (!ips.length || ips.some(privateAddress)) throw new WebsiteError(unreadable);
}

async function openPage(address: string): Promise<{ url: string; html: string }> {
  let url = address;
  const signal = AbortSignal.timeout(12_000);
  for (let hop = 0; hop < 5; hop++) {
    const safe = readWebsite(url);
    if (!safe) throw new WebsiteError(unreadable);
    await checkHost(new URL(safe).hostname);
    const res = await fetch(safe, {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GershonCampaign/1.0; +https://campaign.gershon.ai)',
        Accept: 'text/html',
      },
    });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (next) {
      await res.body?.cancel();
      url = new URL(next, safe).href;
      continue;
    }
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !/html/i.test(type) || !res.body) {
      await res.body?.cancel();
      throw new WebsiteError(unreadable);
    }
    return { url: safe, html: decodePage(await readAtMost(res.body), type) };
  }
  throw new WebsiteError(unreadable);
}
async function readAtMost(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel();
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return all;
}
export function decodePage(bytes: Uint8Array, type: string): string {
  const start = new TextDecoder('latin1').decode(bytes.slice(0, 2048));
  const charset =
    type.match(/charset=["']?([\w-]+)/i)?.[1] || start.match(/charset=["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
