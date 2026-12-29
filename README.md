# 中国就业市场需求雷达

官方统计驱动的国内就业景气看板。数据由 GitHub Actions 每天定时采集，写入 `data/latest.json`，页面自动读取并刷新，不需要任何后端服务器。

> 核心原则：**只展示抓得到、能核对的数据**。抓不到的就明说抓不到，不用模拟数据充数。

## 看什么

| 模块 | 内容 | 数据来源 |
| --- | --- | --- |
| 就业景气概览 | 全国城镇调查失业率、31 个大城市失业率、规上工业增加值、服务业生产指数、固定资产投资 | 国家统计局月度《国民经济运行情况》 |
| 失业率走势 | 近 24 期全国 vs 31 城双线趋势 | 同上，逐期回溯解析 |
| 行业景气排行 | 分行业增加值同比增速排序（制造业、高技术制造业、采矿业、电力等） | 同上 |
| 指标明细 | 11 项原文指标 + 原文链接可核对 | 同上 |
| 安徽及长三角专题 | 长三角指数类稿件、就业与工资类稿件 | 国家统计局「最新发布」 |
| 招聘需求层 | 城市/行业/岗位排行、薪资中位数 | **需接入 `JOB_SOURCE_URL` 后才有数据** |

## 目录

```
job-market-radar/
├── index.html                  # 页面
├── assets/style.css | app.js   # 样式与渲染逻辑（零构建，原生 JS）
├── data/latest.json            # 最新数据快照（采集器产出）
├── data/latest.js              # 同内容，供 file:// 本地直接打开时兜底
├── collector/collect.mjs       # 采集器（Node 18+，零依赖）
└── .github/workflows/collect.yml  # 每天 09:20（北京时间）自动采集并提交
```

## 本地看

- 直接双击 `index.html`：会读取 `data/latest.js` 里的快照渲染，图表库走 CDN。
- 想联动最新数据：`node collector/collect.mjs` 重新采集后再打开。
- 或者 `start.cmd` 双击启动（会调用默认浏览器打开）。

## 部署成在线站点（GitHub Pages）

1. 打开仓库 → **Settings → Pages**
2. Source 选 **Deploy from a branch**，分支 `main`，目录 `/ (root)`，保存
3. 等 1～2 分钟，访问 `https://chengzhi10086.github.io/job-market-radar/`

页面每 5 分钟重新读取一次 `data/latest.json`；Actions 提交新数据后，刷新即生效，无需重新部署。

## 让自动任务能提交数据

仓库 → **Settings → Actions → General → Workflow permissions**，选 **Read and write permissions** 并保存。否则 workflow 采集成功但推不上去。

想立刻跑一次：**Actions → 更新就业市场数据 → Run workflow**。

## 接入岗位级招聘数据（可选）

BOSS直聘 / 智联 / 猎聘 / 51job 都**没有公开接口**，且带签名参数与风控校验，服务端直连拿不到干净数据，这也是本项目的招聘层默认关闭的原因。

接入方式：

1. 准备一个返回岗位数组的地址（自建代理、第三方数据 API、或本地导出服务都行）：

```json
[{ "title": "给排水设计师", "city": "杭州", "salary": "10-15K", "industry": "建筑设计", "company": "XX设计院" }]
```

2. 仓库 → **Settings → Secrets and variables → Actions → New repository secret**
   - Name：`JOB_SOURCE_URL`
   - Value：上一步的接口地址
3. 跑一次 workflow，页面「招聘需求层」会自动出现城市分布、行业分布、岗位排行与薪资中位数。

也可以不用 GitHub，直接在本地 `set JOB_SOURCE_URL=...` 后再 `node collector/collect.mjs`。

## 数据口径说明

- 失业率为城镇常住人口抽样调查口径，季度/半年稿对应 3/6/9/12 月期次。
- 行业增速为增加值同比，是**产出端景气代理**，不等于招聘岗位数。
- 所有数值均可点开原稿核对；解析失败会保留上一份快照，并在「数据源健康状态」里标为降级。
- 本页不构成投资、求职或经营决策建议。
