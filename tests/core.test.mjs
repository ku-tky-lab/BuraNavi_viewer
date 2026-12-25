import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_WEIGHT_KG,
  analyzeTrack,
  computeCaloriesKcal,
  computeElevationGainLoss,
  computeSegmentMets,
} from "../src/core/analytics.js";
import { haversineDistanceM, parseViewerGpxDocument } from "../src/core/gpxParser.js";
import {
  DEFAULT_AUTO_PAUSE_PHOTO,
  DEFAULT_BASEMAP,
  DEFAULT_PAGE,
  DEFAULT_PHOTO_DWELL_SEC,
  DEFAULT_PHOTO_SCALE_INDEX,
  DEFAULT_PLAYBACK_SPEED,
  OPENING_VIDEO_PATH,
  createFileReloadResetPlan,
} from "../src/core/viewerState.js";

test("computeElevationGainLoss: デッドバンド 5.0m で獲得・下降標高を算出する", () => {
  const res = computeElevationGainLoss([100, 102, 106, 104, 98, 110], 5.0);
  assert.equal(res.gainM, 18.0); // 100->106 (+6), 98->110 (+12)
  assert.equal(res.lossM, 8.0); // 106->98 (-8)
});

test("computeSegmentMets: 平地歩行と登り坂で妥当な METs を返す", () => {
  const flatMets = computeSegmentMets(66.7, 0.0); // 約 4.0 km/h 平地
  assert.ok(flatMets >= 2.5 && flatMets <= 3.5, `flatMets=${flatMets}`);

  const uphillMets = computeSegmentMets(50.0, 0.1); // 約 3.0 km/h 10%登り
  assert.ok(uphillMets > flatMets, `uphillMets=${uphillMets} should exceed ${flatMets}`);
});

test("analyzeTrack: 距離・高低差・階段換算・METs・カロリー・ラップを一括算出する", () => {
  const baseMs = Date.parse("2026-11-27T02:00:00Z");
  const points = [];
  let dist = 0;
  for (let i = 0; i <= 20; i += 1) {
    const lat = 35.81 + i * 0.0006; // 1ステップ約66.7m、全体約1.33km
    const lon = 139.15;
    if (i > 0) {
      dist += haversineDistanceM(points[i - 1].lat, points[i - 1].lon, lat, lon);
    }
    points.push({
      index: i,
      lat,
      lon,
      ele: 200 + i * 5, // 200m -> 300m (+100m獲得)
      time: new Date(baseMs + i * 60000).toISOString(),
      timeMs: baseMs + i * 60000,
      elapsedSec: i * 60,
      distanceM: dist,
    });
  }

  const stats = analyzeTrack(points, 60);
  assert.ok(stats.totalDistanceM >= 1300 && stats.totalDistanceM <= 1400);
  assert.equal(stats.gainM, 100);
  assert.equal(stats.lossM, 0);
  assert.equal(stats.stairsUp, Math.round(100 / 0.18));
  assert.ok(stats.avgMets > 4.0);
  assert.ok(stats.totalEx > 1.0);
  assert.equal(stats.caloriesKcal, computeCaloriesKcal(stats.totalEx, 60));
  assert.equal(stats.laps.length, 2); // 1km + 残り約330m
});

test("parseViewerGpxDocument: 写真0枚でも複数の立ち寄りメモ(<wpt>)をルート順で抽出する", () => {
  const makeEl = (tagName, attrs = {}, children = [], text = "") => {
    const el = {
      nodeType: 1,
      tagName,
      localName: tagName.includes(":") ? tagName.split(":")[1] : tagName,
      attrs,
      childNodes: children,
      textContent: text,
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
      getElementsByTagName(name) {
        const matched = [];
        const walk = (node) => {
          for (const c of node.childNodes) {
            if (name === "*" || c.tagName === name || c.localName === name) {
              matched.push(c);
            }
            walk(c);
          }
        };
        walk(this);
        return matched;
      },
    };
    return el;
  };

  const trkpts = [
    makeEl("trkpt", { lat: "35.8100", lon: "139.1500" }, [makeEl("ele", {}, [], "100")]),
    makeEl("trkpt", { lat: "35.8110", lon: "139.1500" }, [makeEl("ele", {}, [], "115")]),
    makeEl("trkpt", { lat: "35.8120", lon: "139.1500" }, [makeEl("ele", {}, [], "130")]),
  ];

  // XML 上はわざとルート逆順（ゴール側 → スタート側）で配置
  const wptGoal = makeEl("wpt", { lat: "35.8120", lon: "139.1500" }, [
    makeEl("name", {}, [], "ゴール展望台"),
    makeEl("desc", {}, [], "見晴らしが良い"),
  ]);
  const wptMid = makeEl("wpt", { lat: "35.8110", lon: "139.1500" }, [
    makeEl("name", {}, [], "白丸ダム"),
    makeEl("desc", {}, [], "魚道を見学"),
    makeEl("extensions", {}, [makeEl("bn:speech_text", {}, [], "まもなく白丸ダムです")]),
  ]);

  const allNodes = [];
  const collect = (node) => {
    allNodes.push(node);
    for (const c of node.childNodes) collect(c);
  };
  const root = makeEl("gpx", {}, [
    makeEl("metadata", {}, [makeEl("name", {}, [], "テストコース")]),
    wptGoal,
    wptMid,
    makeEl("trk", {}, [makeEl("trkseg", {}, trkpts)]),
  ]);
  collect(root);

  const mockDoc = {
    getElementsByTagName(name) {
      if (name === "parsererror") return [];
      if (name === "*") return allNodes;
      return allNodes.filter((n) => n.tagName === name || n.localName === name);
    },
  };

  const parsed = parseViewerGpxDocument(mockDoc, "memo_only.gpx");
  assert.equal(parsed.photos.length, 0);
  assert.equal(parsed.waypoints.length, 2);
  // ルート順（白丸ダム index=1 → ゴール展望台 index=2）に整列されること
  assert.equal(parsed.waypoints[0].name, "白丸ダム");
  assert.equal(parsed.waypoints[0].desc, "魚道を見学");
  assert.equal(parsed.waypoints[0].speechText, "まもなく白丸ダムです");
  assert.equal(parsed.waypoints[0].trackIndex, 1);
  assert.equal(parsed.waypoints[0].ele, 115);
  assert.equal(parsed.waypoints[1].name, "ゴール展望台");
  assert.equal(parsed.waypoints[1].trackIndex, 2);
  assert.equal(parsed.waypoints[1].ele, 130);
});

test("parseViewerGpxDocument & analyzeTrack: 2日間の複数<trkseg>でワープ距離・夜間空白が加算されない", () => {
  const makeEl = (tagName, attrs = {}, children = [], text = "") => ({
    nodeType: 1,
    tagName,
    localName: tagName.includes(":") ? tagName.split(":")[1] : tagName,
    attrs,
    childNodes: children,
    textContent: text,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    getElementsByTagName(name) {
      const matched = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (name === "*" || c.tagName === name || c.localName === name) matched.push(c);
          walk(c);
        }
      };
      walk(this);
      return matched;
    },
  });

  // 1日目: 100m 歩行 (10:00〜10:02 UTC、標高 100m→110m)
  const seg1 = makeEl("trkseg", {}, [
    makeEl("trkpt", { lat: "35.8100", lon: "139.1500" }, [
      makeEl("ele", {}, [], "100"),
      makeEl("time", {}, [], "2026-11-27T10:00:00Z"),
    ]),
    makeEl("trkpt", { lat: "35.8109", lon: "139.1500" }, [
      makeEl("ele", {}, [], "110"),
      makeEl("time", {}, [], "2026-11-27T10:02:00Z"),
    ]),
  ]);

  // 2日目: 14時間後、離れた場所から 100m 歩行 (00:02〜00:04 UTC 翌日、標高 500m→512m)
  const seg2 = makeEl("trkseg", {}, [
    makeEl("trkpt", { lat: "35.9100", lon: "139.2500" }, [
      makeEl("ele", {}, [], "500"),
      makeEl("time", {}, [], "2026-11-28T00:02:00Z"),
    ]),
    makeEl("trkpt", { lat: "35.9109", lon: "139.2500" }, [
      makeEl("ele", {}, [], "512"),
      makeEl("time", {}, [], "2026-11-28T00:04:00Z"),
    ]),
  ]);

  const allNodes = [];
  const collect = (node) => {
    allNodes.push(node);
    for (const c of node.childNodes) collect(c);
  };
  const root = makeEl("gpx", {}, [
    makeEl("metadata", {}, [makeEl("name", {}, [], "縦走テスト")]),
    makeEl("trk", {}, [seg1, seg2]),
  ]);
  collect(root);

  const mockDoc = {
    getElementsByTagName(name) {
      if (name === "parsererror") return [];
      if (name === "*") return allNodes;
      return allNodes.filter((n) => n.tagName === name || n.localName === name);
    },
  };

  const parsed = parseViewerGpxDocument(mockDoc, "multi_day.gpx");
  assert.equal(parsed.points.length, 4);
  assert.equal(parsed.points[0].segmentIndex, 0);
  assert.equal(parsed.points[2].segmentIndex, 1);

  const stats = analyzeTrack(parsed.points, 60);
  // 2日間の純歩行距離は約200m（約14kmのワープ距離を含まないこと）
  assert.ok(stats.totalDistanceM >= 180 && stats.totalDistanceM <= 220, `dist=${stats.totalDistanceM}`);
  // 移動時間は 4分 (240秒)（夜間14時間を含まないこと）
  assert.equal(stats.movingSec, 240);
  // 獲得標高は 10m + 12m = 22m（セグメント間の 110→500m ジャンプを含まないこと）
  assert.equal(stats.gainM, 22);
});

test("parseViewerGpxDocument: <bn:photos>なしの通常GPXでもフォールバック互換で正常解析する", () => {
  const makeEl = (tagName, attrs = {}, children = [], text = "") => ({
    nodeType: 1,
    tagName,
    localName: tagName.includes(":") ? tagName.split(":")[1] : tagName,
    attrs,
    childNodes: children,
    textContent: text,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    getElementsByTagName(name) {
      const matched = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (name === "*" || c.tagName === name || c.localName === name) matched.push(c);
          walk(c);
        }
      };
      walk(this);
      return matched;
    },
  });

  const trkseg = makeEl("trkseg", {}, [
    makeEl("trkpt", { lat: "35.8100", lon: "139.1500" }, [
      makeEl("ele", {}, [], "120"),
      makeEl("time", {}, [], "2026-12-25T01:00:00Z"),
    ]),
    makeEl("trkpt", { lat: "35.8110", lon: "139.1510" }, [
      makeEl("ele", {}, [], "135"),
      makeEl("time", {}, [], "2026-12-25T01:05:00Z"),
    ]),
  ]);

  const allNodes = [];
  const collect = (node) => {
    allNodes.push(node);
    for (const c of node.childNodes) collect(c);
  };
  const root = makeEl("gpx", {}, [
    makeEl("trk", {}, [trkseg]),
  ]);
  collect(root);

  const mockDoc = {
    getElementsByTagName(name) {
      if (name === "parsererror") return [];
      if (name === "*") return allNodes;
      return allNodes.filter((n) => n.tagName === name || n.localName === name);
    },
  };

  const parsed = parseViewerGpxDocument(mockDoc, "plain_route.gpx");
  assert.equal(parsed.elevationSource, "gpx_raw");
  assert.equal(parsed.schemaVersion, "legacy");
  assert.equal(parsed.photos.length, 0);
  assert.equal(parsed.waypoints.length, 0);
  assert.equal(parsed.points.length, 2);
  assert.ok(parsed.points[1].distanceM > 0, `distanceM=${parsed.points[1].distanceM}`);
});

test("DEFAULT_WEIGHT_KG: 体重省略時のデフォルト基準は 70kg である", () => {
  assert.equal(DEFAULT_WEIGHT_KG, 70);
  // 10 Ex × 70 kg × 1.05 = 735 kcal
  assert.equal(computeCaloriesKcal(10), 735);

  // 70 m/min・勾配0%・1時間（15分×4区間、各1050m）: METs=3.0, Ex=3.0, 70kg時は 221 kcal
  const baseMs = Date.parse("2026-12-25T00:00:00Z");
  const points = [];
  for (let i = 0; i <= 4; i += 1) {
    const timeMs = baseMs + i * 900 * 1000;
    points.push({
      index: i,
      segmentIndex: 0,
      lat: 35.81 + i * 0.0094,
      lon: 139.15,
      ele: 100,
      time: new Date(timeMs).toISOString(),
      timeMs,
      elapsedSec: i * 900,
      distanceM: i * 1050,
    });
  }
  const stats = analyzeTrack(points);
  assert.equal(stats.totalEx, 3);
  assert.equal(stats.caloriesKcal, 221);
});

test("viewerState: 初期値定数と createFileReloadResetPlan が仕様どおり動作する", () => {
  assert.equal(DEFAULT_BASEMAP, "osm");
  assert.equal(DEFAULT_PLAYBACK_SPEED, 2);
  assert.equal(DEFAULT_PHOTO_DWELL_SEC, 3);
  assert.equal(DEFAULT_AUTO_PAUSE_PHOTO, false);
  assert.equal(DEFAULT_PHOTO_SCALE_INDEX, 2);
  assert.equal(DEFAULT_PAGE, "replay");
  assert.equal(OPENING_VIDEO_PATH, "./assets/opening.mp4");

  const expectedReset = {
    activePage: "replay",
    currentIndex: 0,
    isPlaying: false,
    autoPausePhoto: false,
    photoDwellSec: 3,
    photoCardHidden: true,
    resetPhotoCardPosition: true,
    photoScaleIndex: 2,
    closeModals: true,
    clearFileInputs: true,
  };

  // ① カスタム設定値を維持しつつ操作状態はリセットする
  const customPlan = createFileReloadResetPlan({
    basemap: "gsi_photo",
    playbackSpeed: 10,
    weightKg: 82,
    theme: "light",
  });
  assert.deepEqual(customPlan, {
    preserved: {
      basemap: "gsi_photo",
      playbackSpeed: 10,
      weightKg: 82,
      theme: "light",
    },
    reset: expectedReset,
  });

  // ② 引数省略時は各デフォルト値へフォールバックする
  const defaultPlan = createFileReloadResetPlan();
  assert.deepEqual(defaultPlan, {
    preserved: {
      basemap: "osm",
      playbackSpeed: 2,
      weightKg: 70,
      theme: "dark",
    },
    reset: expectedReset,
  });
});
