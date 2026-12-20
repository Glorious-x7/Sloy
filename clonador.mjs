#!/usr/bin/env node
/**
 * clonador — baixa uma pagina web e seus assets (CSS, JS, imagens, fontes, video)
 * e devolve uma interface navegavel offline.
 *
 * Dois modos:
 *   single — um unico .html com tudo embutido (imagens/fontes em data URI)
 *   mirror          — pasta com a estrutura de arquivos preservada
 *
 * Node + Puppeteer.
 */

import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
const pack = promisify(gzip), unpack = promisify(gunzip);
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import puppeteer from 'puppeteer';

/* ------------------------------------------------------------------ */
/* argumentos                                                          */
/* ------------------------------------------------------------------ */

const HELP = `
clonador — clona a interface de um site para uso offline

USO
  node clonador.mjs <url> [opcoes]

OPCOES
  -o, --out <dir>       pasta de saida            (padrao: ./<host>-<modo>)
  -m, --mirror          modo espelho (arquivos separados) (padrao)
  -s, --single          modo arquivo unico
  -d, --depth <n>       segue links internos ate n niveis (padrao 0)
  -c, --concurrency <n> limite adaptativo de assets (padrao 64)
      --fresh           baixa paginas e assets novamente
      --refresh-pages   atualiza somente as paginas, mantendo os assets
      --pages <n>       paginas simultaneas (padrao 10, ate 4 abas)
      --max-pages <n>   limita o total de paginas descobertas
      --render-all      usa Puppeteer em todas as paginas
  -t, --timeout <ms>    timeout por requisicao    (padrao 20000)
      --delay <ms>      pausa entre requisicoes   (padrao 0)
      --serve           sobe servidor local no fim (bom p/ JS modules)
      --port <n>        porta do servidor         (padrao 8123)
      --no-payload      nao baixa imagens citadas em JSON/payload (SPA)
      --max-images <n>  limite de imagens do payload (padrao 200)
      --mobile          usa user-agent de celular
      --sem-navegador   usa apenas o HTML recebido, sem Puppeteer
      --login           abre o navegador para entrar manualmente
      --retry-failed    tenta novamente URLs com 403, 404 ou 410
      --plain           imprime linhas simples, sem painel ao vivo
  -q, --quiet           silencio
  -h, --help            esta ajuda

EXEMPLOS
  node clonador.mjs https://exemplo.com
  node clonador.mjs https://exemplo.com -m -d 2 -o meu-site
  node clonador.mjs https://exemplo.com --serve

Use apenas em sites que voce tem direito de copiar (seu, com permissao,
dominio publico, ou para estudo pessoal do layout).
`;

function parseArgs(argv) {
  const o = {
    url: null, out: null, mode: 'mirror', depth: 0, concurrency: 64,
    timeout: 20000, delay: 0, serve: false, port: 8123, mobile: false, quiet: false,
    payloadImages: true, maxImages: 200, browser: true, login: false, pageJobs: 10, maxPages: Infinity,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '-h': case '--help': console.log(HELP); process.exit(0);
      case '--pages': o.pageJobs = Math.min(32, Math.max(1, parseInt(next(),10) || 10)); break;
      case '--max-pages': o.maxPages = Math.max(1, parseInt(next(),10) || 1); break;
      case '--render-all': o.renderAll = true; break;
      case '--refresh-pages': o.refreshPages = true; break;
      case '--retry-failed': o.retryFailed = true; break;
      case '--plain': o.plain = true; break;
      case '--fresh': o.fresh = true; break;
      case '-o': case '--out': o.out = next(); break;
      case '-m': case '--mirror': o.mode = 'mirror'; break;
      case '-s': case '--single': o.mode = 'single'; break;
      case '-d': case '--depth': o.depth = Math.max(0, parseInt(next(), 10) || 0); break;
      case '-c': case '--concurrency': o.concurrency = Math.max(1, parseInt(next(), 10) || 64); break;
      case '-t': case '--timeout': o.timeout = Math.max(1000, parseInt(next(), 10) || 20000); break;
      case '--delay': o.delay = Math.max(0, parseInt(next(), 10) || 0); break;
      case '--port': o.port = parseInt(next(), 10) || 8123; break;
      case '--serve': o.serve = true; break;
      case '--no-payload': o.payloadImages = false; break;
      case '--max-images': o.maxImages = Math.max(0, parseInt(next(), 10) || 0); break;
      case '--mobile': o.mobile = true; break;
      case '--sem-navegador': o.browser = false; break;
      case '--login': o.login = true; break;
      case '-q': case '--quiet': o.quiet = true; break;
      default:
        if (a.startsWith('-')) { console.error(`opcao desconhecida: ${a}`); process.exit(2); }
        if (!o.url) o.url = a;
    }
  }
  if (!o.url) { console.log(HELP); process.exit(2); }
  if (o.login) o.renderAll = true;
  if (o.renderAll && !o.browser) { console.error("--login ou --render-all nao pode ser usado com --sem-navegador"); process.exit(2); }
  if (!/^[a-z]+:\/\//i.test(o.url)) o.url = 'https://' + o.url;
  return o;
}

const opts = parseArgs(process.argv.slice(2));
const desktop = process.env.CLONADOR_DESKTOP === '1';
function emit(data) { if (desktop) console.log('@ui ' + JSON.stringify(data)); }
const output = process.stdout;
const live = !!output.isTTY && !opts.plain && !opts.quiet && (process.platform === 'win32' || process.env.TERM !== 'dumb');
const colors = live && process.env.NO_COLOR === undefined;
const paint = (code, value) => colors ? '\x1b[' + code + 'm' + value + '\x1b[0m' : value;
const number = new Intl.NumberFormat('pt-BR');
const num = n => number.format(n);
const decimal = n => n.toFixed(2).replace('.', ',');
const duration = seconds => {
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map(x => String(x).padStart(2, '0')).join(':');
};
const started = Date.now();
let height = 0, lastFrame = 0, lastStats;
function erasePanel() {
  if (height) output.write('\x1b[' + height + 'A\r\x1b[J');
  height = 0;
}
function log(...args) {
  if (opts.quiet) return;
  erasePanel();
  console.log(...args);
}
function meter(label, current, total, width, color) {
  const ratio = total ? Math.min(1, current / total) : 0;
  const count = num(current) + ' / ' + num(total);
  const percent = total ? (ratio * 100).toFixed(1).replace('.', ',') + '%' : '—';
  if (width < 47) return label + '  ' + count + '  ' + percent;
  const size = Math.max(4, width - 41);
  const fill = Math.floor(size * ratio);
  return label.padEnd(10) + paint(color,'█'.repeat(fill)) + paint('90','░'.repeat(size-fill)) +
    percent.padStart(8) + count.padStart(23);
}
function dashboard(stats, links = null, force = false) {
  if (opts.quiet || !stats) return;
  const now = Date.now();
  if (!force && now - lastFrame < ((live || desktop) ? 500 : 3000)) return;
  lastFrame = now;
  const w = Math.min(92, (output.columns || 88) - 2);
  const {done,total,failed,reused,limit,active,speed,mb,eta,reasons,bytes} = stats;
  const phase = stopping ? 'Salvando parcial' : links ? 'Atualizando links' :
    retryAfter > now ? 'Aguardando servidor' : progress.done < progress.total ? 'Lendo páginas' : 'Baixando arquivos';
  const elapsed = duration((now-started)/1000);
  const faults = failed + progress.failed;
  const written = done - reused - failed;
  if (desktop) {
    emit({phase, elapsed, pages:progress.done, pageTotal:progress.total, faults, written, reused,
      speed, mb:decimal(mb), eta, done,total, links:links?.[0] || 0, linkTotal:links?.[1] || 0});
    return;
  }
  if (!live || w < 47 || output.rows < 13) {
    log('[' + elapsed + '] ' + phase + ' | ' + (links ? 'Links ' + links.join('/') :
      'Páginas ' + progress.done + '/' + progress.total + ' | Assets ' + done + '/' + total +
      ' | ' + speed + '/s | ' + decimal(mb) + ' MB/s | Cache ' + reused + ' | Fila ' + eta) +
      ' | Falhas ' + faults);
    return;
  }
  const rule = paint('90','─'.repeat(w));
  const header = 'CLONADOR  /  ' + phase;
  const lines = [
    paint('1;36',header) + elapsed.padStart(w-header.length),rule,
    meter('Páginas',progress.done,progress.total,w,'36'),
    meter('Assets',done,total,w,'32'),
    links ? meter('Links',links[0],links[1],w,'35') :
      'Páginas em cache ' + num(progress.cached) + '   Navegador ' + num(progress.rendered),
    rule,
    'Novos ' + num(written) + '   Reutilizados ' + num(reused) + '   ' + decimal(bytes/1e6) + ' MB',
    links ? 'Gravando a cópia local' : num(speed) + ' arquivos/s   ' + decimal(mb) + ' MB/s   Ativos ' + active + '/' + limit,
    links ? 'Tempo decorrido ' + elapsed : 'Tempo da fila de assets: ' + eta,
    paint(faults ? '33' : '32', ('Falhas   Páginas ' + progress.failed + '   Assets ' + failed +
      (reasons ? '   ' + reasons : '')).slice(0,w)),
    rule,
    paint('90', (stopping ? 'Aguarde a gravação dos arquivos.' : links ? 'Finalizando a cópia local' :
      'Ctrl+C uma vez para salvar e parar').slice(0,w))
  ];
  erasePanel();
  output.write(lines.map(line => line.includes('\x1b') ? line : line.slice(0,w)).join('\n') + '\n');
  height = lines.length;
}

const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const UA_MOBILE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 ' +
  '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/* ------------------------------------------------------------------ */
/* utilitarios                                                         */
/* ------------------------------------------------------------------ */

const hash8 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SKIP_SCHEME = /^(?:data:|blob:|about:|javascript:|mailto:|tel:|sms:|whatsapp:|chrome:|file:)/i;

/**
 * Atributos vem escapados no HTML (ex.: https:&#x2F;&#x2F;cdn... ou ?a=1&amp;b=2).
 * O navegador decodifica antes de resolver a URL; nos precisamos fazer o mesmo.
 */
function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeFromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function safeFromCodePoint(n) {
  try { return String.fromCodePoint(n); } catch { return ''; }
}

function normalize(raw, base) {
  if (raw == null) return null;
  let t = String(raw).trim();
  if (t.includes('&')) t = decodeEntities(t).trim();
  // url(#gradiente) / url(%23gradiente) = referencia ao proprio documento (SVG),
  // nunca um arquivo para baixar; data:/javascript:/mailto: tambem ficam de fora
  if (!t || !/[a-z0-9]/i.test(t) || t.startsWith('#') || /^%23/i.test(t) || SKIP_SCHEME.test(t)) return null;
  try {
    const u = new URL(t, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    // /pagina e /pagina/ sao a mesma pagina -> evita clones duplicados
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    return u.href;
  } catch { return null; }
}

const MIME_EXT = {
  'text/html': '.html', 'application/xhtml+xml': '.html',
  'text/css': '.css', 'text/javascript': '.js', 'application/javascript': '.js',
  'application/json': '.json', 'application/manifest+json': '.webmanifest',
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/svg+xml': '.svg', 'image/webp': '.webp', 'image/avif': '.avif',
  'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'image/bmp': '.bmp',
  'font/woff': '.woff', 'font/woff2': '.woff2', 'font/ttf': '.ttf',
  'font/otf': '.otf', 'application/font-woff': '.woff', 'application/font-woff2': '.woff2',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg', 'audio/wav': '.wav',
};

const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

function safeName(name) {
  let s = String(name).replace(/[<>:"\\|?*\x00-\x1f]/g, '_').replace(/^\.+$/, '_');
  if (!s) s = '_';
  if (RESERVED.test(s)) s = '_' + s;
  if (s.length > 90) {
    const ext = path.extname(s).slice(0, 12);
    s = s.slice(0, 90 - ext.length - 9) + '-' + hash8(s) + ext;
  }
  return s;
}

function decodePath(p) {
  try { return decodeURIComponent(p); } catch { return p; }
}

function decodeText(buf, contentType) {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try { return new TextDecoder((charset || 'utf-8').toLowerCase()).decode(buf); }
  catch { return new TextDecoder('utf-8').decode(buf); }
}

function relUrl(fromFile, toFile) {
  let r = path.relative(path.dirname(fromFile), toFile).split(path.sep).join('/');
  if (!r.startsWith('.')) r = './' + r;
  return r;
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

let stopping = false;
async function pause(ms) {
  const end = Date.now() + ms;
  while (!stopping && Date.now() < end) await sleep(Math.min(250, end - Date.now()));
}
const pending = new Set();
function stopDownloads() {
  stopping = true;
  process.exitCode = 130;
  downloads?.interrupt();
  if (browser) closeBrowser();
  erasePanel();
  console.error('Interrompendo. Aguarde a gravacao do resultado parcial...');
  for (const controller of pending) controller.abort();
}

const directories = new Map();
async function saveFile(relative, data, newAsset = false, root = opts.out) {
  const target = path.resolve(root, relative);
  const dir = path.dirname(target);
  if (!directories.has(dir)) directories.set(dir, fs.mkdir(dir, { recursive: true }));
  await directories.get(dir);
  if (newAsset) {
    // So registrar no diario apos fechar o arquivo. Uma interrupcao abrupta
    // deixa o arquivo incompleto sem registro, para substituicao na retomada.
    try {
      await fs.writeFile(target, data, {flag: 'wx'});
      return;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  const temp = target + '.' + process.pid + '.part';
  await fs.writeFile(temp, data);
  await fs.rename(temp, target);
}

let reqCount = 0, retryAfter = 0;
let lastReqAt = 0;

async function throttle() {
  if (opts.delay > 0) {
    const wait = Math.max(0, lastReqAt + opts.delay - Date.now());
    lastReqAt = Date.now() + wait;
    if (wait > 0) await pause(wait);
    return;
  }
  lastReqAt = Date.now();
}

async function fetchRaw(url, { retries = 2, assetRequest = false } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    while (!stopping && retryAfter > Date.now()) await pause(retryAfter - Date.now());
    await throttle();
    if (stopping) return { ok: false, buf: Buffer.alloc(0), mime: '' };
    const ac = new AbortController();
    pending.add(ac);
    const timer = setTimeout(() => ac.abort(), opts.timeout);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: ac.signal,
        headers: {
          'user-agent': opts.mobile ? UA_MOBILE : UA_DESKTOP,
          'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'accept-language': 'pt-BR,pt;q=0.9,en;q=0.8',
          'accept-encoding': 'gzip, deflate, br',
        },
      });
      reqCount++;
      const buf = Buffer.from(await res.arrayBuffer());
      if ([429, 502, 503, 504].includes(res.status)) {
        const header = res.headers.get('retry-after');
        const delay = header ? (Number(header) * 1000 || Date.parse(header) - Date.now()) : 0;
        const backoff = Math.max(1000 * 2 ** attempt, delay || 0);
        retryAfter = Math.max(retryAfter, Date.now() + backoff);
        downloads.slowDown(backoff);
        if (!stopping && attempt < retries) {
          await pause(backoff);
          continue;
        }
      }
      return {
        ok: res.ok,
        status: res.status,
        mime: (res.headers.get('content-type') || '').toLowerCase(),
        finalUrl: res.url || url,
        buf,
      };
    } catch (err) {
      if (assetRequest && !stopping) downloads.slowDown(300);
      if (stopping || attempt === retries) return { ok: false, status: 0, mime: '', finalUrl: url, buf: Buffer.alloc(0), error: err.message };
      await sleep(300 * (attempt + 1));
    } finally {
      pending.delete(ac);
      clearTimeout(timer);
    }
  }
}

/* ------------------------------------------------------------------ */
/* extracao de referencias                                             */
/* ------------------------------------------------------------------ */

const ATTR_RE =
  /(\b(?:src|poster|data-src|data-lazy-src|data-original|data-bg|data-background|data-image|data-thumb|data-poster)\s*=\s*)(["'])([\s\S]*?)\2/gi;
const LINK_TAG_RE = /<link\b[^>]*>/gi;
const HREF_IN_TAG_RE = /(\bhref\s*=\s*)(["'])([\s\S]*?)\2/i;
const SRCSET_RE = /(\bsrcset\s*=\s*)(["'])([\s\S]*?)\2/gi;
const STYLE_ATTR_RE = /(\bstyle\s*=\s*)(["'])([\s\S]*?)\2/gi;
const STYLE_BLOCK_RE = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
const URL_FUNC_RE = /url\(\s*(['"]?)([^'")]*?)\1\s*\)/gi;
const CSS_IMPORT_RE = /(@import\s+)(['"])([^'"]+)\2/gi;
const ANCHOR_RE = /<a\b[^>]*?\bhref\s*=\s*(["'])([\s\S]*?)\1/gi;

// src de iframe/object/embed pode legitimamente responder com HTML
const HTML_EMBED_RE = /<(?:iframe|object|embed)\b[^>]*?\bsrc\s*=\s*(["'])([\s\S]*?)\1/gi;
const htmlAllowed = new Set();

/**
 * Sites SPA (Next/Nuxt) entregam o HTML com um payload JSON embutido que contem
 * as imagens reais (produto, capa, avatar). Elas nao aparecem em nenhum <img>,
 * entao sem isto o clone offline abre com as imagens quebradas.
 */
const PAYLOAD_IMG_RE = /https?:\/\/[^\s"'\\<>(){}[\]]{4,300}?\.(?:png|jpe?g|webp|gif|avif|svg|bmp)(?:\?[^\s"'\\<>]*)?/gi;

function payloadImageUrls(html) {
  if (!opts.payloadImages || opts.maxImages <= 0) return [];
  const decoded = decodeEntities(html).replaceAll('\\/', '/');
  const found = new Set();
  for (const m of decoded.matchAll(PAYLOAD_IMG_RE)) {
    const n = normalize(m[0], 'https://payload.invalid/');
    if (n) found.add(n);
    if (found.size >= opts.maxImages) break;
  }
  return [...found];
}

// a mesma URL pode aparecer escapada (&#x2F;), como &#47; ou como \\/ em JSON
function escapeUrlRegex(url) {
  let out = '';
  for (const ch of url) {
    if (ch === '/') out += '(?:/|&#x2F;|&#47;|\\\\/)';
    else if (ch === '=') out += '(?:=|&#x3D;|&#61;)';
    else if (ch === '&') out += '(?:&|&amp;)';
    else if (ch === '?') out += '(?:\\?|&#x3F;)';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return out;
}

function markHtmlEmbeds(html, base) {
  for (const m of html.matchAll(HTML_EMBED_RE)) {
    const n = normalize(m[2], base);
    if (n) htmlAllowed.add(n);
  }
}

/**
 * SPA/rewrite fallback: rota inexistente responde 200 com o index.html.
 * Se pedimos imagem/css/js e veio HTML, o asset nao existe de verdade.
 */
function isFallbackHtml(url, mime) {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  if (m !== 'text/html' && m !== 'application/xhtml+xml') return false;
  if (htmlAllowed.has(url)) return false;
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  return !/^\.(?:html?|xhtml|php|asp|aspx|jsp|cfm|shtml)$/.test(ext);
}

function splitSrcset(value) {
  return String(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const sp = part.split(/\s+/);
      return { url: sp[0], desc: sp.slice(1).join(' ') };
    });
}

function cssRefs(css) {
  const out = [];
  for (const m of css.matchAll(URL_FUNC_RE)) if (m[2]) out.push(m[2]);
  for (const m of css.matchAll(CSS_IMPORT_RE)) out.push(m[3]);
  return out;
}

function isAssetLink(tag) {
  const rel = tag.match(/\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const values = rel ? rel[1] ?? rel[2] ?? rel[3] : '';
  return !/(?:^|\s)(?:canonical|alternate|amphtml|shortlink|preconnect|dns-prefetch|next|prev|author|license)(?:\s|$)/i.test(values);
}

function htmlAssetRefs(html, baseUrl) {
  const out = new Set();
  const push = (raw) => { const n = normalize(raw, baseUrl); if (n) out.add(n); };
  for (const m of html.matchAll(ATTR_RE)) {
    if (/^data-poster\s*=/i.test(m[1]) && /^[\w-]+$/.test(m[3])) continue;
    // Botões podem usar data-src para selecionar um estado da interface.
    if (/^data-src\s*=/i.test(m[1]) && /^[\w-]+$/.test(m[3])) {
      const start = html.lastIndexOf('<', m.index);
      if (start >= 0 && /^<button\b/i.test(html.slice(start, start + 9))) continue;
    }
    push(m[3]);
  }
  for (const tag of html.matchAll(LINK_TAG_RE)) {
    if (!isAssetLink(tag[0])) continue;
    const h = HREF_IN_TAG_RE.exec(tag[0]);
    if (h) push(h[3]);
  }
  for (const m of html.matchAll(SRCSET_RE)) splitSrcset(m[2]).forEach((i) => push(i.url));
  for (const m of html.matchAll(STYLE_ATTR_RE)) cssRefs(m[2]).forEach(push);
  for (const m of html.matchAll(STYLE_BLOCK_RE)) cssRefs(m[2]).forEach(push);
  return [...out];
}

function htmlPageLinks(html, baseUrl) {
  const out = new Set();
  for (const m of html.matchAll(ANCHOR_RE)) {
    const n = normalize(m[2], baseUrl);
    if (n) out.add(n);
  }
  return [...out];
}

const PAGE_EXT_OK = /\.(?:html?|xhtml|php|asp|aspx|jsp|cfm|shtml)$/i;
const NOT_PAGE_EXT = /\.(?:css|js|mjs|json|xml|txt|pdf|zip|rar|gz|tgz|7z|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg|mov|avi|docx?|xlsx?|pptx?|csv|exe|apk|dmg)$/i;

function looksLikePage(url) {
  try {
    const u = new URL(url);
    const p = decodePath(u.pathname);
    if (NOT_PAGE_EXT.test(p)) return false;
    if (PAGE_EXT_OK.test(p)) return true;
    const last = p.split('/').pop() || '';
    return !last.includes('.');
  } catch { return false; }
}

/* ------------------------------------------------------------------ */
/* plano de arquivos                                                   */
/* ------------------------------------------------------------------ */

const usedPaths = new Set();

function allocatePath(url, { isPage = false, mime = '' } = {}) {
  let u;
  try { u = new URL(url); } catch { u = new URL('https://invalid/' + hash8(url)); }
  let p = decodePath(u.pathname);
  if (!p || p.endsWith('/')) p += 'index.html';

  const segs = p.split('/').filter(Boolean).map(safeName);
  if (!segs.length) segs.push('index.html');

  let name = segs[segs.length - 1];
  const ext = path.extname(name).toLowerCase();

  if (!ext) {
    const guess = isPage ? '.html' : (MIME_EXT[(mime || '').split(';')[0].trim()] || '.bin');
    name = name + guess;
  } else if (isPage && !/^\.(?:html?|xhtml)$/.test(ext)) {
    name = name.slice(0, -ext.length) + '.html';
  }
  segs[segs.length - 1] = safeName(name);

  let rel = segs.join('/');
  if (u.search) {
    const e = path.extname(rel);
    rel = rel.slice(0, rel.length - e.length) + '-' + hash8(u.href) + e;
  }
  let base = rel, i = 1;
  while (usedPaths.has(base.toLowerCase())) {
    const e = path.extname(rel);
    base = rel.slice(0, rel.length - e.length) + '-' + i++ + e;
  }
  usedPaths.add(base.toLowerCase());
  return base.split('/').join(path.sep);
}

/* ------------------------------------------------------------------ */
/* estado                                                              */
/* ------------------------------------------------------------------ */

const pages = new Map();   // url -> { url, finalUrl, html, outPath }
const byFinalUrl = new Map(); // dedupe: redirecionamentos que caem na mesma pagina
const assets = new Map();  // url -> { url, finalUrl, mime, kind, text|buf, outPath, dataUri }

function rootOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}
const HOME_ORIGIN = rootOrigin(normalize(opts.url));

function sameSite(url) {
  try { return new URL(url).origin === HOME_ORIGIN; } catch { return false; }
}

/* ------------------------------------------------------------------ */
/* fase 1 — paginas                                                    */
/* ------------------------------------------------------------------ */

let browser = null;
let closingBrowser, launching;
async function ensureBrowser() {
  launching ??= puppeteer.launch({handleSIGINT:false, headless:!opts.login});
  browser = await launching;
  if (stopping) await closeBrowser();
}
function closeBrowser() {
  closingBrowser ??= browser.close().catch(() => {});
  return closingBrowser;
}
let loginTab = null;

const progress = { total: 1, done: 0, cached: 0, rendered: 0, failed: 0 };
const pageErrors = [];
let cacheRoot;
function cacheKey(url) {
  const mode = !opts.browser ? 'http' : opts.renderAll ? 'browser' : 'auto';
  return crypto.createHash('sha256').update(JSON.stringify([url,mode,!!opts.mobile])).digest('hex') + '.gz';
}

async function readPageSource(key, url) {
  const data = await unpack(await fs.readFile(path.join(cacheRoot, key)));
  const record = JSON.parse(data.toString('utf8'));
  if (record.url !== url || !record.html || !normalize(record.finalUrl)) throw new Error('Cache de pagina invalido');
  return record;
}

async function crawlPages(startUrl) {
  if (opts.mode === 'mirror' && !opts.login) cacheRoot = path.resolve(opts.out) + '.paginas';
  const seen = new Set([startUrl]);
  let level = [{ url: startUrl, depth: 0 }];
  // Cada trabalhador pega a proxima pagina sem esperar pelas demais abas.
  // Terminar o nivel preserva a menor profundidade de cada URL.
  while (level.length && !stopping) {
    const next = [];
    let cursor = 0;
    async function worker() {
      while (!stopping && cursor < level.length) {
        const item = level[cursor++];
        const r = await loadPage(item, next, seen);
        progress.done++;
        if (!r) {
          if (!stopping) {
            progress.failed++;
            pageErrors.push({url:item.url, reason:item.reason || 'pagina indisponivel'});
          }
          continue;
        }
        pages.set(item.url, r.page);
        downloads.addPage(r.page);
        if (r.page.cacheKey) {
          r.page.html = null;
          r.page.payloadAssets = null;
        }
      }
    }
    const count = Math.min(level.length, opts.pageJobs, opts.concurrency, opts.renderAll ? 4 : Infinity);
    await Promise.all(Array.from({length:count}, worker));
    level = next;
  }
}

function needsBrowser(html) {
  if (!/<script\b/i.test(html)) return false;
  const body = html.split(/<body\b[^>]*>/i, 2)[1] || '';
  const markup = body.replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  return !/<(?:article|table|img|video|a\s+[^>]*href)\b/i.test(markup) &&
    markup.replace(/<[^>]*>/g, '').trim().length < 250;
}

let tabsBusy = 0;
const tabWaiters = [];
async function loadPage(item, queue, seen) {
  let res, html;
  const key = cacheRoot && cacheKey(item.url);
  if (key && !opts.fresh && !opts.refreshPages) {
    try {
      const record = await readPageSource(key, item.url);
      html = record.html;
      res = {finalUrl:record.finalUrl, cached:true};
      progress.cached++;
    } catch (err) {
      if (err.code !== 'ENOENT') log('  Recriando cache: ' + item.url);
    }
  }
  if (!res && (!opts.browser || (!opts.renderAll && item.depth > 0))) {
    res = await fetchRaw(item.url);
    if (res.ok && /html|xml/.test(res.mime)) {
      html = decodeText(res.buf, res.mime);
      if (opts.browser && needsBrowser(html)) { res = null; html = null; }
    }
  }
  if (!res && opts.browser) {
    if (tabsBusy >= 4) await new Promise(resolve => tabWaiters.push(resolve));
    else tabsBusy++;
    try {
      if (stopping) return null;
      await ensureBrowser();
      if (stopping) return null;
      await throttle();
      const isLoginPage = item.depth === 0 && loginTab;
      let tab = isLoginPage;
      try {
        if (!tab) tab = await browser.newPage();
        if (isLoginPage) {
          if (tab.isClosed() || !/^https?:\/\//i.test(tab.url())) throw new Error('a aba de login foi fechada ou nao mostra uma pagina web');
          res = {ok: true, status: 200, mime: 'text/html', finalUrl: tab.url(), buf: Buffer.from(await tab.content())};
          loginTab = null;
        } else {
          await tab.setUserAgent(opts.mobile ? UA_MOBILE : UA_DESKTOP);
          const response = await tab.goto(item.url, {waitUntil: 'networkidle2', timeout: opts.timeout});
          if (!response) throw new Error('pagina sem resposta');
          const html = await tab.content();
          reqCount++;
          res = {ok: response.ok(), status: response.status(), mime: (response.headers()['content-type'] || '').toLowerCase(), finalUrl: tab.url(), buf: Buffer.from(html)};
        }
      } catch (err) {
        if (stopping) return null;
        if (item.depth === 0) throw new Error(`nao foi possivel carregar ${item.url}: ${err.message}`);
        item.reason = err.message;
        return null;
      } finally {
        if (!isLoginPage && tab && !tab.isClosed()) await tab.close().catch(() => {});
      }
      progress.rendered++;
    } finally {
      if (tabWaiters.length) tabWaiters.shift()();
      else tabsBusy--;
    }
  }
  if (!res.cached) {
    const isHtml = /html|xml/.test(res.mime) || (!res.mime && res.buf.subarray(0, 200).toString('latin1').includes('<'));
    if (!res.ok || !isHtml || !res.buf.length) {
      if (stopping) return null;
      if (item.depth === 0) throw new Error(`nao foi possivel baixar ${item.url} (status ${res.status})`);
      item.reason = res.error || ('HTTP ' + res.status + ' ' + res.mime);
      return null;
    }
  }

  // dois links diferentes que redirecionam para a mesma pagina: reaproveita o clone
  const dupe = byFinalUrl.get(res.finalUrl);
  if (dupe) return { requestedUrl: item.url, page: dupe };

  html ??= decodeText(res.buf, res.mime);
  markHtmlEmbeds(html, res.finalUrl);
  const page = {
    requestedUrl: item.url,
    url: item.url,
    finalUrl: res.finalUrl,
    html,
    outPath: null,
    payloadAssets: payloadImageUrls(html),
  };
  page.outPath = allocatePath(res.finalUrl, { isPage: true, mime: 'text/html' });
  byFinalUrl.set(res.finalUrl, page);
  if (key) {
    page.cacheKey = key;
    if (!res.cached) {
      const data = await pack(JSON.stringify({url:item.url, finalUrl:res.finalUrl, html}), {level:1});
      await saveFile(key, data, false, cacheRoot);
    }
  }
  if (opts.mode === 'mirror' && !res.cached) await saveFile(page.outPath, html);
  if (!item.depth) log('  Entrada: ' + page.finalUrl);

  if (item.depth < opts.depth) {
    for (const link of htmlPageLinks(html, res.finalUrl)) {
      if (seen.size >= opts.maxPages) break;
      if (!sameSite(link) || seen.has(link) || !looksLikePage(link)) continue;
      seen.add(link);
      progress.total = seen.size;
      queue.push({ url: link, depth: item.depth + 1 });
    }
  }
  return { requestedUrl: item.url, page };
}

/* ------------------------------------------------------------------ */
/* fase 2 — assets                                                     */
/* ------------------------------------------------------------------ */

function kindOf(mime, buf) {
  const m = (mime || '').split(';')[0].trim();
  if (m === 'text/css') return 'css';
  if (/html|xml/.test(m)) return 'binary';
  if (/javascript|ecmascript|json/.test(m) || /^application\/(?:x-)?javascript/.test(m)) return 'text';
  if (m) return 'binary';
  const head = buf.subarray(0, 512).toString('latin1').trim();
  if (head.startsWith('/*') || head.startsWith('@') || /[{;]\s*$/.test(head)) return 'css';
  if (/^[\[{<]/.test(head)) return 'text';
  return 'binary';
}

async function fetchAsset(url) {
  if (assets.has(url)) return assets.get(url);
  const blocked = unavailable.get(url);
  if (blocked && blocked.retryAt > Date.now()) {
    const skipped = {url, ok:false, reason:'HTTP ' + blocked.status + ' (em pausa)', retryAt:blocked.retryAt};
    assets.set(url, skipped);
    return skipped;
  }
  const prior = saved.get(url);
  if (prior) {
    saved.delete(url);
    const stat = await fs.stat(path.join(opts.out, prior.outPath)).catch(() => null);
    if (stat?.isFile() && (prior.kind === 'css' || stat.size === prior.size)) {
      prior.reused = true;
      assets.set(url, prior);
      return prior;
    }
    usedPaths.delete(prior.outPath.split(path.sep).join('/').toLowerCase());
  }
  const res = await fetchRaw(url, { assetRequest: true });
  if (!res.ok || !res.buf.length || isFallbackHtml(url, res.mime)) {
    const reason = !res.ok ? (res.status ? 'HTTP ' + res.status : stopping ? 'cancelado' : res.error || 'rede')
      : !res.buf.length ? 'vazio' : 'HTML inesperado';
    const failure = {url, ok:false, reason, status:res.status};
    if (journal && !opts.login && [403,404,410].includes(res.status)) {
      failure.retryAt = Date.now() + (res.status === 403 ? 3600000 : 86400000);
      recordAsset(failure);
    }
    assets.set(url, failure);
    return assets.get(url);
  }
  const kind = kindOf(res.mime, res.buf);
  const asset = {
    url,
    finalUrl: res.finalUrl,
    ok: true,
    mime: res.mime.split(';')[0].trim() || 'application/octet-stream',
    kind,
    buf: kind === 'binary' ? res.buf : undefined,
    text: kind === 'binary' ? undefined : decodeText(res.buf, res.mime),
    outPath: null,
    size: res.buf.length,
  };
  asset.outPath = allocatePath(res.finalUrl, { isPage: false, mime: asset.mime });
  if (opts.mode === 'mirror') {
    const data = asset.text ?? asset.buf;
    asset.size = Buffer.byteLength(data);
    await saveFile(asset.outPath, data, !opts.fresh);
    asset.buf = undefined;
    if (kind !== 'css') asset.text = undefined;
    recordAsset(asset);
  }
  assets.set(url, asset);

  return asset;
}

// Progresso privado fora da pasta servida. O CSS original permite reescrever
// links de dependencias que ainda nao existiam na primeira execucao.
let downloads, journal, journalError;
let lines = [], writes = Promise.resolve();
const saved = new Map();
const unavailable = new Map();
async function openJournal() {
  if (opts.mode !== 'mirror') return;
  const root = path.resolve(opts.out);
  await fs.mkdir(root, {recursive: true});
  journal = root + '.clonador.jsonl';
  if (opts.fresh) {
    await fs.writeFile(journal, '');
    return;
  }
  const raw = await fs.readFile(journal, 'utf8').catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return '';
  });
  for (const line of raw.split('\n')) {
    if (!line) continue;
    let a;
    try { a = JSON.parse(line); } catch { continue; }
    if (a?.ok === false && typeof a.url === 'string' && [403,404,410].includes(a.status)) {
      if (!opts.retryFailed && !opts.login && a.retryAt > Date.now()) unavailable.set(a.url,a);
      continue;
    }
    if (!a?.ok || typeof a.outPath !== 'string' || typeof a.url !== 'string') continue;
    const rel = path.relative(root, path.resolve(root, a.outPath));
    if (!rel || rel !== a.outPath || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(':')) continue;
    unavailable.delete(a.url);
    saved.set(a.url, a);
  }
  for (const a of saved.values()) usedPaths.add(a.outPath.split(path.sep).join('/').toLowerCase());
  if (raw && !raw.endsWith('\n')) await fs.writeFile(journal, '\n', {flag:'a'});
  log('  ' + saved.size + ' registros para verificar');
}
function recordAsset(asset) {
  lines.push(JSON.stringify(asset));
  if (lines.length >= 128) flushJournal();
}
function flushJournal() {
  if (!lines.length) return;
  const data = lines.join('\n') + '\n';
  lines = [];
  writes = writes.then(() => fs.writeFile(journal, data, {flag:'a'}))
    .catch(err => { journalError ??= err; stopping = true; });
}

function createDownloads() {
  const queue = [], seen = new Set(), scanned = new Set();
  const reasons = new Map();
  let cursor = 0, active = 0, done = 0, failed = 0, reused = 0, bytes = 0;
  let limit = Math.min(16, opts.concurrency), successes = 0, cooldown = 0, wake;
  let error, resolveIdle;
  let last = Date.now(), lastBytes = 0, lastDone = 0, lastWritten = 0;
  function report(force = false) {
    flushJournal();
    const seconds = Math.max(0.001, (Date.now() - last) / 1000);
    const rate = (done - lastDone) / seconds;
    const remaining = queue.length - done;
    const written = done - failed - reused;
    const eta = !remaining ? (progress.done < progress.total ? 'aguardando páginas' : 'concluída')
      : rate ? duration(Math.ceil(remaining / rate)) : 'calculando';
    lastStats = { done, total:queue.length, failed, reused, limit, active, bytes, eta,
      speed:Math.round((written-lastWritten)/seconds), mb:(bytes-lastBytes)/seconds/1e6,
      reasons:[...reasons].map(([reason,n]) => reason + ' × ' + n).join('  ') };
    dashboard(lastStats, null, force);
    last = Date.now(); lastBytes = bytes; lastDone = done; lastWritten = written;
  }
  const timer = setInterval(report, (live || desktop) ? 1000 : 3000);
  if (live) report(true);
  function enqueue(url) {
    if (!url || seen.has(url) || pages.has(url)) return;
    seen.add(url);
    queue.push(url);
  }
  async function run(url) {
    const a = await fetchAsset(url);
    done++;
    if (!a.ok) {
      if (a.reason.startsWith('HTTP 404') && /^https:\/\/assets\.tcgdex\.net\/.*\/high\.png$/.test(url)) {
        a.alternative = url.replace(/high\.png$/, 'low.png');
        enqueue(a.alternative);
      }
      failed++;
      reasons.set(a.reason, (reasons.get(a.reason) || 0) + 1);
    }
    else if (a.reused) reused++;
    else {
      bytes += a.size;
      if (Date.now() >= cooldown && ++successes >= limit * 2) {
        limit = Math.min(opts.concurrency, limit + 4);
        successes = 0;
      }
    }
    if (a.kind === 'css') {
      for (const ref of cssRefs(a.text)) enqueue(normalize(ref, a.finalUrl));
    }
  }
  function pump() {
    if (!stopping && !error && cursor < queue.length && cooldown > Date.now()) {
      wake ??= setTimeout(() => { wake = null; pump(); }, cooldown - Date.now());
      return;
    }
    while (!stopping && !error && active < limit && cursor < queue.length) {
      active++;
      run(queue[cursor++]).catch(err => { error ??= err; stopping = true; })
        .finally(() => { active--; pump(); });
    }
    if (!active && resolveIdle) resolveIdle();
  }
  return {
    interrupt() { clearTimeout(wake); pump(); },
    slowDown(ms) {
      if (Date.now() >= cooldown) limit = Math.max(1, Math.floor(limit / 2));
      successes = 0;
      cooldown = Math.max(cooldown, Date.now() + ms);
    },
    addPage(page) {
      if (scanned.has(page) || stopping) return;
      scanned.add(page);
      for (const url of htmlAssetRefs(page.html, page.finalUrl)) enqueue(url);
      for (const url of page.payloadAssets) enqueue(url);
      pump();
    },
    async finish() {
      await new Promise(resolve => { resolveIdle = resolve; pump(); });
      clearInterval(timer);
      clearTimeout(wake);
      report(true);
      await writes;
      if (error || journalError) throw error || journalError;
    }
  };
}

/* ------------------------------------------------------------------ */
/* fase 3 — reescrita e gravacao                                       */
/* ------------------------------------------------------------------ */

function dataUriOf(asset) {
  if (!asset || !asset.ok) return null;
  if (asset.dataUri) return asset.dataUri;
  const buf = asset.buf || Buffer.from(asset.text ?? '', 'utf8');
  asset.dataUri = `data:${asset.mime};base64,${buf.toString('base64')}`;
  return asset.dataUri;
}

const missingImage = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="100%" height="100%" rx="12" fill="#17151c"/><path d="M99 87V53H141V87ZM100 84L113 68L124 79L131 73L141 85" stroke="#b99af2" fill="none" stroke-width="2"/><text x="120" y="114" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#ded7e8">Imagem indisponível</text></svg>').toString('base64');
function resolvedAsset(url) {
  const original = assets.get(url);
  return original?.alternative && assets.get(original.alternative)?.ok ? assets.get(original.alternative) : original;
}

function makeResolver(referrerOutPath) {
  return (raw, base) => {
    const n = normalize(raw, base);
    if (!n) return null;

    const page = pages.get(n);
    if (page && page.outPath) return relUrl(referrerOutPath, page.outPath);

    const asset = resolvedAsset(n);
    if (!asset || !asset.ok) {
      if (asset && /\.(?:jpg|jpeg|webp|png|avif|gif|bmp)$/i.test(new URL(n).pathname) &&
          /^HTTP (?:403|404|410)/.test(asset.reason)) return missingImage;
      return null;
    }

    if (opts.mode === 'single') return dataUriOf(asset);
    return asset.outPath ? relUrl(referrerOutPath, asset.outPath) : null;
  };
}

/**
 * Links de navegacao (<a href>):
 *  - pagina clonada  -> caminho local relativo (preservando o #ancora)
 *  - resto           -> URL absoluta original, para abrir no site de verdade
 *                       em vez de um caminho quebrado no arquivo offline
 */
function rewritePageLink(raw, base, referrer) {
  const s = String(raw).trim();
  if (!s || s.startsWith('#')) return null;
  const hashAt = s.indexOf('#');
  const frag = hashAt >= 0 ? s.slice(hashAt) : '';
  const n = normalize(s, base);
  if (!n) return null;
  const page = pages.get(n);
  if (page && page.outPath) return relUrl(referrer, page.outPath) + frag;
  return n + frag;
}

function rewriteSrcset(value, base, resolve) {
  return splitSrcset(value)
    .map(({ url, desc }) => {
      const r = resolve(url, base);
      return r ? (desc ? `${r} ${desc}` : r) : (desc ? `${url} ${desc}` : url);
    })
    .join(', ');
}

const cssMemo = new Map();

function rewriteCss(css, base, referrerOutPath, depth = 0) {
  if (depth > 6) return css;
  const resolve = makeResolver(referrerOutPath);

  let out = css.replace(URL_FUNC_RE, (m, q, u) => {
    if (!u) return m;
    const r = resolve(u, base);
    return r ? `url(${q || '"'}${r}${q || '"'})` : m;
  });

  out = out.replace(CSS_IMPORT_RE, (m, pre, q, url) => {
    const n = normalize(url, base);
    if (!n) return m;
    const asset = assets.get(n);
    if (!asset || !asset.ok) return m;
    if (opts.mode === 'single' && asset.kind === 'css') {
      const inner = rewriteCss(asset.text, asset.finalUrl, referrerOutPath, depth + 1);
      return `/* inlined: ${n} */\n${inner}`;
    }
    const target = asset.outPath ? relUrl(referrerOutPath, asset.outPath) : null;
    return target ? `${pre}${q}${target}${q}` : m;
  });

  // @import url(...) restantes viram <style> no single via url(); ja tratados acima
  out = out.replace(/@import\s+url\((['"]?)([^'")]+)\1\)\s*;?/gi, (m, q, url) => {
    const n = normalize(url, base);
    const asset = n && assets.get(n);
    if (!asset || !asset.ok) return m;
    if (opts.mode === 'single' && asset.kind === 'css') {
      return `/* inlined: ${n} */\n${rewriteCss(asset.text, asset.finalUrl, referrerOutPath, depth + 1)}`;
    }
    const target = asset.outPath ? relUrl(referrerOutPath, asset.outPath) : null;
    return target ? `@import url("${target}");` : m;
  });

  return out;
}

function stripSRI(html) {
  return html
    .replace(/\sintegrity\s*=\s*(["'])[^"']*\1/gi, '')
    .replace(/\scrossorigin(\s*=\s*(["'])[^"']*\2)?/gi, '')
    .replace(/<base\b[^>]*>/gi, '');
}

function rewriteHtml(html, page, single) {
  const base = page.finalUrl;
  const referrer = page.outPath;
  const resolve = makeResolver(referrer);

  let out = stripSRI(html);

  if (single) {
    // <link> de stylesheet vira <style> inline; preload/prefetch somem
    out = out.replace(LINK_TAG_RE, (tag) => {
      const h = HREF_IN_TAG_RE.exec(tag);
      if (!h) return tag;
      const n = normalize(h[3], base);
      const rel = /\brel\s*=\s*(["'])([^"']*)\1/i.exec(tag)?.[2]?.toLowerCase() || '';
      if (rel.includes('stylesheet')) {
        const asset = n && assets.get(n);
        if (asset?.ok && asset.kind === 'css') {
          const inner = rewriteCss(asset.text, asset.finalUrl, referrer);
          const media = /\bmedia\s*=\s*(["'])([^"']*)\1/i.exec(tag)?.[2];
          return `<style${media ? ` media="${media}"` : ''}>\n${inner}\n</style>`;
        }
        return tag;
      }
      if (/preload|prefetch|preconnect|dns-prefetch|modulepreload/.test(rel)) return '';
      return tag;
    });

    // <script src> vira inline
    out = out.replace(/<script\b([^>]*?)\bsrc\s*=\s*(["'])([\s\S]*?)\2([^>]*)><\/script>/gi, (m, pre, q, src, post) => {
      const n = normalize(src, base);
      const asset = n && assets.get(n);
      if (asset?.ok && asset.kind !== 'binary') {
        const safe = String(asset.text || '').replace(/<\/script/gi, '<\\/script');
        return `<script${stripSRI(pre + post)}>\n${safe}\n</script>`;
      }
      return m;
    });
  }

  out = out.replace(ATTR_RE, (m, pre, q, val) => {
    const r = resolve(val, base);
    return r ? `${pre}${q}${r}${q}` : m;
  });

  out = out.replace(LINK_TAG_RE, (tag) => {
    const rel = /\brel\s*=\s*(["'])([^"']*)\1/i.exec(tag)?.[2]?.toLowerCase() || '';
    // canonical/alternate devem continuar apontando para o site original
    if (/\b(canonical|alternate|amphtml|shortlink)\b/.test(rel)) return tag;
    return tag.replace(HREF_IN_TAG_RE, (m2, pre, q, val) => {
      const r = resolve(val, base);
      return r ? `${pre}${q}${r}${q}` : m2;
    });
  });

  out = out.replace(SRCSET_RE, (m, pre, q, val) => `${pre}${q}${rewriteSrcset(val, base, resolve)}${q}`);

  // <a href>: links entre paginas clonadas
  out = out.replace(/<a\b[^>]*>/gi, (tag) => tag.replace(HREF_IN_TAG_RE, (m2, pre, q, val) => {
    const r = rewritePageLink(val, base, referrer);
    return r ? `${pre}${q}${r}${q}` : m2;
  }));

  out = out.replace(STYLE_BLOCK_RE, (m, a, css, b) => {
    const inner = single ? rewriteCss(css, base, referrer) : rewriteCss(css, base, referrer);
    return `${a}${inner}${b}`;
  });

  out = out.replace(STYLE_ATTR_RE, (m, pre, q, val) => {
    let v = val.replace(URL_FUNC_RE, (mm, qq, u) => {
      if (!u) return mm;
      const r = resolve(u, base);
      return r ? `url(${qq || '"'}${r}${qq || '"'})` : mm;
    });
    return `${pre}${q}${v}${q}`;
  });

  // imagens que so existem dentro do payload JSON (escapadas ou nao)
  if (page.payloadAssets?.length > 32 || out.length > 500000) {
    const targets = new Set(page.payloadAssets);
    if (!targets.size) return out;
    // Uma passagem para payloads grandes, inclusive URLs escapadas em JSON.
    return out.replace(/https?:(?:\\?\/|&#x2F;|&#47;){2}(?:\\\/|[^\s"'\\<>(){}[\]]){1,300}?\.(?:png|jpe?g|webp|gif|avif|svg|bmp)(?:(?:\?|&#x3F;)(?:\\\/|[^\s"'\\<>])*)?/gi, raw => {
      const url = normalize(decodeEntities(raw.replaceAll('\\/', '/')), page.finalUrl);
      if (!targets.has(url)) return raw;
      const a = resolvedAsset(url);
      if (!a?.ok) return raw;
      return single ? dataUriOf(a) : relUrl(referrer, a.outPath);
    });
  }
  for (const url of page.payloadAssets || []) {
    const asset = resolvedAsset(url);
    if (!asset?.ok) continue;
    const target = opts.mode === 'single'
      ? dataUriOf(asset)
      : (asset.outPath ? relUrl(referrer, asset.outPath) : null);
    if (!target) continue;
    out = out.replace(new RegExp(escapeUrlRegex(url), 'g'), target);
  }

  return out;
}

async function writeEverything() {
  const outRoot = path.resolve(opts.out);
  const pageList = [...byFinalUrl.values()];
  const written = [];
  let assetCount = 0, assetBytes = 0;

  for (const page of pageList) {
    const source = page.cacheKey ? (await readPageSource(page.cacheKey, page.url)).html : page.html;
    if (!page.payloadAssets) page.payloadAssets = payloadImageUrls(source);
    const html = rewriteHtml(source, page, opts.mode === 'single');
    if (page.cacheKey) page.payloadAssets = null;
    const target = path.join(outRoot, page.outPath);
    await saveFile(page.outPath, html);
    written.push({ file: target, bytes: Buffer.byteLength(html) });
    dashboard(lastStats, [written.length, pageList.length], written.length === 1 || written.length === pageList.length);
  }

  if (opts.mode === 'mirror') {
    for (const asset of assets.values()) {
      if (!asset.ok || !asset.outPath) continue;

      if (asset.kind === 'css') {
        await saveFile(asset.outPath, rewriteCss(asset.text, asset.finalUrl, asset.outPath));
      }
      assetCount++;
      assetBytes += asset.size;
    }
  }

  return { outRoot, written, assetCount, assetBytes };
}

/* ------------------------------------------------------------------ */
/* servidor local                                                      */
/* ------------------------------------------------------------------ */

const SERVE_MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
};

function serveDir(outRoot, port, entry) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file = path.join(outRoot, urlPath);
      const relative = path.relative(outRoot, file);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) { res.writeHead(403).end('403'); return; }
      let stat = await fs.stat(file).catch(() => null);
      if (stat?.isDirectory()) { file = path.join(file, 'index.html'); stat = await fs.stat(file).catch(() => null); }
      if (!stat) { res.writeHead(404).end('404'); return; }
      const body = await fs.readFile(file);
      res.writeHead(200, {
        'content-type': SERVE_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': body.length,
      });
      res.end(body);
    } catch {
      res.writeHead(500).end('500');
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`\n  servindo em  http://127.0.0.1:${port}/${entry}`);
    console.log('  Ctrl+C para encerrar\n');
  });
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  const t0 = Date.now();
  const start = normalize(opts.url);
  if (!start) { console.error('URL invalida'); process.exit(2); }
  const host = new URL(start).host.replace(/^www\./, '');
  opts.out ||= path.join(process.cwd(), host + '-' + opts.mode);
  log(paint('1;36', 'CLONADOR') + '   ' + host);
  log((opts.mode === 'single' ? 'HTML único' : 'Espelho') + '   /   Profundidade ' + opts.depth +
    '   /   ' + (!opts.browser ? 'HTTP' : opts.renderAll ? 'Puppeteer' : 'Automático'));
  log('Destino  ' + path.resolve(opts.out));
  if (opts.login && !process.stdin.isTTY) throw new Error('--login precisa de um terminal interativo');
  process.once('SIGINT', stopDownloads);
  if (desktop) {
    const commands = createInterface({input:process.stdin});
    commands.on('line', cmd => { if (cmd === 'stop' && !stopping) stopDownloads(); });
    commands.on('close', () => { if (!stopping && !desktopDone) stopDownloads(); });
  }
  if (opts.login) await ensureBrowser();
  try {
    if (stopping) return;
    if (opts.login) {
      loginTab = await browser.newPage();
      await loginTab.setUserAgent(opts.mobile ? UA_MOBILE : UA_DESKTOP);
      await loginTab.goto(start, {waitUntil: 'domcontentloaded', timeout: opts.timeout});
      console.log('\nEntre na sua conta na janela aberta e navegue ate a pagina que deseja salvar.');
      console.log('Mantenha essa aba aberta. Volte a este terminal e pressione Enter para continuar.');
      const input = createInterface({input: process.stdin, output: process.stdout});
      try { await input.question('Pressione Enter quando estiver pronto: '); } finally { input.close(); }
      if (loginTab.isClosed()) throw new Error('a aba foi fechada; execute novamente e mantenha a aba aberta');
    }
    await openJournal();
    downloads = createDownloads();
    await crawlPages(start);
  } finally {
    if (browser) { await closeBrowser(); browser = null; }
  }

  await downloads.finish();

  const failed = [];
  for (const a of assets.values()) if (!a.ok) failed.push(a);
  if (opts.mode === 'mirror') {
    const reportPath = path.resolve(opts.out) + '.falhas.json';
    const errors = [...pageErrors, ...failed.map(({url,reason,retryAt,alternative}) => ({url,reason,substituta:assets.get(alternative)?.ok ? alternative : undefined,retryAt:retryAt && new Date(retryAt).toISOString()}))];
    await fs.writeFile(reportPath, JSON.stringify(errors,null,2));
    if (errors.length) log('  Relatorio: ' + reportPath);
  }
  const { outRoot, written, assetCount, assetBytes } = await writeEverything();
  const totalBytes = assetBytes + written.reduce((s, w) => s + w.bytes, 0);

  const faults = failed.length + pageErrors.length;
  emit({finished:true, entry:written[0]?.file, faults, elapsed:duration((Date.now()-t0)/1000), partial:stopping});
  log(paint(stopping || faults ? '1;33' : '1;32', stopping ? 'CÓPIA PARCIAL' : faults ? 'CONCLUÍDO COM FALHAS' : 'CONCLUÍDO') +
    '   ' + duration((Date.now()-t0)/1000));
  log(num(written.length) + ' páginas   /   ' + num(assets.size-failed.length) + ' assets   /   ' + decimal(totalBytes/1e6) + ' MB');
  log('Reutilizados: ' + num(lastStats.reused) + ' assets e ' + num(progress.cached) + ' páginas   /   Falhas: ' + num(faults));
  log('Destino  ' + outRoot);
  if (written.length) log('Entrada  ' + written[0].file);
  if (opts.mode === 'single' && faults) {
    for (const f of [...pageErrors, ...failed].slice(0, 5)) log('  ' + f.reason + '  ' + f.url.slice(0,100));
  }
  if (opts.mode === 'single') {
    for (const w of written) log(`  -> ${path.relative(outRoot, w.file)}`);
    if (totalBytes > 20 * 1024 * 1024) {
      log('\n  aviso: arquivo unico passou de 20 MB (imagens repetidas sao embutidas');
      log('  uma vez em cada referencia). Use -m para gerar a pasta com os arquivos');
      log('  separados: bem menor e mais rapido de abrir.');
    }
  }

  process.off('SIGINT', stopDownloads);
  if (stopping) {
    console.error('Resultado parcial salvo em ' + outRoot);
    return;
  }
  if (opts.serve) {
    const rel = written.length ? path.relative(outRoot, written[0].file).split(path.sep).join('/') : '';
    serveDir(outRoot, opts.port, rel);
  } else if (opts.mode === 'single') {
    log(`\n  abra o .html no navegador, ou rode de novo com --serve para JS modules funcionarem.`);
  }
}

let desktopDone = false;
main().then(() => {
  desktopDone = true;
  if (desktop) process.stdin.pause();
}).catch((err) => {
  erasePanel();
  console.error('\nerro:', err.message);
  process.exit(1);
});
