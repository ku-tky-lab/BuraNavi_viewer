/**
 * ルート再生ページ（Replay View）コントローラ（SPEC-003, SPEC-004）。
 * MapLibre GL JS（OSM / 国土地理院タイル切替）、自動再生、写真瞬間表示、連動標高グラフを制御する。
 */

import { computeElevationGainLoss, STAIR_STEP_HEIGHT_M } from "../core/analytics.js";
import {
  DEFAULT_AUTO_PAUSE_PHOTO,
  DEFAULT_BASEMAP,
  DEFAULT_PHOTO_DWELL_SEC,
  DEFAULT_PHOTO_SCALE_INDEX,
  DEFAULT_PLAYBACK_SPEED,
} from "../core/viewerState.js";
import { drawElevationChart } from "./elevationChart.js";

const BASEMAPS = {
  gsi_std: {
    tiles: ["https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png"],
    attribution: "国土地理院 標準地図",
  },
  gsi_pale: {
    tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
    attribution: "国土地理院 淡色地図",
  },
  gsi_photo: {
    tiles: ["https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg"],
    attribution: "国土地理院 航空写真",
  },
  osm: {
    tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
    attribution: "© OpenStreetMap contributors",
  },
};

function createRasterStyle(key) {
  const bm = BASEMAPS[key] || BASEMAPS[DEFAULT_BASEMAP];
  return {
    version: 8,
    sources: {
      basemap: {
        type: "raster",
        tiles: bm.tiles,
        tileSize: 256,
        attribution: bm.attribution,
      },
    },
    layers: [{ id: "basemap-layer", type: "raster", source: "basemap" }],
  };
}

function pointsToMultiLineCoords(points) {
  const groups = [];
  let currentSeg = null;
  let currentLine = [];
  for (const p of points) {
    const segIdx = p.segmentIndex ?? 0;
    if (currentSeg !== segIdx) {
      if (currentLine.length > 0) {
        groups.push(currentLine.length >= 2 ? currentLine : [currentLine[0], currentLine[0]]);
      }
      currentSeg = segIdx;
      currentLine = [];
    }
    currentLine.push([p.lon, p.lat]);
  }
  if (currentLine.length > 0) {
    groups.push(currentLine.length >= 2 ? currentLine : [currentLine[0], currentLine[0]]);
  }
  return groups;
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "00:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export class ReplayController {
  constructor(onOpenPhotoModal) {
    this.onOpenPhotoModal = onOpenPhotoModal;
    this.map = null;
    this.mapReady = false;
    this.gpxData = null;
    this.currentIndex = 0;
    this.isPlaying = false;
    this.timerId = null;
    this.photoMarkers = [];
    this.waypointMarkers = [];
    this.currentMarker = null;
    this.timelineEvents = [];
    this.shownEventIds = new Set();

    this.elPlayBtn = document.getElementById("btn-play");
    this.elResetBtn = document.getElementById("btn-reset");
    this.elSpeed = document.getElementById("speed-select");
    this.elAutoPause = document.getElementById("auto-pause-photo");
    this.elPhotoDwell = document.getElementById("photo-dwell-select");
    this.elSeek = document.getElementById("seek-slider");
    this.elSeekLabel = document.getElementById("seek-label");
    this.elBasemap = document.getElementById("basemap-select");
    this.elEleCanvas = document.getElementById("replay-ele-canvas");
    this.elEleBadge = document.getElementById("ele-source-badge");

    this.elHud = document.getElementById("replay-hud");
    this.elHudDist = document.getElementById("hud-dist");
    this.elHudEle = document.getElementById("hud-ele");
    this.elHudTime = document.getElementById("hud-time");
    this.elHudStairs = document.getElementById("hud-stairs");

    this.elPhotoCard = document.getElementById("photo-card");
    this.elPhotoCardHead = this.elPhotoCard?.querySelector(".photo-card-head") || null;
    this.elPhotoCaption = document.getElementById("photo-card-caption");
    this.elPhotoImg = document.getElementById("photo-card-img");
    this.elPhotoMemo = document.getElementById("photo-card-memo");
    this.elPhotoMeta = document.getElementById("photo-card-meta");
    this.elPhotoShrink = document.getElementById("photo-card-shrink");
    this.elPhotoGrow = document.getElementById("photo-card-grow");
    this.elPhotoClose = document.getElementById("photo-card-close");
    this.photoScaleSteps = [0.6, 0.8, 1.0, 1.25, 1.5];
    this.photoScaleIndex = this._loadPhotoScaleIndex();

    this._initMap();
    this._bindEvents();
    this._initPhotoCardDrag();
    this._applyPhotoCardSize();
  }

  _initMap() {
    if (typeof maplibregl === "undefined") return;
    this.map = new maplibregl.Map({
      container: "map",
      style: createRasterStyle(this.elBasemap.value),
      center: [139.15, 35.81],
      zoom: 12,
    });
    this.map.addControl(new maplibregl.NavigationControl(), "bottom-right");
    const markMapReady = () => {
      if (this.mapReady) return;
      this.mapReady = true;
      if (this.gpxData) {
        this._renderRouteOnMap();
        this.seekTo(this.currentIndex, false);
      }
    };
    this.map.on("style.load", markMapReady);
    this.map.on("load", markMapReady);
  }

  _bindEvents() {
    this.elPlayBtn.addEventListener("click", () => this.togglePlay());
    this.elResetBtn.addEventListener("click", () => {
      this.pause();
      this.shownEventIds.clear();
      this.seekTo(0, true);
    });
    this.elSeek.addEventListener("input", () => {
      this.pause();
      const targetIdx = Number.parseInt(this.elSeek.value, 10) || 0;
      this._syncShownEventsBefore(targetIdx);
      this.seekTo(targetIdx, true);
    });
    this.elBasemap.addEventListener("change", () => {
      if (!this.map) return;
      this.mapReady = false;
      this.map.setStyle(createRasterStyle(this.elBasemap.value));
      this.map.once("style.load", () => {
        this.mapReady = true;
        if (this.gpxData) this._renderRouteOnMap();
      });
    });
    this.elPhotoClose.addEventListener("click", () => {
      this.elPhotoCard.classList.add("hidden");
    });
    if (this.elPhotoShrink) {
      this.elPhotoShrink.addEventListener("click", (e) => {
        e.stopPropagation();
        this._stepPhotoCardSize(-1);
      });
    }
    if (this.elPhotoGrow) {
      this.elPhotoGrow.addEventListener("click", (e) => {
        e.stopPropagation();
        this._stepPhotoCardSize(1);
      });
    }
    this.elPhotoImg.addEventListener("click", () => {
      if (this.elPhotoImg.src) {
        this.onOpenPhotoModal(this.elPhotoImg.src, this.elPhotoCaption.textContent || "");
      }
    });
    this.elEleCanvas.addEventListener("click", (ev) => {
      if (!this.gpxData || this.gpxData.points.length < 2) return;
      const rect = this.elEleCanvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left - 44) / Math.max(1, rect.width - 56)));
      const targetIdx = Math.round(ratio * (this.gpxData.points.length - 1));
      this.pause();
      this._syncShownEventsBefore(targetIdx);
      this.seekTo(targetIdx, true);
    });
    window.addEventListener("resize", () => {
      this.redrawChart();
      this._applyPhotoCardSize();
      this._clampPhotoCardPosition();
    });
  }

  _loadPhotoScaleIndex() {
    try {
      const saved = Number.parseInt(window.localStorage.getItem("buranavi_photo_scale_idx") || "", 10);
      if (Number.isInteger(saved) && saved >= 0 && saved < this.photoScaleSteps.length) {
        return saved;
      }
    } catch {
      // localStorage 無効環境は無視
    }
    return DEFAULT_PHOTO_SCALE_INDEX; // デフォルト 1.0x
  }

  _stepPhotoCardSize(delta) {
    const next = Math.max(0, Math.min(this.photoScaleSteps.length - 1, this.photoScaleIndex + delta));
    if (next === this.photoScaleIndex) return;
    this.photoScaleIndex = next;
    try {
      window.localStorage.setItem("buranavi_photo_scale_idx", String(next));
    } catch {
      // 無視
    }
    this._applyPhotoCardSize();
    this._clampPhotoCardPosition();
  }

  _applyPhotoCardSize() {
    if (!this.elPhotoCard || !this.elPhotoImg) return;
    const scale = this.photoScaleSteps[this.photoScaleIndex] ?? 1.0;
    const vw = window.innerWidth;
    const baseW = vw <= 720 ? 260 : vw <= 900 ? 320 : 510;
    const baseH = vw <= 720 ? 150 : vw <= 900 ? 190 : 330;
    const w = Math.round(baseW * scale);
    const h = Math.round(baseH * scale);
    this.elPhotoCard.style.width = `min(${w}px, calc(100% - 24px))`;
    this.elPhotoImg.style.maxHeight = `${h}px`;
  }

  _initPhotoCardDrag() {
    if (!this.elPhotoCard || !this.elPhotoCardHead) return;
    this.elPhotoCardHead.title = "ドラッグで表示位置を移動";

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    this.elPhotoCardHead.addEventListener("pointerdown", (e) => {
      if (e.target instanceof Element && e.target.closest("button")) return;
      const stage = this.elPhotoCard.parentElement;
      if (!stage) return;

      const stageRect = stage.getBoundingClientRect();
      const cardRect = this.elPhotoCard.getBoundingClientRect();
      originLeft = cardRect.left - stageRect.left;
      originTop = cardRect.top - stageRect.top;
      startX = e.clientX;
      startY = e.clientY;
      dragging = true;

      this.elPhotoCard.style.left = `${originLeft}px`;
      this.elPhotoCard.style.top = `${originTop}px`;
      this.elPhotoCard.style.right = "auto";
      this.elPhotoCard.classList.add("dragging");
      this.elPhotoCardHead.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    this.elPhotoCardHead.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const stage = this.elPhotoCard.parentElement;
      if (!stage) return;

      const maxLeft = Math.max(0, stage.clientWidth - this.elPhotoCard.offsetWidth);
      const maxTop = Math.max(0, stage.clientHeight - this.elPhotoCard.offsetHeight);
      const nextLeft = Math.max(0, Math.min(maxLeft, originLeft + (e.clientX - startX)));
      const nextTop = Math.max(0, Math.min(maxTop, originTop + (e.clientY - startY)));

      this.elPhotoCard.style.left = `${nextLeft}px`;
      this.elPhotoCard.style.top = `${nextTop}px`;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      this.elPhotoCard.classList.remove("dragging");
      if (this.elPhotoCardHead.hasPointerCapture(e.pointerId)) {
        this.elPhotoCardHead.releasePointerCapture(e.pointerId);
      }
    };

    this.elPhotoCardHead.addEventListener("pointerup", endDrag);
    this.elPhotoCardHead.addEventListener("pointercancel", endDrag);
  }

  _clampPhotoCardPosition() {
    if (!this.elPhotoCard || this.elPhotoCard.style.right !== "auto") return;
    const stage = this.elPhotoCard.parentElement;
    if (!stage) return;
    const curLeft = Number.parseFloat(this.elPhotoCard.style.left) || 0;
    const curTop = Number.parseFloat(this.elPhotoCard.style.top) || 0;
    const maxLeft = Math.max(0, stage.clientWidth - this.elPhotoCard.offsetWidth);
    const maxTop = Math.max(0, stage.clientHeight - this.elPhotoCard.offsetHeight);
    this.elPhotoCard.style.left = `${Math.max(0, Math.min(maxLeft, curLeft))}px`;
    this.elPhotoCard.style.top = `${Math.max(0, Math.min(maxTop, curTop))}px`;
  }

  loadData(gpxData) {
    this.pause();
    this.gpxData = gpxData;
    this.currentIndex = 0;
    this.shownEventIds.clear();
    const photoEvents = (gpxData.photos || []).map((ph) => ({
      eventId: `photo:${ph.id}`,
      kind: "photo",
      trackIndex: ph.trackIndex,
      data: ph,
    }));
    const memoEvents = (gpxData.waypoints || []).map((wp) => ({
      eventId: `memo:${wp.id}`,
      kind: "memo",
      trackIndex: wp.trackIndex,
      data: wp,
    }));
    this.timelineEvents = [...photoEvents, ...memoEvents].sort((a, b) => {
      if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
      if (a.kind === b.kind) return 0;
      return a.kind === "photo" ? -1 : 1;
    });
    this.elPhotoCard.classList.add("hidden");
    this.elHud.classList.remove("hidden");

    this.elSeek.max = String(Math.max(0, gpxData.points.length - 1));
    this.elSeek.value = "0";
    this.elEleBadge.textContent =
      gpxData.elevationSource === "gsi_dem" ? "標高: 国土地理院 DEM" : "標高: GPX生データ";

    if (!this.mapReady && this.map && this.map.isStyleLoaded()) {
      this.mapReady = true;
    }
    if (this.mapReady) {
      this._renderRouteOnMap();
    }
    this.seekTo(0, false);
  }

  _renderRouteOnMap() {
    if (!this.map || !this.gpxData) return;
    const coords = this.gpxData.points.map((p) => [p.lon, p.lat]);
    const multiCoords = pointsToMultiLineCoords(this.gpxData.points);

    if (this.map.getSource("route-full")) {
      this.map.getSource("route-full").setData({
        type: "Feature",
        geometry: { type: "MultiLineString", coordinates: multiCoords },
      });
    } else {
      this.map.addSource("route-full", {
        type: "geojson",
        data: { type: "Feature", geometry: { type: "MultiLineString", coordinates: multiCoords } },
      });
      this.map.addLayer({
        id: "route-full-line",
        type: "line",
        source: "route-full",
        paint: { "line-color": "#94a3b8", "line-width": 4, "line-opacity": 0.65 },
      });
    }

    const progressMultiCoords = coords.length >= 1 ? [[coords[0], coords[0]]] : [];
    if (this.map.getSource("route-progress")) {
      this.map.getSource("route-progress").setData({
        type: "Feature",
        geometry: { type: "MultiLineString", coordinates: progressMultiCoords },
      });
    } else {
      this.map.addSource("route-progress", {
        type: "geojson",
        data: { type: "Feature", geometry: { type: "MultiLineString", coordinates: progressMultiCoords } },
      });
      this.map.addLayer({
        id: "route-progress-line",
        type: "line",
        source: "route-progress",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ef4444", "line-width": 6, "line-opacity": 0.95 },
      });
    }

    // 既存マーカーを掃除
    for (const m of this.photoMarkers) m.remove();
    this.photoMarkers = [];
    for (const m of this.waypointMarkers) m.remove();
    this.waypointMarkers = [];
    if (this.currentMarker) this.currentMarker.remove();

    // 写真ピンを配置
    for (const ph of this.gpxData.photos) {
      const el = document.createElement("div");
      el.textContent = "📷";
      el.title = ph.caption;
      el.style.cssText =
        "cursor:pointer;font-size:18px;background:#0f172a;border:2px solid #f59e0b;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;";
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        this.showPhotoCard(ph);
        this.onOpenPhotoModal(ph.url, `${ph.caption}${ph.ele !== null ? ` (${ph.ele.toFixed(1)}m)` : ""}`);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([ph.lon, ph.lat]).addTo(this.map);
      this.photoMarkers.push(marker);
    }

    // 立ち寄りメモ（<wpt>）ピンを配置
    for (const wp of this.gpxData.waypoints || []) {
      const el = document.createElement("div");
      el.textContent = "📝";
      el.title = wp.name;
      el.style.cssText =
        "cursor:pointer;font-size:16px;background:#0f172a;border:2px solid #38bdf8;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;";
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        this.showMemoCard(wp);
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([wp.lon, wp.lat]).addTo(this.map);
      this.waypointMarkers.push(marker);
    }

    // 現在地マーカー
    const curEl = document.createElement("div");
    curEl.style.cssText =
      "width:16px;height:16px;border-radius:50%;background:#f43f5e;border:3px solid #fff;box-shadow:0 0 8px rgba(0,0,0,0.5);";
    this.currentMarker = new maplibregl.Marker({ element: curEl })
      .setLngLat(coords[0])
      .addTo(this.map);

    // 全体が収まるようにフィット
    const bounds = new maplibregl.LngLatBounds();
    for (const c of coords) bounds.extend(c);
    this.map.fitBounds(bounds, { padding: 48, duration: 500 });
  }

  showPhotoCard(photo) {
    this.elPhotoCaption.textContent = photo.caption;
    this.elPhotoImg.classList.remove("hidden");
    this.elPhotoImg.src = photo.url;
    if (this.elPhotoMemo) {
      this.elPhotoMemo.classList.add("hidden");
      this.elPhotoMemo.innerHTML = "";
    }
    const eleStr = photo.ele !== null ? `標高 ${photo.ele.toFixed(1)}m` : "";
    const distStr = `${(photo.distanceM / 1000).toFixed(2)}km地点`;
    this.elPhotoMeta.textContent = [distStr, eleStr, photo.takenAt ? photo.takenAt.slice(11, 16) : ""]
      .filter(Boolean)
      .join(" / ");
    this.elPhotoCard.classList.remove("hidden");
  }

  showMemoCard(wp) {
    this.elPhotoCaption.textContent = `📝 ${wp.name}`;
    this.elPhotoImg.classList.add("hidden");
    this.elPhotoImg.removeAttribute("src");
    if (this.elPhotoMemo) {
      this.elPhotoMemo.innerHTML = "";
      const bodyEl = document.createElement("div");
      bodyEl.textContent = wp.desc || "（メモ本文なし）";
      this.elPhotoMemo.appendChild(bodyEl);
      if (wp.speechText) {
        const speechEl = document.createElement("div");
        speechEl.className = "memo-speech";
        speechEl.textContent = `🔊 ${wp.speechText}`;
        this.elPhotoMemo.appendChild(speechEl);
      }
      this.elPhotoMemo.classList.remove("hidden");
    }
    const eleStr = wp.ele !== null ? `標高 ${wp.ele.toFixed(1)}m` : "";
    const distStr = `${(wp.distanceM / 1000).toFixed(2)}km地点`;
    this.elPhotoMeta.textContent = [distStr, eleStr].filter(Boolean).join(" / ");
    this.elPhotoCard.classList.remove("hidden");
  }

  seekTo(index, panMap = false) {
    if (!this.gpxData) return;
    const pts = this.gpxData.points;
    const idx = Math.max(0, Math.min(pts.length - 1, index));
    this.currentIndex = idx;
    const pt = pts[idx];

    this.elSeek.value = String(idx);
    this.elSeekLabel.textContent = `${idx + 1} / ${pts.length}`;

    // HUD更新
    this.elHudDist.textContent = `${(pt.distanceM / 1000).toFixed(2)} km`;
    this.elHudEle.textContent = pt.ele !== null ? `${pt.ele.toFixed(1)} m` : "-- m";
    this.elHudTime.textContent = formatDuration(pt.elapsedSec || 0);

    const elesSoFar = pts
      .slice(0, idx + 1)
      .map((p) => p.ele)
      .filter((e) => e !== null);
    const { gainM } = computeElevationGainLoss(elesSoFar);
    this.elHudStairs.textContent = `${Math.round(gainM / STAIR_STEP_HEIGHT_M)} 段`;

    if (this.map && !this.mapReady && this.map.isStyleLoaded()) {
      this.mapReady = true;
      this._renderRouteOnMap();
    }

    if (this.map && this.mapReady) {
      if (!this.map.getSource("route-progress")) {
        this._renderRouteOnMap();
      }
      if (this.currentMarker) {
        this.currentMarker.setLngLat([pt.lon, pt.lat]);
      }
      const progSrc = this.map.getSource("route-progress");
      if (progSrc) {
        const slicedMulti = pointsToMultiLineCoords(pts.slice(0, idx + 1));
        progSrc.setData({
          type: "Feature",
          geometry: {
            type: "MultiLineString",
            coordinates: slicedMulti,
          },
        });
      }
      if (panMap) {
        this.map.easeTo({ center: [pt.lon, pt.lat], duration: 90 });
      }
      this.map.triggerRepaint();
    }

    this.redrawChart();
  }

  redrawChart() {
    if (!this.gpxData) return;
    drawElevationChart(this.elEleCanvas, this.gpxData.points, this.currentIndex, this.gpxData.photos);
  }

  togglePlay() {
    if (!this.gpxData) return;
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  _syncShownEventsBefore(index) {
    this.shownEventIds.clear();
    if (!this.gpxData) return;
    for (const ev of this.timelineEvents) {
      if (ev.trackIndex < index) {
        this.shownEventIds.add(ev.eventId);
      }
    }
  }

  play() {
    if (!this.gpxData || this.isPlaying) return;
    if (this.currentIndex >= this.gpxData.points.length - 1) {
      this.currentIndex = 0;
      this.shownEventIds.clear();
    }
    this.isPlaying = true;
    this.elPlayBtn.textContent = "⏸ 一時停止";

    const tick = () => {
      if (!this.isPlaying || !this.gpxData) return;
      const speedMul = Number.parseInt(this.elSpeed?.value || "", 10) || DEFAULT_PLAYBACK_SPEED;
      const baseStep = Math.max(1, Math.round(this.gpxData.points.length / 600));
      const step = Math.max(1, Math.round((baseStep * speedMul) / 2));
      const prevIdx = this.currentIndex;
      const nextIdx = Math.min(this.gpxData.points.length - 1, prevIdx + step);

      // 現在地〜次ステップまでに未表示の写真・立ち寄りメモがあれば、ルート順に1件ずつ表示する
      const pendingEvent = this.timelineEvents.find(
        (ev) => ev.trackIndex <= nextIdx && !this.shownEventIds.has(ev.eventId)
      );
      if (pendingEvent) {
        this.shownEventIds.add(pendingEvent.eventId);
        this.seekTo(Math.max(prevIdx, pendingEvent.trackIndex), true);
        if (pendingEvent.kind === "photo") {
          this.showPhotoCard(pendingEvent.data);
        } else {
          this.showMemoCard(pendingEvent.data);
        }
        if (this.elAutoPause.checked) {
          this.pause();
          return;
        }
        const dwellSec = Number.parseFloat(this.elPhotoDwell?.value ?? String(DEFAULT_PHOTO_DWELL_SEC)) || 0;
        const waitMs = dwellSec > 0 ? Math.round(dwellSec * 1000) : 120;
        this.timerId = window.setTimeout(tick, waitMs);
        return;
      }

      // 走行再開時はカードを自動で閉じて地図・経路アニメーションを見やすくする
      this.elPhotoCard.classList.add("hidden");
      this.seekTo(nextIdx, true);

      if (nextIdx >= this.gpxData.points.length - 1) {
        this.pause();
        return;
      }
      this.timerId = window.setTimeout(tick, 120);
    };

    this.timerId = window.setTimeout(tick, 120);
  }

  pause() {
    this.isPlaying = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.elPlayBtn) this.elPlayBtn.textContent = "▶ 再生";
  }

  /**
   * 別 GPX ファイル読込時の再生画面リセット（SPEC-011）。
   * 選択中の地図タイル（#basemap-select）と再生速度（#speed-select）は維持する。
   */
  resetForNewFile(resetConfig = {}) {
    this.pause();
    this.currentIndex = resetConfig.currentIndex ?? 0;
    this.shownEventIds.clear();
    if (this.elSeek) this.elSeek.value = String(this.currentIndex);
    if (this.elAutoPause) {
      this.elAutoPause.checked = resetConfig.autoPausePhoto ?? DEFAULT_AUTO_PAUSE_PHOTO;
    }
    if (this.elPhotoDwell) {
      this.elPhotoDwell.value = String(resetConfig.photoDwellSec ?? DEFAULT_PHOTO_DWELL_SEC);
    }

    this.elPhotoCard?.classList.add("hidden");
    this.elPhotoCard?.classList.remove("dragging");
    if (this.elPhotoCard) {
      this.elPhotoCard.style.left = "";
      this.elPhotoCard.style.top = "";
      this.elPhotoCard.style.right = "";
    }

    this.photoScaleIndex = resetConfig.photoScaleIndex ?? DEFAULT_PHOTO_SCALE_INDEX;
    try {
      window.localStorage.setItem("buranavi_photo_scale_idx", String(this.photoScaleIndex));
    } catch {
      // localStorage 無効環境は無視
    }
    this._applyPhotoCardSize();
  }

  resizeMap() {
    if (this.map) this.map.resize();
    this.redrawChart();
  }
}
