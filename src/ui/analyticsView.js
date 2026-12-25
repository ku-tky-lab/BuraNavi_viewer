/**
 * 全行程解析ページ（Analytics View）レンダラー（SPEC-005, SPEC-006）。
 * 行程サマリー、高低差・階段換算、METs/Ex/消費カロリー（体重変更即時反映）、
 * 1kmラップ表、全行程写真ギャラリーを描画する。
 */

import { analyzeTrack, computeCaloriesKcal, DEFAULT_WEIGHT_KG } from "../core/analytics.js";
import { drawElevationChart } from "./elevationChart.js";

function formatHms(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "--";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}時間${m}分` : `${m}分${s}秒`;
}

function formatPace(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return "--";
  const m = Math.floor(secPerKm / 60);
  const s = Math.floor(secPerKm % 60);
  return `${m}'${String(s).padStart(2, "0")}"`;
}

export class AnalyticsController {
  constructor(onOpenPhotoModal) {
    this.onOpenPhotoModal = onOpenPhotoModal;
    this.gpxData = null;
    this.stats = null;

    this.elTitle = document.getElementById("analytics-title");
    this.elPeriod = document.getElementById("analytics-period");
    this.elWeight = document.getElementById("weight-input");
    this.elKpiGrid = document.getElementById("analytics-kpi-grid");
    this.elEleCanvas = document.getElementById("analytics-ele-canvas");
    this.elLapBody = document.getElementById("lap-table-body");
    this.elWaypointCount = document.getElementById("waypoint-count");
    this.elWaypointList = document.getElementById("waypoint-list");
    this.elGalleryCount = document.getElementById("gallery-count");
    this.elGallery = document.getElementById("photo-gallery");

    this.elWeight.addEventListener("input", () => this.updateCaloriesOnly());
    window.addEventListener("resize", () => this.redrawChart());
  }

  loadData(gpxData) {
    this.gpxData = gpxData;
    const weightKg = Number.parseFloat(this.elWeight.value) || DEFAULT_WEIGHT_KG;
    this.stats = analyzeTrack(gpxData.points, weightKg);
    this.render();
  }

  updateCaloriesOnly() {
    if (!this.stats) return;
    const weightKg = Number.parseFloat(this.elWeight.value) || DEFAULT_WEIGHT_KG;
    this.stats.caloriesKcal = computeCaloriesKcal(this.stats.totalEx, weightKg);
    const calEl = document.getElementById("kpi-calories-val");
    if (calEl) {
      calEl.textContent = `${this.stats.caloriesKcal.toLocaleString()} kcal`;
    }
  }

  render() {
    if (!this.gpxData || !this.stats) return;
    const s = this.stats;

    this.elTitle.textContent = `${this.gpxData.routeName} — 全行程解析`;
    this.elPeriod.textContent =
      s.startedAt && s.endedAt
        ? `記録期間: ${s.startedAt.replace("T", " ").slice(0, 16)} 〜 ${s.endedAt.replace("T", " ").slice(0, 16)} (UTC)`
        : "タイムスタンプなし";

    const kpis = [
      { label: "総距離", value: `${(s.totalDistanceM / 1000).toFixed(2)} km`, sub: `平均速度 ${s.avgSpeedKmh} km/h` },
      { label: "所要時間", value: formatHms(s.totalDurationSec), sub: `移動時間 ${formatHms(s.movingSec)}` },
      {
        label: "高低差（最高 / 最低）",
        value: s.elevationSpanM !== null ? `${s.elevationSpanM} m` : "--",
        sub: s.maxEleM !== null ? `${s.maxEleM}m / ${s.minEleM}m` : "標高データなし",
      },
      { label: "累積獲得 / 下降標高", value: `+${s.gainM}m / -${s.lossM}m`, sub: "デッドバンド 5.0m 算出" },
      {
        label: "階段昇降換算",
        value: `上り ${s.stairsUp.toLocaleString()} 段`,
        sub: `下り ${s.stairsDown.toLocaleString()} 段（ビル約 ${s.floorsUp} 階分）`,
      },
      {
        label: "運動量（METs / Ex）",
        helpKey: "mets",
        value: `平均 ${s.avgMets} METs`,
        sub: `最大 ${s.maxMets} METs / 合計 ${s.totalEx} Ex`,
      },
      {
        id: "kpi-calories-val",
        label: "推定消費カロリー",
        helpKey: "acsm",
        value: `${s.caloriesKcal.toLocaleString()} kcal`,
        sub: "ACSM歩行式ベース",
      },
    ];

    const helpTexts = {
      mets: {
        title: "運動量（METs / Ex）の算出と距離・昇降の反映",
        body: [
          "• METs（メッツ）: 安静時を 1.0 とした運動強度です（平地歩行 約3.0〜3.5、登り坂 約5.0〜8.0+）。",
          "• Ex（エクササイズ量）: 「METs × 活動時間(h)」を全行程の区間ごとに積算した総運動量です。",
          "• 距離と昇降の反映: GPSトラックの各区間ごとに「移動距離（速度）」と「標高差（登り・下りの勾配）」を両方計算し、登坂による負荷増を正確に反映しています（停止・小休止区間は 1.3 METs 扱い）。",
        ].join("\n"),
      },
      acsm: {
        title: "ACSM歩行式ベース・消費カロリーの計算根拠",
        body: [
          "• ACSM歩行代謝式（アメリカスポーツ医学会）: VO2 = 3.5 + 0.1×速度(m/分) + 1.8×速度(m/分)×勾配",
          "• 「0.1×速度」が水平移動（距離・ペース）の負荷、「1.8×速度×勾配」が昇降（登り坂）の負荷を表し、METs = VO2 ÷ 3.5 で区間ごとの強度を算出します。",
          "• 下り坂でも脚へのブレーキ筋負荷がかかるため、歩行中は下限 2.0 METs を保証しています。",
          "• 消費カロリー(kcal) = 総Ex × 体重(kg) × 1.05（厚生労働省の標準換算式）で算出しています。",
        ].join("\n"),
      },
    };

    this.elKpiGrid.innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-card">
        <div class="kpi-label-row">
          <span class="kpi-label">${k.label}</span>
          ${
            k.helpKey
              ? `<button type="button" class="kpi-help-btn" data-help-key="${k.helpKey}" title="計算根拠と距離・昇降の反映について表示">?</button>`
              : ""
          }
        </div>
        <div class="kpi-value"${k.id ? ` id="${k.id}"` : ""}>${k.value}</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>`
      )
      .join("");

    // ? アイコンクリックで解説を表示
    for (const btn of this.elKpiGrid.querySelectorAll(".kpi-help-btn")) {
      btn.addEventListener("click", () => {
        const info = helpTexts[btn.dataset.helpKey];
        if (!info) return;
        this._showInfoPopover(info.title, info.body);
      });
    }

    // 1kmラップテーブル
    this.elLapBody.innerHTML = s.laps
      .map(
        (lap) => `
      <tr>
        <td>Lap ${lap.lap}</td>
        <td>${(lap.distanceM / 1000).toFixed(2)} km</td>
        <td>${formatHms(lap.durationSec)}</td>
        <td>${formatPace(lap.paceSecPerKm)}</td>
        <td>+${lap.gainM} m</td>
        <td>-${lap.lossM} m</td>
        <td>${lap.avgMets !== null ? lap.avgMets : "--"}</td>
      </tr>`
      )
      .join("");

    // 立ち寄りメモ・スポット一覧（ルート順）
    const waypoints = this.gpxData.waypoints || [];
    if (this.elWaypointCount) {
      this.elWaypointCount.textContent = String(waypoints.length);
    }
    if (this.elWaypointList) {
      this.elWaypointList.innerHTML = "";
      if (waypoints.length === 0) {
        const empty = document.createElement("p");
        empty.className = "muted-text";
        empty.textContent = "この GPX ファイルには立ち寄りメモが含まれていません。";
        this.elWaypointList.appendChild(empty);
      } else {
        waypoints.forEach((wp, idx) => {
          const item = document.createElement("div");
          item.className = "waypoint-item";

          const head = document.createElement("div");
          head.className = "waypoint-head";

          const badge = document.createElement("span");
          badge.className = "waypoint-badge";
          badge.textContent = `#${idx + 1}`;
          head.appendChild(badge);

          const title = document.createElement("strong");
          title.textContent = wp.name;
          head.appendChild(title);

          const meta = document.createElement("span");
          meta.className = "muted-text";
          const eleText = wp.ele !== null ? ` / ${wp.ele.toFixed(1)}m` : "";
          meta.textContent = `${(wp.distanceM / 1000).toFixed(2)}km地点${eleText}`;
          head.appendChild(meta);

          item.appendChild(head);

          if (wp.desc) {
            const desc = document.createElement("p");
            desc.className = "waypoint-desc";
            desc.textContent = wp.desc;
            item.appendChild(desc);
          }

          if (wp.speechText) {
            const speech = document.createElement("p");
            speech.className = "waypoint-speech";
            speech.textContent = `🔊 ${wp.speechText}`;
            item.appendChild(speech);
          }

          this.elWaypointList.appendChild(item);
        });
      }
    }

    // 写真ギャラリー
    this.elGalleryCount.textContent = String(this.gpxData.photos.length);
    if (this.gpxData.photos.length === 0) {
      this.elGallery.innerHTML = `<p class="muted-text">この GPX ファイルには内包写真が含まれていません。</p>`;
    } else {
      this.elGallery.innerHTML = "";
      for (const ph of this.gpxData.photos) {
        const card = document.createElement("div");
        card.className = "gallery-item";
        card.innerHTML = `
          <img src="${ph.url}" alt="${ph.caption}" loading="lazy" />
          <div class="gallery-info">
            <strong>${ph.caption}</strong><br />
            <span class="muted-text">${(ph.distanceM / 1000).toFixed(2)}km${ph.ele !== null ? ` / ${ph.ele.toFixed(1)}m` : ""}</span>
          </div>
        `;
        card.addEventListener("click", () => {
          this.onOpenPhotoModal(ph.url, `${ph.caption}${ph.ele !== null ? ` (${ph.ele.toFixed(1)}m)` : ""}`);
        });
        this.elGallery.appendChild(card);
      }
    }

    this.redrawChart();
  }

  redrawChart() {
    if (!this.gpxData) return;
    drawElevationChart(this.elEleCanvas, this.gpxData.points, -1, this.gpxData.photos);
  }

  _showInfoPopover(title, bodyText) {
    let dialog = document.getElementById("metric-help-modal");
    if (!dialog) {
      dialog = document.createElement("div");
      dialog.id = "metric-help-modal";
      dialog.className = "modal";
      dialog.innerHTML = `
        <div class="modal-backdrop" id="metric-help-backdrop"></div>
        <div class="modal-content help-modal-content">
          <button id="metric-help-close" class="modal-close" title="閉じる">✕</button>
          <h3 id="metric-help-title" class="help-title"></h3>
          <div id="metric-help-body" class="metric-help-body"></div>
        </div>
      `;
      document.body.appendChild(dialog);
      const close = () => dialog.classList.add("hidden");
      dialog.querySelector("#metric-help-close").addEventListener("click", close);
      dialog.querySelector("#metric-help-backdrop").addEventListener("click", close);
    }
    dialog.querySelector("#metric-help-title").textContent = title;
    dialog.querySelector("#metric-help-body").textContent = bodyText;
    dialog.classList.remove("hidden");
  }

  /**
   * 計算根拠解説モーダル（#metric-help-modal）を閉じる。
   */
  closeInfoModal() {
    const dialog = document.getElementById("metric-help-modal");
    if (dialog) {
      dialog.classList.add("hidden");
    }
  }
}
