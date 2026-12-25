/**
 * BuraNavi Viewer v0.6.0 エントリポイント。
 * ページ切替（ルート再生 ⇄ 全行程解析）、GPX読込・Blob URLライフサイクル管理、テーマ切替を統括する。
 */

import { parseViewerGpxDocument } from "./core/gpxParser.js";
import { createFileReloadResetPlan, OPENING_VIDEO_PATH } from "./core/viewerState.js";
import { AnalyticsController } from "./ui/analyticsView.js";
import { ReplayController } from "./ui/replayView.js";

const OPENING_FADEOUT_LEAD_SEC = 0.45;
const OPENING_FADEOUT_MS = 1100;

let currentGpxData = null;
let openingClosing = false;
let openingFinished = false;
let openingFadeTimerId = null;

const elOpeningOverlay = document.getElementById("opening-overlay");
const elOpeningVideo = document.getElementById("opening-video");
const elOpeningSkipBtn = document.getElementById("opening-skip-btn");
const elDropOverlay = document.getElementById("drop-overlay");
const elErrorBanner = document.getElementById("error-banner");
const elRouteTitle = document.getElementById("route-title");
const elModal = document.getElementById("photo-modal");
const elModalImg = document.getElementById("modal-img");
const elModalCaption = document.getElementById("modal-caption");

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function revealOpeningVideo() {
  if (openingClosing || openingFinished || !elOpeningVideo) return;
  elOpeningVideo.classList.add("is-ready");
}

function finalizeOpening({ showDropOverlay = true } = {}) {
  if (openingFinished) return;
  openingFinished = true;
  openingClosing = false;
  if (openingFadeTimerId !== null) {
    window.clearTimeout(openingFadeTimerId);
    openingFadeTimerId = null;
  }
  if (elOpeningVideo) {
    elOpeningVideo.classList.remove("is-ready");
    try {
      elOpeningVideo.pause();
      elOpeningVideo.removeAttribute("src");
      elOpeningVideo.load();
    } catch {
      // 未対応環境・テスト環境のメディアリセット失敗は無視
    }
  }
  elOpeningOverlay?.classList.remove("is-fading-out");
  elOpeningOverlay?.classList.add("hidden");
  elDropOverlay?.classList.remove("is-revealing");
  if (showDropOverlay && !currentGpxData) {
    elDropOverlay?.classList.remove("hidden");
  }
}

function finishOpening({ showDropOverlay = true, animate = false } = {}) {
  if (openingFinished) return;
  const canAnimate =
    animate &&
    !prefersReducedMotion() &&
    Boolean(elOpeningOverlay) &&
    Boolean(elOpeningVideo?.classList.contains("is-ready"));
  if (!canAnimate) {
    finalizeOpening({ showDropOverlay });
    return;
  }
  if (openingClosing) return;
  openingClosing = true;
  if (showDropOverlay && !currentGpxData) {
    elDropOverlay?.classList.remove("hidden");
    elDropOverlay?.classList.add("is-revealing");
  }
  elOpeningOverlay.classList.add("is-fading-out");
  openingFadeTimerId = window.setTimeout(() => finalizeOpening({ showDropOverlay }), OPENING_FADEOUT_MS);
}

function startOpeningVideo() {
  if (!elOpeningOverlay || !elOpeningVideo) {
    finishOpening();
    return;
  }
  // 実フレームが描画可能になるまで動画要素を不可視のまま待機させる
  if (typeof elOpeningVideo.requestVideoFrameCallback === "function") {
    elOpeningVideo.requestVideoFrameCallback(() => revealOpeningVideo());
    const onTimeUpdateFallback = () => {
      if (elOpeningVideo.currentTime > 0 && elOpeningVideo.videoWidth > 0) {
        revealOpeningVideo();
        elOpeningVideo.removeEventListener("timeupdate", onTimeUpdateFallback);
      }
    };
    elOpeningVideo.addEventListener("timeupdate", onTimeUpdateFallback);
  } else {
    const onFrameReady = () => {
      if (elOpeningVideo.readyState >= 2 && elOpeningVideo.videoWidth > 0) {
        revealOpeningVideo();
        elOpeningVideo.removeEventListener("playing", onFrameReady);
        elOpeningVideo.removeEventListener("loadeddata", onFrameReady);
      }
    };
    elOpeningVideo.addEventListener("playing", onFrameReady);
    elOpeningVideo.addEventListener("loadeddata", onFrameReady);
  }
  // 自然終了の少し手前からクロスディゾルブを開始して溶けるように遷移する
  const onTimeUpdateFadeLead = () => {
    if (openingClosing || openingFinished) {
      elOpeningVideo.removeEventListener("timeupdate", onTimeUpdateFadeLead);
      return;
    }
    const duration = elOpeningVideo.duration;
    if (
      Number.isFinite(duration) &&
      duration >= 1.5 &&
      elOpeningVideo.currentTime >= duration - OPENING_FADEOUT_LEAD_SEC
    ) {
      elOpeningVideo.removeEventListener("timeupdate", onTimeUpdateFadeLead);
      finishOpening({ showDropOverlay: true, animate: true });
    }
  };
  elOpeningVideo.addEventListener("timeupdate", onTimeUpdateFadeLead);
  // 404 レースコンディション防止のため、イベントリスナー登録後に src を代入する
  elOpeningVideo.addEventListener("ended", () => finishOpening({ showDropOverlay: true, animate: true }), { once: true });
  elOpeningVideo.addEventListener("error", () => finishOpening(), { once: true });
  elOpeningVideo.src = OPENING_VIDEO_PATH;
  elOpeningVideo.load();
  const playPromise = elOpeningVideo.play();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise.catch(() => finishOpening());
  }
}

elOpeningSkipBtn?.addEventListener("click", () => finishOpening());
startOpeningVideo();

function openPhotoModal(url, caption) {
  if (!elModal || !elModalImg || !elModalCaption) return;
  elModalImg.src = url;
  elModalCaption.textContent = caption || "";
  elModal.classList.remove("hidden");
}

function closePhotoModal() {
  elModal?.classList.add("hidden");
  if (elModalImg) elModalImg.src = "";
}

document.getElementById("modal-close")?.addEventListener("click", closePhotoModal);
document.getElementById("modal-backdrop")?.addEventListener("click", closePhotoModal);

// 使い方ガイドモーダル制御
const elHelpModal = document.getElementById("help-modal");
function openHelpModal() {
  elHelpModal?.classList.remove("hidden");
}
function closeHelpModal() {
  elHelpModal?.classList.add("hidden");
}
document.getElementById("btn-help")?.addEventListener("click", openHelpModal);
document.getElementById("help-close")?.addEventListener("click", closeHelpModal);
document.getElementById("help-backdrop")?.addEventListener("click", closeHelpModal);
document.getElementById("help-start-btn")?.addEventListener("click", closeHelpModal);

const replayCtrl = new ReplayController(openPhotoModal);
const analyticsCtrl = new AnalyticsController(openPhotoModal);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!openingFinished) {
      finishOpening();
    }
    closePhotoModal();
    closeHelpModal();
    analyticsCtrl.closeInfoModal();
  }
});

// ページ切替（ルート再生 ⇄ 全行程解析）
const navBtns = document.querySelectorAll(".nav-btn");
function switchPage(pageName) {
  for (const btn of navBtns) {
    const isActive = btn.dataset.page === pageName;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  }
  document.getElementById("page-replay")?.classList.toggle("active", pageName === "replay");
  document.getElementById("page-analytics")?.classList.toggle("active", pageName === "analytics");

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
document.getElementById("theme-toggle")?.addEventListener("click", () => {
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
  elErrorBanner?.classList.add("hidden");
  try {
    const text = await file.text();
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(text, "application/xml");
    const parsed = parseViewerGpxDocument(xmlDoc, file.name);

    const plan = createFileReloadResetPlan({
      basemap: document.getElementById("basemap-select")?.value,
      playbackSpeed: Number.parseInt(document.getElementById("speed-select")?.value || "", 10) || undefined,
      weightKg: Number.parseFloat(document.getElementById("weight-input")?.value || "") || undefined,
      theme: document.documentElement.getAttribute("data-theme") || undefined,
    });

    // 1. 旧 Blob URL を解放して新データを保持
    revokeOldPhotos(currentGpxData);
    currentGpxData = parsed;

    // 2. 開いているモーダルを閉じる
    if (plan.reset.closeModals) {
      closePhotoModal();
      closeHelpModal();
      analyticsCtrl.closeInfoModal();
    }

    // 3. 再生ビュー状態をリセット（地図タイルと再生速度は維持）
    replayCtrl.resetForNewFile(plan.reset);

    // 4. loadData の fitBounds 前にルート再生ページへ戻して地図コンテナを可視化
    switchPage(plan.reset.activePage);

    // 5. タイトル・オーバーレイ表示を更新
    if (elRouteTitle) {
      elRouteTitle.textContent = `${parsed.routeName}（写真 ${parsed.photos.length}枚 / メモ ${parsed.waypoints.length}件）`;
    }
    elDropOverlay?.classList.add("hidden");
    if (!openingFinished) finishOpening({ showDropOverlay: false });

    // 6. 各ビューへデータを読み込み
    replayCtrl.loadData(parsed);
    analyticsCtrl.loadData(parsed);
  } catch (err) {
    if (elErrorBanner) {
      elErrorBanner.textContent = err instanceof Error ? err.message : "GPXの読み込みに失敗しました。";
      elErrorBanner.classList.remove("hidden");
    }
    // オープニング動画表示中に無効ファイルを渡された場合もエラーバナー付きドロップ画面を表示する
    if (!openingFinished) {
      finishOpening({ showDropOverlay: true });
    } else if (!currentGpxData) {
      elDropOverlay?.classList.remove("hidden");
    }
  } finally {
    const elInput = document.getElementById("gpx-file-input");
    const elInputHero = document.getElementById("gpx-file-input-hero");
    if (elInput) elInput.value = "";
    if (elInputHero) elInputHero.value = "";
  }
}

document.getElementById("gpx-file-input")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!openingFinished) finishOpening({ showDropOverlay: false });
  handleGpxFile(file);
});
document.getElementById("gpx-file-input-hero")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!openingFinished) finishOpening({ showDropOverlay: false });
  handleGpxFile(file);
});

// ウィンドウ全体へのドラッグ＆ドロップ対応
window.addEventListener("dragover", (e) => {
  e.preventDefault();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!openingFinished) finishOpening({ showDropOverlay: false });
  handleGpxFile(file);
});
