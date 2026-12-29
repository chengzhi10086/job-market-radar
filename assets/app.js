/* 中国就业市场需求雷达 · 前端逻辑
 * 数据来源：data/latest.json（GitHub Pages 同源 fetch），
 * file:// 本地打开时 fetch 被拦，自动回落到动态加载的 data/latest.js
 */
(function () {
  'use strict';

  var REFRESH_MS = 5 * 60 * 1000;
  var CDNS = [
    'https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js',
    'https://unpkg.com/echarts@5.5.0/dist/echarts.min.js',
    'https://cdn.bootcdn.net/ajax/libs/echarts/5.5.0/echarts.min.js'
  ];

  var state = {
    data: null,
    echarts: null,
    charts: {},
    lastFetch: null
  };

  var COLOR = {
    brand: '#417f8a',
    brand2: '#6da097',
    deep: '#00293c',
    warn: '#c2703f',
    axis: '#8fa3aa',
    grid: '#e6eef0'
  };

  /* ---------------- 小工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmt(v, digits) {
    if (v === null || v === undefined || v === '' || Number.isNaN(v)) return '—';
    return Number(v).toFixed(digits == null ? 1 : digits);
  }
  function sign(v, digits) {
    if (v === null || v === undefined || Number.isNaN(v)) return '';
    var d = digits == null ? 1 : digits;
    return (v > 0 ? '+' : '') + Number(v).toFixed(d);
  }
  function relTime(iso) {
    if (!iso) return '未知';
    var t = new Date(iso).getTime();
    if (Number.isNaN(t)) return '未知';
    var diff = Date.now() - t;
    var m = Math.round(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    var h = Math.round(m / 60);
    if (h < 24) return h + ' 小时前';
    return Math.round(h / 24) + ' 天前';
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function periodLabel(p) {
    if (!p) return '—';
    var parts = String(p).split('-');
    return parts[0] + ' 年 ' + Number(parts[1]) + ' 月';
  }

  /* ---------------- ECharts 懒加载（多 CDN 兜底） ---------------- */
  function loadECharts() {
    return new Promise(function (resolve) {
      if (window.echarts) return resolve(window.echarts);
      var i = 0;
      function next() {
        if (i >= CDNS.length) return resolve(null);
        var src = CDNS[i++];
        var s = document.createElement('script');
        s.src = src;
        s.async = true;
        var done = false;
        var timer = setTimeout(function () { if (!done) { done = true; s.remove(); next(); } }, 7000);
        s.onload = function () {
          if (done) return;
          done = true; clearTimeout(timer);
          resolve(window.echarts || null);
        };
        s.onerror = function () {
          if (done) return;
          done = true; clearTimeout(timer);
          s.remove(); next();
        };
        document.head.appendChild(s);
      }
      next();
    });
  }

  /* ---------------- 数据读取 ---------------- */
  function loadSnapshotScript() {
    if (window.__RADAR__) return Promise.resolve(window.__RADAR__);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'data/latest.js?v=' + Date.now();
      s.onload = function () {
        if (window.__RADAR__) resolve(window.__RADAR__);
        else reject(new Error('快照脚本为空'));
      };
      s.onerror = function () { reject(new Error('没有可用的本地快照')); };
      document.head.appendChild(s);
    });
  }

  function loadData() {
    var bust = 'data/latest.json?t=' + Date.now();
    return fetch(bust, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function () {
        // 线上走同源 fetch；file:// 本地打开时 fetch 被拦，回落到 data/latest.js
        return loadSnapshotScript();
      });
  }

  /* ---------------- 渲染：状态条 ---------------- */
  function renderStatus() {
    var d = state.data;
    if (!d) return;
    var gen = d.generatedAt;
    var ageH = (Date.now() - new Date(gen).getTime()) / 3600000;
    var stale = ageH > 36;
    $('pulse').className = 'pulse' + (stale ? ' stale' : '');
    $('freshText').textContent = (stale ? '数据可能滞后 · ' : '数据已同步 · ') + relTime(gen);
    $('genText').textContent = '采集时间 ' + fmtDate(gen) + '（北京时间）';
    $('footerMeta').textContent =
      (d.meta && d.meta.title ? d.meta.title : '中国就业市场需求雷达') +
      ' · 数据采集 ' + fmtDate(gen);
  }

  /* ---------------- 渲染：KPI ---------------- */
  function renderKpi() {
    var d = state.data;
    var latest = d.national && d.national.latest;
    var grid = $('kpiGrid');
    if (!latest) { grid.innerHTML = '<div class="kpi"><div class="label">暂无数据</div><div class="value">—</div></div>'; return; }

    $('periodHint').textContent = '最新期次：' + periodLabel(latest.period) + '（国家统计局《' + latest.title + '》）';

    var items = [
      {
        label: '全国城镇调查失业率',
        value: fmt(latest.unemployment, 1),
        unit: '%',
        delta: latest.unemploymentMoM === null || latest.unemploymentMoM === undefined
          ? '较上月 —'
          : '较上月 ' + sign(latest.unemploymentMoM, 1) + ' 个百分点',
        cls: latest.unemploymentMoM > 0 ? 'up' : (latest.unemploymentMoM < 0 ? 'down' : '')
      },
      {
        label: '31 个大城市调查失业率',
        value: fmt(latest.bigCityUnemployment, 1),
        unit: '%',
        delta: '大城市口径，反映重点城市就业压力'
      },
      {
        label: '规模以上工业增加值',
        value: fmt(latest.industrialValueAdded, 1),
        unit: '%',
        delta: '同比 · 制造业用工需求的先行指标'
      },
      {
        label: '服务业生产指数',
        value: fmt(latest.serviceIndex, 1),
        unit: '%',
        delta: '同比 · 服务业吸纳就业的主力'
      },
      {
        label: '固定资产投资（不含农户）',
        value: fmt(latest.fixedInvestment, 1),
        unit: '%',
        delta: '同比 · 工程项目类岗位的需求底盘'
      }
    ];

    grid.innerHTML = items.map(function (it) {
      return '<div class="kpi">' +
        '<div class="label">' + esc(it.label) + '</div>' +
        '<div class="value">' + esc(it.value) + '<small>' + esc(it.unit || '') + '</small></div>' +
        '<div class="delta ' + (it.cls || '') + '">' + esc(it.delta || '') + '</div>' +
        '</div>';
    }).join('');
  }

  /* ---------------- 渲染：趋势图 ---------------- */
  function renderTrend() {
    var series = (state.data.national && state.data.national.series) || [];
    var box = $('chartTrend');
    if (!series.length) {
      box.outerHTML = '<div class="empty">暂无可用的时间序列</div>';
      return;
    }
    var x = series.map(function (r) { return r.period; });
    var u = series.map(function (r) { return r.unemployment; });
    var b = series.map(function (r) { return r.bigCityUnemployment; });

    if (!state.echarts) return fallbackTrend(series);

    var chart = state.charts.trend || (state.charts.trend = state.echarts.init(box));
    chart.setOption({
      color: [COLOR.brand, COLOR.brand2],
      grid: { left: 44, right: 20, top: 40, bottom: 34 },
      legend: { top: 6, right: 8, itemWidth: 10, itemHeight: 10, textStyle: { color: '#6b7a83', fontSize: 12 } },
      tooltip: {
        trigger: 'axis',
        valueFormatter: function (v) { return v == null ? '—' : v + '%'; }
      },
      xAxis: {
        type: 'category',
        data: x,
        boundaryGap: false,
        axisLine: { lineStyle: { color: COLOR.grid } },
        axisLabel: { color: COLOR.axis, fontSize: 11, formatter: function (v) { return v.replace('-', '/'); } },
        axisTick: { show: false }
      },
      yAxis: {
        type: 'value',
        name: '%',
        nameTextStyle: { color: COLOR.axis, fontSize: 11 },
        scale: true,
        min: function (v) { return Math.floor((v.min - 0.1) * 10) / 10; },
        splitLine: { lineStyle: { color: COLOR.grid, type: 'dashed' } },
        axisLabel: { color: COLOR.axis, fontSize: 11 }
      },
      series: [
        {
          name: '全国城镇调查失业率',
          type: 'line',
          data: u,
          smooth: .25,
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: { width: 2.4 },
          areaStyle: {
            color: {
              type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(65,127,138,.22)' },
                { offset: 1, color: 'rgba(65,127,138,0)' }
              ]
            }
          }
        },
        {
          name: '31 个大城市',
          type: 'line',
          data: b,
          smooth: .25,
          symbol: 'circle',
          symbolSize: 5,
          lineStyle: { width: 1.8, type: 'dashed' }
        }
      ]
    });
    window.addEventListener('resize', function () { chart.resize(); });
  }

  function fallbackTrend(series) {
    $('chartTrend').hidden = true;
    var box = $('fallbackTrend');
    box.hidden = false;
    box.innerHTML = '<p>图表库加载失败，已切换为表格视图。</p><table><thead><tr><th>期次</th><th>全国</th><th>31 个大城市</th></tr></thead><tbody>' +
      series.slice(-12).reverse().map(function (r) {
        return '<tr><td>' + esc(r.period) + '</td><td>' + fmt(r.unemployment) + '%</td><td>' + fmt(r.bigCityUnemployment) + '%</td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---------------- 渲染：行业景气 ---------------- */
  function renderIndustry() {
    var ind = (state.data.national && state.data.national.industry) || {};
    var items = (ind.items || []).slice(0, 10);
    $('industryHint').textContent = '口径：' + (ind.period ? periodLabel(ind.period) : '—') + ' 增加值同比增速 · 越高说明该领域产出与用工扩张越强';

    if (!items.length) {
      $('chartIndustry').parentNode.innerHTML = '<div class="empty">本期未解析到分行业数据</div>';
      $('industryNotes').innerHTML = '<p class="inline-note">统计局个别月份稿件未列出分行业增加值，可稍后再看或查看历史期次。</p>';
      return;
    }

    var names = items.map(function (i) { return i.name; }).reverse();
    var vals = items.map(function (i) { return i.growth; }).reverse();

    if (state.echarts) {
      var chart = state.charts.industry || (state.charts.industry = state.echarts.init($('chartIndustry')));
      chart.setOption({
        grid: { left: 10, right: 56, top: 12, bottom: 12, containLabel: true },
        tooltip: {
          trigger: 'axis', axisPointer: { type: 'shadow' },
          valueFormatter: function (v) { return v + '%'; }
        },
        xAxis: {
          type: 'value',
          axisLabel: { color: COLOR.axis, fontSize: 11, formatter: '{value}%' },
          splitLine: { lineStyle: { color: COLOR.grid, type: 'dashed' } }
        },
        yAxis: {
          type: 'category',
          data: names,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: COLOR.deep, fontSize: 12 }
        },
        series: [{
          type: 'bar',
          data: vals,
          barWidth: '52%',
          itemStyle: {
            borderRadius: [0, 4, 4, 0],
            color: function (p) {
              var t = Math.max(0, Math.min(1, p.value / 18));
              return 'rgba(65,127,138,' + (0.35 + t * 0.6).toFixed(2) + ')';
            }
          },
          label: { show: true, position: 'right', color: COLOR.deep, fontSize: 11, formatter: '{c}%' }
        }]
      });
      window.addEventListener('resize', function () { chart.resize(); });
    } else {
      $('chartIndustry').hidden = true;
      var fb = $('fallbackIndustry');
      fb.hidden = false;
      fb.innerHTML = '<table><tbody>' + items.map(function (i) {
        return '<tr><td>' + esc(i.name) + '</td><td>' + fmt(i.growth) + '%</td></tr>';
      }).join('') + '</tbody></table>';
    }

    var top = items[0];
    $('industryNotes').innerHTML =
      '<h3 class="card-title">怎么读这张图</h3>' +
      '<p class="inline-note">' + esc(top.name) + ' 以 ' + fmt(top.growth) + '% 的同比增速居首，' +
      '说明该领域当期产出扩张最快，通常对应更强的用人需求；排名靠后的领域扩张偏弱。</p>' +
      '<p class="inline-note">注意：这是<b>产出端</b>的景气代理指标，不是招聘岗位数。岗位级数据请见下方「招聘需求层」。</p>' +
      '<p class="inline-note">数据期次：' + esc(ind.period || '—') + '。</p>';
  }

  /* ---------------- 渲染：指标明细 ---------------- */
  function renderMetrics() {
    var latest = (state.data.national && state.data.national.latest) || null;
    var tbody = document.querySelector('#metricTable tbody');
    if (!latest) { tbody.innerHTML = '<tr><td colspan="3">暂无数据</td></tr>'; return; }

    var rows = [
      ['全国城镇调查失业率（当期）', fmt(latest.unemployment) + '%', '月度，城镇常住人口抽样调查'],
      ['全国城镇调查失业率（累计均值）', fmt(latest.unemploymentYTD) + '%', '年初至今各月平均'],
      ['31 个大城市城镇调查失业率', fmt(latest.bigCityUnemployment) + '%', '直辖市、省会及计划单列市等 31 城'],
      ['较上月变动', (latest.unemploymentMoM == null ? '—' : sign(latest.unemploymentMoM) + ' 个百分点'), '百分点'],
      ['城镇新增就业', latest.newJobs == null ? '未在稿件中给出' : fmt(latest.newJobs, 1) + ' 万人', '累计口径，部分月份稿件不列'],
      ['规模以上工业增加值', fmt(latest.industrialValueAdded) + '%', '同比'],
      ['服务业生产指数', fmt(latest.serviceIndex) + '%', '同比'],
      ['社会消费品零售总额', fmt(latest.retailSales) + '%', '同比'],
      ['固定资产投资（不含农户）', fmt(latest.fixedInvestment) + '%', '同比，累计'],
      ['其中：制造业投资', fmt(latest.manufacturingInvestment) + '%', '同比，累计'],
      ['其中：基础设施投资', fmt(latest.infraInvestment) + '%', '同比，累计']
    ];

    tbody.innerHTML = rows.map(function (r) {
      return '<tr><td>' + esc(r[0]) + '</td><td class="num">' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>';
    }).join('') +
      '<tr><td>原文核对</td><td colspan="2"><a href="' + esc(latest.url) + '" target="_blank" rel="noopener">' +
      esc(latest.title) + ' ↗</a></td></tr>';
  }

  /* ---------------- 渲染：长三角 / 安徽 ---------------- */
  function renderRegions() {
    var r = state.data.regions || {};
    function list(id, arr, emptyText) {
      var el = $(id);
      if (!arr || !arr.length) { el.innerHTML = '<li class="empty">' + emptyText + '</li>'; return; }
      el.innerHTML = arr.map(function (n) {
        return '<li><span class="date">' + esc(n.date || '') + '</span>' +
          '<a href="' + esc(n.url) + '" target="_blank" rel="noopener">' + esc(n.title) + ' ↗</a></li>';
      }).join('');
    }
    list('yangtzeList', r.yangtze, '近期没有长三角专题稿件');
    list('briefList', r.briefs, '近期没有就业/工资相关稿件');

    $('regionNote').innerHTML =
      '<h3 class="card-title">关于省级、城市级数据</h3>' +
      '<p class="inline-note">国家统计局新闻发布只到全国与 31 个大城市口径；安徽省统计局的栏目页是脚本渲染，服务端抓不到稳定数据，' +
      '地方统计口径又存在口径不统一的问题，所以本看板<b>没有</b>编造城市级岗位数。</p>' +
      '<p class="inline-note">如果你需要城市级需求，两条可行路径：① 在 <span class="mono">collector/collect.mjs</span> 里为目标站点加一个 adapter（模板已留好）；' +
      '② 直接接你已有的第三方招聘数据 API，配置 <span class="mono">JOB_SOURCE_URL</span> 即可点亮下面的招聘需求层。</p>';
  }

  /* ---------------- 渲染：招聘需求层 ---------------- */
  function bars(list, max) {
    if (!list || !list.length) return '<p class="empty">暂无数据</p>';
    var m = max || Math.max.apply(null, list.map(function (x) { return x.count; }));
    return '<ul class="bars">' + list.slice(0, 8).map(function (x) {
      var w = Math.max(4, Math.round((x.count / m) * 100));
      return '<li><span class="bar-label" title="' + esc(x.name) + '">' + esc(x.name) + '</span>' +
        '<span class="bar-track"><span class="bar-fill" style="width:' + w + '%"></span></span>' +
        '<span class="bar-val">' + x.count + '</span></li>';
    }).join('') + '</ul>';
  }

  function renderJobs() {
    var demand = state.data.demand;
    var src = (state.data.sources || []).filter(function (s) { return s.id === 'jobs'; })[0] || {};
    var panel = $('jobsPanel');

    if (!demand) {
      panel.innerHTML =
        '<div class="card pad jobs-state">' +
        '<div>' +
        '<span class="badge ' + esc(src.status || 'not_configured') + '">' +
        (src.status === 'error' ? '接口异常' : '未接入') + '</span>' +
        '<h3 class="card-title" style="margin-top:10px">岗位级数据未接入，本页不会显示任何模拟岗位</h3>' +
        '<p class="inline-note">' + esc(src.notes || '') + '</p>' +
        '<p class="inline-note">BOSS直聘、智联招聘、猎聘、51job 都没有公开数据接口，取数依赖签名参数与风控校验，' +
        '服务端直连拿不到干净结果。与其放假的岗位数，不如把接入位留清楚。</p>' +
        '</div>' +
        '<div class="card pad" style="box-shadow:none;background:#fafcfc">' +
        '<h3 class="card-title">接入方式</h3>' +
        '<ol class="steps">' +
        '<li>准备一个返回岗位数组的接口（自建代理 / 第三方数据 API / 本地导出服务）。</li>' +
        '<li>在仓库 <span class="mono">Settings → Secrets → Actions</span> 里新增 <span class="mono">JOB_SOURCE_URL</span>。</li>' +
        '<li>数据格式：<span class="mono">[{"title","city","salary","industry","company"}]</span>。</li>' +
        '<li>下一次定时任务执行后，这里会自动出现城市分布、行业分布、岗位排行与薪资中位数。</li>' +
        '</ol>' +
        '</div></div>';
      return;
    }

    panel.innerHTML =
      '<div class="card pad" style="margin-bottom:14px">' +
      '<span class="badge ok">已接入</span> ' +
      '<span class="inline-note">样本 ' + demand.sampleSize + ' 条岗位 · 薪资中位数 ' +
      (demand.salaryMedianK ? demand.salaryMedianK + 'K/月' : '—') + ' · 更新于 ' + fmtDate(demand.updatedAt) + '</span>' +
      '</div>' +
      '<div class="demand-cols">' +
      '<div class="card"><h3 class="card-title">城市需求分布</h3>' + bars(demand.byCity) + '</div>' +
      '<div class="card"><h3 class="card-title">行业需求分布</h3>' + bars(demand.byIndustry) + '</div>' +
      '<div class="card"><h3 class="card-title">岗位需求排行</h3>' + bars(demand.byTitle) + '</div>' +
      '</div>';
  }

  /* ---------------- 渲染：数据源 ---------------- */
  function renderSources() {
    var list = state.data.sources || [];
    var tbody = document.querySelector('#sourceTable tbody');
    var label = { ok: '正常', degraded: '降级', error: '异常', not_configured: '未接入' };
    tbody.innerHTML = list.map(function (s) {
      return '<tr>' +
        '<td>' + esc(s.name) + '</td>' +
        '<td><span class="badge ' + esc(s.status) + '">' + esc(label[s.status] || s.status) + '</span></td>' +
        '<td>' + esc(s.cadence || '—') + '</td>' +
        '<td>' + esc(s.notes || '') + (s.error ? '<br><span class="inline-note">错误：' + esc(s.error) + '</span>' : '') + '</td>' +
        '</tr>';
    }).join('');
  }

  /* ---------------- 主渲染 ---------------- */
  function renderAll() {
    renderStatus();
    renderKpi();
    renderTrend();
    renderIndustry();
    renderMetrics();
    renderRegions();
    renderJobs();
    renderSources();
  }

  function refresh() {
    return loadData().then(function (d) {
      state.data = d;
      state.lastFetch = Date.now();
      renderAll();
    }).catch(function (e) {
      var box = $('freshText');
      if (box) box.textContent = '数据读取失败：' + e.message;
    });
  }

  function boot() {
    loadECharts().then(function (ec) {
      state.echarts = ec;
      return refresh();
    });
    setInterval(refresh, REFRESH_MS);
    setInterval(function () {
      if (state.data) renderStatus();
    }, 30 * 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
