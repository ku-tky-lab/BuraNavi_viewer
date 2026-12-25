/**
 * BuraNavi Viewer v0.6.0 エントリポイント。
 * ページ切替（ルート再生 ⇄ 全行程解析）、GPX読込・Blob URLライフサイクル管理、テーマ切替を統括する。
 */

import { parseViewerGpxDocument } from "./core/gpxParser.js";
import { AnalyticsController } from "./ui/analyticsView.js";
import { ReplayController } from "./ui/replayView.js";

let currentGpxData = null;

const elDropOverlay = document.getElementById("drop-overlay");
const elErrorBanner = document.getElementById("error-banner");
const elRouteTitle = document.getElementById("route-title");
const elModal = document.getElementById("photo-modal");
const elModalImg = document.getElementById("modal-img");
const elModalCaption = document.getElementById("modal-caption");

function openPhotoModal(url, caption) {
  elModalImg.src = url;
  elModalCaption.textContent = caption || "";
  elModal.classList.remove("hidden");
}

function closePhotoModal() {
  elModal.classList.add("hidden");
  elModalImg.src = "";
}

document.getElementById("modal-close").addEventListener("click", closePhotoModal);
document.getElementById("modal-backdrop").addEventListener("click", closePhotoModal);

// 起動時 使い方ガイドモーダル制御
const elHelpModal = document.getElementById("help-modal");
function openHelpModal() {
  elHelpModal.classList.remove("hidden");
}
function closeHelpModal() {
  elHelpModal.classList.add("hidden");
}
document.getElementById("btn-help").addEventListener("click", openHelpModal);
document.getElementById("help-close").addEventListener("click", closeHelpModal);
document.getElementById("help-backdrop").addEventListener("click", closeHelpModal);
document.getElementById("help-start-btn").addEventListener("click", closeHelpModal);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closePhotoModal();
    closeHelpModal();
  }
});

const replayCtrl = new ReplayController(openPhotoModal);
const analyticsCtrl = new AnalyticsController(openPhotoModal);

// ページ切替（ルート再生 ⇄ 全行程解析）
const navBtns = document.querySelectorAll(".nav-btn");
function switchPage(pageName) {
  for (const btn of navBtns) {
    btn.classList.toggle("active", btn.dataset.page === pageName);
  }
  document.getElementById("page-replay").classList.toggle("active", pageName === "replay");
  document.getElementById("page-analytics").classList.toggle("active", pageName === "analytics");

  if (pageName === "replay") {
    replayCtrl.resizeMap();
  } else {
    analyticsCtrl.redrawChart();
  }
}

for (const btn of navBtns) {
  btn.addEventListener("click", () => switchPage(btn.dataset.page));
}

// テーマ切替
document.getElementById("theme-toggle").addEventListener("click", () => {
  const html = document.documentElement;
  const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
  html.setAttribute("data-theme", next);
});

// 旧 Blob URL の解放
function revokeOldPhotos(gpxData) {
  if (!gpxData || !gpxData.photos) return;
  for (const ph of gpxData.photos) {
    if (ph.url && ph.url.startsWith("blob:")) {
      URL.revokeObjectURL(ph.url);
    }
  }
}

// GPX ファイル読込処理
async function handleGpxFile(file) {
  if (!file) return;
  elErrorBanner.classList.add("hidden");
  try {
    const text = await file.text();
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(text, "application/xml");
    const parsed = parseViewerGpxDocument(xmlDoc, file.name);

    revokeOldPhotos(currentGpxData);
    currentGpxData = parsed;

    elRouteTitle.textContent = `${parsed.routeName}（写真 ${parsed.photos.length}枚 / メモ ${parsed.waypoints.length}件）`;
    elDropOverlay.classList.add("hidden");

    replayCtrl.loadData(parsed);
    analyticsCtrl.loadData(parsed);
  } catch (err) {
    elErrorBanner.textContent = err instanceof Error ? err.message : "GPXの読み込みに失敗しました。";
    elErrorBanner.classList.remove("hidden");
  }
}

document.getElementById("gpx-file-input").addEventListener("change", (e) => {
  handleGpxFile(e.target.files?.[0]);
});
document.getElementById("gpx-file-input-hero").addEventListener("change", (e) => {
  handleGpxFile(e.target.files?.[0]);
});

// ウィンドウ全体へのドラッグ＆ドロップ対応
window.addEventListener("dragover", (e) => {
  e.preventDefault();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) handleGpxFile(file);
});
