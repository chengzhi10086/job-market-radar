#!/usr/bin/env node
/**
 * 中国就业市场需求雷达 · 数据采集器
 * ------------------------------------------------------------
 * 运行环境：Node 18+（GitHub Actions 默认 node20），零依赖。
 * 运行方式：node collector/collect.mjs
 * 输出：data/latest.json 与 data/latest.js（供 file:// 直接打开页面读取）
 *
 * 设计原则（重要）：
 * 1. 只采「可以直接抓、抓得到、抓得稳」的公开源，绝不为了好看编数字。
 * 2. 每个数据源独立 try/catch，失败不阻塞整体，失败原因写进 sources 状态。
 * 3. 抓取失败时保留上一份快照里的序列，并把该源标记为 degraded/stale。
 * 4. 招聘岗位级数据（BOSS/智联/猎聘/51job）均无公开接口且有签名反爬，
 *    因此做成「适配器」：配置 JOB_SOURCE_URL 后自动并入看板，未配置则显示未接入。
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(ROOT, 'data');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const NBS_LIST_BASE = 'https://www.stats.gov.cn/sj/zxfb/';
const MACRO_RE = /(\d{1,2}月份|一季度|上半年|前三季度|全年)国民经济/;
const LIST_PAGES = Number(process.env.LIST_PAGES || 45);
const MAX_ARTICLES = Number(process.env.MAX_ARTICLES || 30);
const TARGET_PERIODS = Number(process.env.TARGET_PERIODS || 24);
const JOB_SOURCE_URL = process.env.JOB_SOURCE_URL || '';

/* ------------------------------ 基础工具 ------------------------------ */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url, { retries = 2, timeout = 25000 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeout);
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/json,*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      // 统计局页面为 UTF-8；若出现 GBK 乱码迹象则按 utf-8 保底
      return buf.toString('utf8');
    } catch (e) {
      lastErr = e;
      if (i < retries) await sleep(1200 * (i + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function toNum(s) {
  if (s === undefined || s === null) return null;
  const n = Number(String(s).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function pick(re, text, group = 1) {
  const m = text.match(re);
  return m ? toNum(m[group]) : null;
}

/**
 * 在某个锚点之后的一小段窗口里找「增长/下降 X%」，返回带符号数值。
 * 官方稿件里同一段可能先说"同比下降"，硬编码"增长"会漏采或采错。
 */
function growthAfter(text, anchor, window = 60) {
  const i = text.indexOf(anchor);
  if (i < 0) return null;
  const seg = text.slice(i + anchor.length, i + anchor.length + window);
  const m = seg.match(/(增长|下降|减少)\s*(-?\d+(?:\.\d+)?)\s*%/);
  if (!m) return null;
  const v = Math.abs(toNum(m[2]));
  return m[1] === '增长' ? v : -v;
}

/* ------------------------------ 列表页解析 ------------------------------ */

async function collectArticleIndex() {
  const map = new Map(); // href -> {title,url,publishedAt,year,month}
  const urls = [NBS_LIST_BASE];
  for (let i = 1; i < LIST_PAGES; i++) urls.push(`${NBS_LIST_BASE}index_${i}.html`);

  for (const u of urls) {
    let html;
    try {
      html = await fetchText(u, { retries: 1 });
    } catch {
      continue;
    }
    const re = /<a[^>]+href="(\.\/20\d{4}\/[^"]+\.html)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const href = m[1];
      const title = htmlToText(m[2]);
      if (!title || title.length < 6) continue;
      const abs = new URL(href, NBS_LIST_BASE).href;
      const prev = map.get(abs);
      // 同一链接在页面上会重复出现（完整标题 / 截断标题），保留最长的那个
      if (!prev || title.length > prev.title.length) {
        const dm = abs.match(/\/(20\d{2})(\d{2})\/t(20\d{2})(\d{2})(\d{2})_/);
        map.set(abs, {
          title,
          url: abs,
          publishedAt: dm ? `${dm[3]}-${dm[4]}-${dm[5]}` : null,
          urlYear: dm ? Number(dm[3]) : null,
          urlMonth: dm ? Number(dm[4]) : null,
        });
      }
    }
    // 已攒够目标期数的月度稿就提前停，避免无谓请求
    const got = [...map.values()].filter((a) => MACRO_RE.test(a.title)).length;
    if (got >= TARGET_PERIODS) break;
    await sleep(250);
  }
  return [...map.values()].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
}

/* ------------------------------ 正文指标抽取 ------------------------------ */

function inferPeriod(article) {
  // 月度稿形如「10月份国民经济运行总体平稳、向新向优」
  const m = article.title.match(/(\d{1,2})月份国民经济/);
  if (m) {
    const month = Number(m[1]);
    let year = article.urlYear;
    if (year && month > article.urlMonth) year -= 1;
    if (!year) return null;
    return { period: `${year}-${String(month).padStart(2, '0')}`, year, month };
  }
  // 季度/半年/全年稿：一季度→3月、上半年→6月、前三季度→9月、全年→12月
  const q = article.title.match(/(一季度|上半年|前三季度|全年)国民经济/);
  if (q) {
    const month = { 一季度: 3, 上半年: 6, 前三季度: 9, 全年: 12 }[q[1]];
    let year = article.urlYear;
    if (year && (month > article.urlMonth)) year -= 1;
    if (!year) return null;
    return { period: `${year}-${String(month).padStart(2, '0')}`, year, month };
  }
  return null;
}

const INDUSTRY_HINTS = [
  '装备制造业',
  '高技术制造业',
  '制造业',
  '采矿业',
  '电力、热力、燃气及水生产和供应业',
  '服务业',
  '信息传输、软件和信息技术服务业',
  '金融业',
  '批发和零售业',
  '住宿和餐饮业',
  '交通运输、仓储和邮政业',
  '建筑业',
  '房地产业',
  '第一产业',
  '第二产业',
  '第三产业',
];

function extractIndustries(text) {
  const out = new Map();
  let t = text;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 先长后短 + 命中即打码，避免「制造业」把「装备制造业」的子串吃掉
  const names = [...new Set(INDUSTRY_HINTS)].sort((a, b) => b.length - a.length);

  for (const name of names) {
    let value = null;
    let used = null;

    // 1) 精确锚点：XX增加值（后面 30 字内找增长/下降）
    const anchor = `${name}增加值`;
    const i = t.indexOf(anchor);
    if (i >= 0) {
      const seg = t.slice(i + anchor.length, i + anchor.length + 30);
      const m = seg.match(/(增长|下降|减少)\s*(-?\d+(?:\.\d+)?)\s*%/);
      if (m) {
        value = m[1] === '增长' ? Math.abs(toNum(m[2])) : -Math.abs(toNum(m[2]));
        used = anchor;
      }
    }

    // 2) 兜底：紧贴写法「XX增长X%」「XX增加值同比增长X%」（间隔极短，不会误吃并列句）
    if (value === null) {
      const re2 = new RegExp(`${esc(name)}(?:增加值)?(?:同比)?\\s*(增长|下降|减少)\\s*(-?\\d+(?:\\.\\d+)?)\\s*%`);
      const m2 = t.match(re2);
      if (m2) {
        value = m2[1] === '增长' ? Math.abs(toNum(m2[2])) : -Math.abs(toNum(m2[2]));
        used = m2[0];
      }
    }

    if (value !== null && used) {
      out.set(name, value);
      t = t.split(used).join('§');
    }
  }

  // 3) 泛化兜底：其他「XX业增加值增长X%」
  const generic = /([\u4e00-\u9fa5]{2,10}业)增加值[^。；，]{0,16}?(增长|下降)\s*(-?\d+(?:\.\d+)?)\s*%/g;
  let g;
  while ((g = generic.exec(text))) {
    const name = g[1];
    if (name.length < 3 || out.has(name) || /企业|规模以上|全国/.test(name)) continue;
    out.set(name, g[2] === '增长' ? toNum(g[3]) : -Math.abs(toNum(g[3])));
  }

  return [...out.entries()]
    .map(([name, growth]) => ({ name, growth }))
    .sort((a, b) => b.growth - a.growth);
}

function extractMacro(text) {
  const sentUnemp = (text.match(/[^。]{0,80}全国城镇调查失业率为\s*[\d.]+\s*%[^。]{0,80}。/) || [''])[0];
  const momDir = sentUnemp.match(/比上月(下降|上升)\s*([\d.]+)\s*个百分点/);

  return {
    unemployment: pick(/全国城镇调查失业率为\s*([\d.]+)\s*%/, text),
    unemploymentYTD: pick(/全国城镇调查失业率平均值为\s*([\d.]+)\s*%/, text),
    bigCityUnemployment: pick(/31\s*个大城市城镇调查失业率为\s*([\d.]+)\s*%/, text),
    unemploymentMoM: momDir ? (momDir[1] === '下降' ? -1 : 1) * toNum(momDir[2]) : null,
    newJobs: pick(/城镇新增就业\s*([\d.]+)\s*万人/, text),
    industrialValueAdded: growthAfter(text, '规模以上工业增加值', 40),
    serviceIndex: growthAfter(text, '服务业生产指数', 40),
    retailSales: growthAfter(text, '社会消费品零售总额', 60),
    fixedInvestment: growthAfter(text, '固定资产投资', 60),
    manufacturingInvestment: growthAfter(text, '制造业投资', 40),
    infraInvestment: growthAfter(text, '基础设施投资', 40),
    snippet: sentUnemp.replace(/\s+/g, ' ').trim() || null,
  };
}

async function collectNational(index) {
  const monthly = index.filter((a) => MACRO_RE.test(a.title)).slice(0, MAX_ARTICLES);
  const records = [];
  const industryLatest = { period: null, items: [] };
  const errors = [];

  for (const a of monthly) {
    const period = inferPeriod(a);
    if (!period) continue;
    let text;
    try {
      text = htmlToText(await fetchText(a.url, { retries: 1 }));
    } catch (e) {
      errors.push(`${period.period}: ${e.message}`);
      continue;
    }
    const macro = extractMacro(text);
    records.push({ ...period, ...macro, title: a.title, url: a.url });
    if (!industryLatest.period) {
      industryLatest.period = period.period;
      industryLatest.items = extractIndustries(text);
    }
    await sleep(400);
  }

  records.sort((x, y) => x.period.localeCompare(y.period));
  return { records, industryLatest, errors };
}

/* ------------------------------ 招聘源适配器 ------------------------------ */

/**
 * 岗位级数据适配器。
 * 国内招聘平台（BOSS直聘/智联/猎聘/51job）均无公开 API，且有签名 + WAF 反爬，
 * 服务端直连拿不到干净数据，因此这里不硬编码任何"假数据"，只接受外部数据注入：
 *   JOB_SOURCE_URL = 返回 JSON 的接口地址（自建代理 / 你购买的第三方数据 API）
 *   期望格式：[{ "title":"给排水设计师","city":"杭州","salary":"10-15K","industry":"建筑设计","company":"XX设计院","education":"本科","experience":"3-5年" }]
 * 未配置时，看板会明确显示"未接入"，不会用任何模拟数据冒充真实需求。
 */
async function collectJobSource() {
  const base = {
    id: 'jobs',
    name: '招聘平台岗位数据',
    url: JOB_SOURCE_URL || '',
    status: 'not_configured',
    cadence: '取决于所接数据源',
    notes: 'BOSS直聘/智联/猎聘/51job 无公开接口且有签名反爬，需自建代理或接入第三方数据 API 后启用。',
  };
  if (!JOB_SOURCE_URL) return { source: base, summary: null };

  try {
    const raw = await fetchText(JOB_SOURCE_URL, { retries: 1, timeout: 20000 });
    const list = JSON.parse(raw);
    const items = Array.isArray(list) ? list : list.items || list.data || [];
    if (!items.length) throw new Error('接口返回空列表');

    const byCity = tally(items, (j) => j.city);
    const byIndustry = tally(items, (j) => j.industry);
    const byTitle = tally(items, (j) => j.title);
    const salaries = items.map((j) => parseSalary(j.salary)).filter((v) => v > 0);

    return {
      source: { ...base, status: 'ok', notes: `已接入，样本 ${items.length} 条岗位` },
      summary: {
        sampleSize: items.length,
        byCity: topN(byCity, 15),
        byIndustry: topN(byIndustry, 12),
        byTitle: topN(byTitle, 15),
        salaryMedianK: salaries.length ? median(salaries) : null,
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    return { source: { ...base, status: 'error', notes: `接口调用失败：${e.message}` }, summary: null };
  }
}

function tally(items, keyFn) {
  const m = new Map();
  for (const it of items) {
    const k = String(keyFn(it) || '').trim();
    if (!k) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].map(([name, count]) => ({ name, count }));
}
function topN(list, n) {
  return [...list].sort((a, b) => b.count - a.count).slice(0, n);
}
function median(arr) {
  const a = [...arr].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Number(((a[mid - 1] + a[mid]) / 2).toFixed(1));
}
function parseSalary(s) {
  if (!s) return 0;
  const t = String(s).toUpperCase();
  const m = t.match(/(\d+(?:\.\d+)?)\s*[-~]\s*(\d+(?:\.\d+)?)/);
  if (m) {
    const avg = (Number(m[1]) + Number(m[2])) / 2;
    if (t.includes('万')) return avg * 10; // 万/月 → K
    return avg;
  }
  const one = t.match(/(\d+(?:\.\d+)?)\s*[Kk]/);
  return one ? Number(one[1]) : 0;
}

/* ------------------------------ 主流程 ------------------------------ */

async function loadPrev() {
  const p = resolve(DATA_DIR, 'latest.json');
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(await readFile(p, 'utf8'));
  } catch {
    return null;
  }
}

function mergeSeries(prev, next) {
  const map = new Map();
  for (const r of prev?.national?.series || []) map.set(r.period, r);
  for (const r of next || []) map.set(r.period, r);
  return [...map.values()].sort((a, b) => a.period.localeCompare(b.period)).slice(-36);
}

async function main() {
  const startedAt = new Date();
  const prev = await loadPrev();
  const sources = [];

  // 1) 统计局新闻发布
  let index = [];
  let listError = null;
  try {
    index = await collectArticleIndex();
    sources.push({
      id: 'nbs',
      name: '国家统计局 · 最新发布',
      url: NBS_LIST_BASE,
      status: index.length ? 'ok' : 'error',
      cadence: '工作日每日更新，月度数据每月中旬发布',
      notes: `本次索引到 ${index.length} 篇发布稿`,
      lastSuccessAt: index.length ? startedAt.toISOString() : null,
      error: index.length ? null : '列表页无可用条目',
    });
  } catch (e) {
    listError = e.message;
    sources.push({
      id: 'nbs',
      name: '国家统计局 · 最新发布',
      url: NBS_LIST_BASE,
      status: 'error',
      cadence: '工作日每日更新',
      notes: '列表页抓取失败，沿用上次快照',
      lastSuccessAt: prev?.sources?.find((s) => s.id === 'nbs')?.lastSuccessAt || null,
      error: e.message,
    });
  }

  // 2) 全国宏观就业指标
  let national = { records: [], industryLatest: { period: null, items: [] }, errors: [] };
  if (!listError) {
    try {
      national = await collectNational(index);
    } catch (e) {
      national.errors.push(e.message);
    }
  }
  if (!national.records.length && prev) {
    national.records = prev.national?.series || [];
    national.industryLatest = prev.national?.industry || { period: null, items: [] };
  }

  sources.push({
    id: 'nbs-macro',
    name: '国家统计局 · 月度就业指标',
    url: 'https://www.stats.gov.cn/sj/zxfb/',
    status: national.records.length ? (national.errors.length ? 'degraded' : 'ok') : 'error',
    cadence: '每月中旬发布上月数据',
    notes: `已解析 ${national.records.length} 期月度数据` + (national.errors.length ? `，${national.errors.length} 篇解析失败` : ''),
    lastSuccessAt: national.records.length ? startedAt.toISOString() : prev?.sources?.find((s) => s.id === 'nbs-macro')?.lastSuccessAt || null,
    error: national.errors.slice(0, 3).join(' | ') || null,
  });

  // 3) 招聘岗位适配器
  const jobs = await collectJobSource();
  sources.push(jobs.source);

  // 4) 长三角 / 就业专题资讯
  const yangtze = index
    .filter((a) => /长三角/.test(a.title))
    .slice(0, 12)
    .map((a) => ({ title: a.title, url: a.url, date: a.publishedAt }));
  const briefs = index
    .filter((a) => /就业|失业|招聘|用工|工资/.test(a.title) && !MACRO_RE.test(a.title))
    .slice(0, 12)
    .map((a) => ({ title: a.title, url: a.url, date: a.publishedAt }));

  sources.push({
    id: 'yangtze',
    name: '国家统计局 · 长三角与就业专题',
    url: 'https://www.stats.gov.cn/sj/zxfb/',
    status: yangtze.length || briefs.length ? 'ok' : 'degraded',
    cadence: '随发布稿更新',
    notes: `长三角 ${yangtze.length} 条 / 就业相关 ${briefs.length} 条`,
    lastSuccessAt: new Date().toISOString(),
    error: null,
  });

  const series = mergeSeries(prev, national.records);
  const latest = series[series.length - 1] || null;

  const snapshot = {
    generatedAt: new Date().toISOString(),
    timezone: 'Asia/Shanghai',
    meta: {
      title: '中国就业市场需求雷达',
      subtitle: '官方统计驱动的就业景气看板 · 数据自动更新',
      scope: ['全国', '热门城市', '安徽及长三角', '全行业景气'],
      disclaimer:
        '所有指标来自国家统计局公开发布稿的原文抽取，保留原始期次与链接；招聘岗位层为可选适配器，未接入时不会展示任何模拟数据。',
    },
    national: {
      latest,
      series,
      industry: national.industryLatest,
    },
    regions: {
      yangtze,
      briefs,
    },
    demand: jobs.summary,
    sources,
  };

  await mkdir(DATA_DIR, { recursive: true });
  const json = JSON.stringify(snapshot, null, 2);
  await writeFile(resolve(DATA_DIR, 'latest.json'), json, 'utf8');
  await writeFile(
    resolve(DATA_DIR, 'latest.js'),
    `/* 自动生成，供 file:// 本地直接打开时读取 */\nwindow.__RADAR__ = ${json};\n`,
    'utf8'
  );

  const okCount = sources.filter((s) => s.status === 'ok').length;
  console.log(
    `[radar] 完成：${series.length} 期序列，最新期 ${latest?.period || '无'}，失业率 ${latest?.unemployment ?? '—'}%，源正常 ${okCount}/${sources.length}`
  );
}

main().catch((e) => {
  console.error('[radar] 采集失败：', e);
  process.exit(1);
});
