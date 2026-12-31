/* 实时更新守护
 * 作用：页面打开后每 60 秒探测一次 data/latest.json 的 generatedAt，
 *       一旦发现 GitHub Actions 提交了新快照，立刻自动重载页面；
 *       file:// 本地打开时 fetch 被拦，自动降级为「本地快照模式」并说明原因。
 */
(function () {
  'use strict';

  var POLL_MS = 60 * 1000;
  var baseline = null;
  var lastOk = null;
  var failures = 0;
  var elText = null;

  function mount() {
    var box = document.getElementById('statusBox');
    if (!box || document.getElementById('liveLine')) return;
    var line = document.createElement('div');
    line.className = 'status-line muted';
    line.id = 'liveLine';
    line.innerHTML =
      '<span id="liveText">实时监控启动…</span>' +
      '<a href="#" id="liveReload" title="立即重新拉取并刷新页面"' +
      ' style="margin-left:8px;color:#417f8a;text-decoration:none;border-bottom:1px dotted #6da097">手动刷新</a>';
    box.appendChild(line);
    elText = document.getElementById('liveText');
    var btn = document.getElementById('liveReload');
    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        setText('正在刷新…');
        location.reload();
      });
    }
  }

  function setText(t) {
    if (elText) elText.textContent = t;
  }

  function stamp() {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function check() {
    if (document.hidden) return;
    fetch('data/latest.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (d) {
        failures = 0;
        lastOk = stamp();
        var g = d.generatedAt;
        if (!baseline) {
          baseline = g;
          setText('实时监控中 · 每 60 秒探测');
          return;
        }
        if (g !== baseline) {
          setText('发现新数据，正在刷新…');
          setTimeout(function () { location.reload(); }, 800);
          return;
        }
        setText('实时监控中 · 最近探测 ' + lastOk);
      })
      .catch(function () {
        failures++;
        if (failures === 1) {
          setText('本地快照模式（file:// 下无法自动拉取，重跑采集器后手动刷新）');
        }
      });
  }

  function boot() {
    mount();
    check();
    setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) check();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
