/* global Chart */

const STORAGE_KEYS = {
  currentSolves: "cubeTimer.currentSolves.v1",
  dailySummaries: "cubeTimer.dailySummaries.v1",
};

const MAX_SOLVES = 10;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function formatSeconds(sec) {
  if (sec == null || Number.isNaN(sec)) return "—";
  return sec.toFixed(3);
}

function msToSec(ms) {
  return ms / 1000;
}

function safeParseJson(s, fallback) {
  try {
    if (s == null) return fallback;
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}

function loadCurrentSolves() {
  const raw = localStorage.getItem(STORAGE_KEYS.currentSolves);
  const arr = safeParseJson(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x) => typeof x === "number" && Number.isFinite(x) && x > 0)
    .slice(0, MAX_SOLVES);
}

function saveCurrentSolves(arr) {
  localStorage.setItem(STORAGE_KEYS.currentSolves, JSON.stringify(arr.slice(0, MAX_SOLVES)));
}

function loadDailySummaries() {
  const raw = localStorage.getItem(STORAGE_KEYS.dailySummaries);
  const obj = safeParseJson(raw, {});
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  return obj;
}

function saveDailySummaries(obj) {
  localStorage.setItem(STORAGE_KEYS.dailySummaries, JSON.stringify(obj));
}

function computeStats(solvesMs) {
  const bestMs = solvesMs.length ? Math.min(...solvesMs) : null;
  const first5 = solvesMs.slice(0, 5);
  const last5 = solvesMs.slice(5, 10);

  const avg = (xs) => {
    if (xs.length === 0) return null;
    const sum = xs.reduce((a, b) => a + b, 0);
    return sum / xs.length;
  };

  return {
    bestMs,
    first5AvgMs: first5.length === 5 ? avg(first5) : null,
    last5AvgMs: last5.length === 5 ? avg(last5) : null,
  };
}

function roundMs(ms) {
  return Math.round(ms);
}

function toSummaryFromSolves(solvesMs, d = new Date()) {
  const stats = computeStats(solvesMs);
  if (stats.first5AvgMs == null || stats.last5AvgMs == null || stats.bestMs == null) return null;
  return {
    date: dateKey(d),
    first5AvgMs: roundMs(stats.first5AvgMs),
    last5AvgMs: roundMs(stats.last5AvgMs),
    bestMs: roundMs(stats.bestMs),
    createdAt: new Date().toISOString(),
  };
}

function groupByWeekStart(dailyArr) {
  const buckets = new Map();
  for (const s of dailyArr) {
    const d = startOfDay(new Date(s.date));
    if (Number.isNaN(d.getTime())) continue;
    const day = d.getDay(); // 0 Sun ... 6 Sat
    const delta = day === 0 ? -6 : 1 - day; // move to Monday
    d.setDate(d.getDate() + delta);
    const k = dateKey(d);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }

  const out = [];
  for (const [weekKey, items] of buckets.entries()) {
    const avg = (getter) => Math.round(items.reduce((a, x) => a + getter(x), 0) / items.length);
    out.push({
      key: weekKey,
      count: items.length,
      first5AvgMs: avg((x) => x.first5AvgMs),
      last5AvgMs: avg((x) => x.last5AvgMs),
      bestMs: Math.min(...items.map((x) => x.bestMs)),
    });
  }
  out.sort((a, b) => a.key.localeCompare(b.key));
  return out;
}

function groupByMonth(dailyArr) {
  const buckets = new Map();
  for (const s of dailyArr) {
    const k = String(s.date).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(k)) continue;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  const out = [];
  for (const [monthKey, items] of buckets.entries()) {
    const avg = (getter) => Math.round(items.reduce((a, x) => a + getter(x), 0) / items.length);
    out.push({
      key: monthKey,
      count: items.length,
      first5AvgMs: avg((x) => x.first5AvgMs),
      last5AvgMs: avg((x) => x.last5AvgMs),
      bestMs: Math.min(...items.map((x) => x.bestMs)),
    });
  }
  out.sort((a, b) => a.key.localeCompare(b.key));
  return out;
}

const elTimerLabel = document.getElementById("timerLabel");
const elTimerValue = document.getElementById("timerValue");
const elSolvesList = document.getElementById("solvesList");
const elSolvesCount = document.getElementById("solvesCount");
const elFirst5 = document.getElementById("statFirst5");
const elLast5 = document.getElementById("statLast5");
const elBest = document.getElementById("statBest");
const btnSaveDay = document.getElementById("btnSaveDay");
const btnResetDay = document.getElementById("btnResetDay");
const btnExport = document.getElementById("btnExport");
const btnImport = document.getElementById("btnImport");
const btnClearAll = document.getElementById("btnClearAll");
const fileInput = document.getElementById("fileInput");

let solvesMs = loadCurrentSolves();
let running = false;
let startPerf = 0;
let rafId = 0;

let chartRange = "day";
let chart = null;

function setTimerLabel(text) {
  elTimerLabel.textContent = text;
}

function setTimerValueMs(ms) {
  elTimerValue.textContent = formatSeconds(msToSec(ms));
}

function renderSolves() {
  elSolvesCount.textContent = `${solvesMs.length} / ${MAX_SOLVES}`;
  elSolvesList.innerHTML = "";
  solvesMs.forEach((ms, idx) => {
    const li = document.createElement("li");
    li.className = "solve-item";

    const left = document.createElement("div");
    left.className = "solve-left";
    const idxSpan = document.createElement("div");
    idxSpan.className = "solve-idx";
    idxSpan.textContent = String(idx + 1);
    const timeSpan = document.createElement("div");
    timeSpan.className = "solve-time";
    timeSpan.textContent = formatSeconds(msToSec(ms));
    left.appendChild(idxSpan);
    left.appendChild(timeSpan);

    const msSpan = document.createElement("div");
    msSpan.className = "solve-ms";
    msSpan.textContent = `${Math.round(ms)} ms`;

    li.appendChild(left);
    li.appendChild(msSpan);
    elSolvesList.appendChild(li);
  });
}

function renderStats() {
  const stats = computeStats(solvesMs);
  elFirst5.textContent = stats.first5AvgMs == null ? "—" : formatSeconds(msToSec(stats.first5AvgMs));
  elLast5.textContent = stats.last5AvgMs == null ? "—" : formatSeconds(msToSec(stats.last5AvgMs));
  elBest.textContent = stats.bestMs == null ? "—" : formatSeconds(msToSec(stats.bestMs));
}

function persistSolves() {
  saveCurrentSolves(solvesMs);
}

function tick() {
  if (!running) return;
  const now = performance.now();
  const ms = Math.max(0, now - startPerf);
  setTimerValueMs(ms);
  rafId = requestAnimationFrame(tick);
}

function startTimer() {
  if (running) return;
  if (solvesMs.length >= MAX_SOLVES) return;
  running = true;
  startPerf = performance.now();
  setTimerLabel("计时中…");
  rafId = requestAnimationFrame(tick);
}

function stopTimer() {
  if (!running) return;
  running = false;
  cancelAnimationFrame(rafId);
  const end = performance.now();
  const ms = Math.max(0, end - startPerf);
  setTimerLabel("已记录");
  setTimerValueMs(ms);
  addSolve(ms);
}

function cancelTimer() {
  if (!running) return;
  running = false;
  cancelAnimationFrame(rafId);
  setTimerLabel("已取消");
  setTimerValueMs(0);
}

function addSolve(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return;
  if (solvesMs.length >= MAX_SOLVES) return;
  solvesMs.push(ms);
  persistSolves();
  renderSolves();
  renderStats();
  if (solvesMs.length >= MAX_SOLVES) setTimerLabel("今日10次已满");
}

function popSolve() {
  if (running) return;
  if (solvesMs.length === 0) return;
  solvesMs.pop();
  persistSolves();
  renderSolves();
  renderStats();
  setTimerLabel("已删除最近一次");
}

function resetDaySolves() {
  if (running) return;
  solvesMs = [];
  persistSolves();
  renderSolves();
  renderStats();
  setTimerLabel("已清空今日");
  setTimerValueMs(0);
}

function saveTodaySummary() {
  const summary = toSummaryFromSolves(solvesMs, new Date());
  if (!summary) {
    alert("需要先计满 10 次（才能得到前5/后5平均与最快）。");
    return;
  }
  const daily = loadDailySummaries();
  daily[summary.date] = summary;
  saveDailySummaries(daily);
  renderChart();
  alert(
    `已保存 ${summary.date}：Ao5=${formatSeconds(msToSec(summary.first5AvgMs))}，后5=${formatSeconds(msToSec(summary.last5AvgMs))}，最快=${formatSeconds(msToSec(summary.bestMs))}`,
  );
}

function getDailyArraySorted() {
  const daily = loadDailySummaries();
  const arr = Object.values(daily)
    .filter((x) => x && typeof x === "object")
    .filter((x) => typeof x.date === "string")
    .filter((x) => typeof x.first5AvgMs === "number" && typeof x.last5AvgMs === "number" && typeof x.bestMs === "number");
  arr.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return arr;
}

function takeTail(arr, n) {
  return arr.slice(Math.max(0, arr.length - n));
}

function buildSeriesForRange(range) {
  const dailyArr = getDailyArraySorted();
  if (range === "day") {
    const tail = takeTail(dailyArr, 30);
    return {
      labels: tail.map((x) => x.date.slice(5)),
      first5: tail.map((x) => msToSec(x.first5AvgMs)),
      last5: tail.map((x) => msToSec(x.last5AvgMs)),
      best: tail.map((x) => msToSec(x.bestMs)),
      title: "日（最近30天）",
    };
  }

  if (range === "week") {
    const weekly = groupByWeekStart(dailyArr);
    const tail = takeTail(weekly, 12);
    return {
      labels: tail.map((x) => x.key.slice(5)),
      first5: tail.map((x) => msToSec(x.first5AvgMs)),
      last5: tail.map((x) => msToSec(x.last5AvgMs)),
      best: tail.map((x) => msToSec(x.bestMs)),
      title: "周（最近12周）",
    };
  }

  const monthly = groupByMonth(dailyArr);
  const tail = takeTail(monthly, 12);
  return {
    labels: tail.map((x) => x.key),
    first5: tail.map((x) => msToSec(x.first5AvgMs)),
    last5: tail.map((x) => msToSec(x.last5AvgMs)),
    best: tail.map((x) => msToSec(x.bestMs)),
    title: "月（最近12个月）",
  };
}

function ensureChart() {
  const ctx = document.getElementById("trendChart");
  if (!ctx) return null;
  if (chart) return chart;

  chart = new Chart(ctx, {
    type: "line",
    data: { labels: [], datasets: [] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { labels: { color: "rgba(255,255,255,0.85)" } },
        title: { display: true, text: "", color: "rgba(255,255,255,0.9)", font: { weight: "700", size: 14 } },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(3)}s` } },
      },
      scales: {
        x: { ticks: { color: "rgba(255,255,255,0.6)" }, grid: { color: "rgba(255,255,255,0.08)" } },
        y: {
          ticks: { color: "rgba(255,255,255,0.6)" },
          grid: { color: "rgba(255,255,255,0.08)" },
          title: { display: true, text: "秒 (s)", color: "rgba(255,255,255,0.62)" },
        },
      },
    },
  });
  return chart;
}

function renderChart() {
  const ch = ensureChart();
  if (!ch) return;
  const series = buildSeriesForRange(chartRange);
  ch.data.labels = series.labels;
  ch.data.datasets = [
    { label: "Ao5（前5平均）", data: series.first5, borderColor: "rgba(124,92,255,0.95)", backgroundColor: "rgba(124,92,255,0.18)", tension: 0.25, pointRadius: 2.5 },
    { label: "后5平均", data: series.last5, borderColor: "rgba(45,212,191,0.95)", backgroundColor: "rgba(45,212,191,0.14)", tension: 0.25, pointRadius: 2.5 },
    { label: "最快", data: series.best, borderColor: "rgba(255,255,255,0.85)", backgroundColor: "rgba(255,255,255,0.10)", borderDash: [6, 6], tension: 0.25, pointRadius: 2.5 },
  ];
  ch.options.plugins.title.text = `趋势对比 · ${series.title}`;
  ch.update();
}

function setActiveTab(range) {
  chartRange = range;
  document.querySelectorAll(".tab").forEach((btn) => btn.classList.toggle("active", btn.dataset.range === range));
  renderChart();
}

function exportData() {
  const payload = { version: 1, exportedAt: new Date().toISOString(), currentSolvesMs: loadCurrentSolves(), dailySummaries: loadDailySummaries() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cube-timer-export-${dateKey(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importDataFromFile(file) {
  const text = await file.text();
  const obj = safeParseJson(text, null);
  if (!obj || typeof obj !== "object") return alert("文件不是有效的 JSON。");
  const daily = obj.dailySummaries;
  if (!daily || typeof daily !== "object" || Array.isArray(daily)) return alert("缺少 dailySummaries 字段。");

  const current = loadDailySummaries();
  for (const [k, v] of Object.entries(daily)) {
    if (!v || typeof v !== "object") continue;
    if (typeof v.date !== "string") continue;
    if (typeof v.first5AvgMs !== "number" || typeof v.last5AvgMs !== "number" || typeof v.bestMs !== "number") continue;
    current[k] = v;
  }
  saveDailySummaries(current);

  if (Array.isArray(obj.currentSolvesMs)) {
    const restored = obj.currentSolvesMs.filter((x) => typeof x === "number" && Number.isFinite(x) && x > 0).slice(0, MAX_SOLVES);
    solvesMs = restored;
    persistSolves();
    renderSolves();
    renderStats();
  }
  renderChart();
  alert("导入完成（已合并到本地历史）。");
}

function clearAllHistory() {
  if (!confirm("确定清空全部历史（包含每日保存的数据与今日10次）吗？此操作不可撤销。")) return;
  localStorage.removeItem(STORAGE_KEYS.currentSolves);
  localStorage.removeItem(STORAGE_KEYS.dailySummaries);
  solvesMs = [];
  renderSolves();
  renderStats();
  renderChart();
  setTimerLabel("已清空全部");
  setTimerValueMs(0);
}

document.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    if (running) stopTimer();
    else startTimer();
    return;
  }
  if (e.code === "Escape") {
    e.preventDefault();
    cancelTimer();
    return;
  }
  if (e.code === "Backspace") {
    e.preventDefault();
    popSolve();
  }
});

btnSaveDay.addEventListener("click", saveTodaySummary);
btnResetDay.addEventListener("click", () => {
  if (!confirm("确定清空今日已记录的次数吗？")) return;
  resetDaySolves();
});
document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => setActiveTab(btn.dataset.range)));

btnExport.addEventListener("click", exportData);
btnImport.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = "";
  if (!file) return;
  await importDataFromFile(file);
});
btnClearAll.addEventListener("click", clearAllHistory);

renderSolves();
renderStats();
renderChart();
setTimerLabel(solvesMs.length ? "已恢复上次记录" : "准备");

