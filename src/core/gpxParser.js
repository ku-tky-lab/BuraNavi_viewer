/**
 * 写真内包 GPX 1.1 (urn:buranavi:gpx:v1) パーサー（SPEC-002）。
 * DOMParser 互換の XML ドキュメントを受け取り、軌跡点・内包写真・メタ情報を抽出する。
 */

export const BN_NS = "urn:buranavi:gpx:v1";
const EARTH_RADIUS_M = 6371000.0;

/**
 * 2点間の測地距離（m）を Haversine 公式で算出する。
 */
export function haversineDistanceM(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Base64 文字列を Blob URL へ変換する（ブラウザ環境用）。
 */
export function base64ToBlobUrl(b64, mime = "image/webp") {
  if (typeof atob !== "function" || typeof URL === "undefined" || !URL.createObjectURL) {
    return `data:${mime};base64,${b64}`;
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

/**
 * 指定されたローカル名に一致する子要素群を名前空間に依存せず取得する。
 */
function findElementsByLocalName(root, localName) {
  const all = root.getElementsByTagName("*");
  const matched = [];
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (el.localName === localName || el.tagName.endsWith(`:${localName}`)) {
      matched.push(el);
    }
  }
  return matched;
}

function getChildText(parent, localName) {
  for (let i = 0; i < parent.childNodes.length; i += 1) {
    const node = parent.childNodes[i];
    if (
      node.nodeType === 1 &&
      (node.localName === localName || node.tagName.endsWith(`:${localName}`))
    ) {
      return (node.textContent || "").trim();
    }
  }
  return "";
}

/**
 * GPX XML ドキュメントを解析し、再生・解析用の標準データ構造を返す。
 * @param {Document} xmlDoc
 * @param {string} filename
 */
export function parseViewerGpxDocument(xmlDoc, filename = "route.gpx") {
  const parseErrors = xmlDoc.getElementsByTagName("parsererror");
  if (parseErrors && parseErrors.length > 0) {
    throw new Error("GPX ファイルの XML 形式が不正です。");
  }

  const trksegEls = findElementsByLocalName(xmlDoc, "trkseg");
  const segmentGroups = [];
  if (trksegEls.length > 0) {
    for (let s = 0; s < trksegEls.length; s += 1) {
      const segPts = findElementsByLocalName(trksegEls[s], "trkpt");
      if (segPts.length > 0) {
        segmentGroups.push({ segmentIndex: segmentGroups.length, els: segPts });
      }
    }
  } else {
    const trkpts = findElementsByLocalName(xmlDoc, "trkpt");
    if (trkpts.length > 0) {
      segmentGroups.push({ segmentIndex: 0, els: trkpts });
    }
  }
  if (segmentGroups.length === 0) {
    throw new Error("GPX ファイルにトラックポイント（trkpt）が含まれていません。");
  }

  const nameEls = findElementsByLocalName(xmlDoc, "name");
  const routeName =
    (nameEls.length > 0 ? (nameEls[0].textContent || "").trim() : "") ||
    filename.replace(/\.gpx$/i, "");

  const eleSrcEls = findElementsByLocalName(xmlDoc, "elevation_source");
  const elevationSource =
    eleSrcEls.length > 0 ? (eleSrcEls[0].textContent || "").trim() || "gpx_raw" : "gpx_raw";

  const verEls = findElementsByLocalName(xmlDoc, "viewer_schema_version");
  const schemaVersion =
    verEls.length > 0 ? (verEls[0].textContent || "").trim() || "legacy" : "legacy";

  const points = [];
  let cumDistM = 0;
  let firstTimeMs = null;

  for (const group of segmentGroups) {
    const { segmentIndex, els } = group;
    for (let i = 0; i < els.length; i += 1) {
      const pt = els[i];
      const lat = Number.parseFloat(pt.getAttribute("lat") || "");
      const lon = Number.parseFloat(pt.getAttribute("lon") || "");
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const eleText = getChildText(pt, "ele");
      const ele = eleText !== "" ? Number.parseFloat(eleText) : null;
      const timeText = getChildText(pt, "time");
      const timeMs = timeText ? Date.parse(timeText) : Number.NaN;
      const validTimeMs = Number.isFinite(timeMs) ? timeMs : null;

      if (firstTimeMs === null && validTimeMs !== null) {
        firstTimeMs = validTimeMs;
      }

      if (points.length > 0) {
        const prev = points[points.length - 1];
        // セグメント境界を跨ぐ場合は距離を加算しない（ワープ距離防止）
        if (prev.segmentIndex === segmentIndex) {
          cumDistM += haversineDistanceM(prev.lat, prev.lon, lat, lon);
        }
      }

      points.push({
        index: points.length,
        segmentIndex,
        lat,
        lon,
        ele: Number.isFinite(ele) ? ele : null,
        time: timeText || null,
        timeMs: validTimeMs,
        elapsedSec:
          firstTimeMs !== null && validTimeMs !== null
            ? Math.max(0, (validTimeMs - firstTimeMs) / 1000)
            : null,
        distanceM: cumDistM,
      });
    }
  }

  if (points.length === 0) {
    throw new Error("有効な座標を持つトラックポイントが見つかりませんでした。");
  }

  // 内包写真（<bn:photo>）を抽出して最寄りトラック点へ紐付け
  const photoEls = findElementsByLocalName(xmlDoc, "photo");
  const photos = [];
  for (let i = 0; i < photoEls.length; i += 1) {
    const el = photoEls[i];
    const lat = Number.parseFloat(el.getAttribute("lat") || "");
    const lon = Number.parseFloat(el.getAttribute("lon") || "");
    const dataB64 = getChildText(el, "data");
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !dataB64) continue;

    const mime = el.getAttribute("mime") || "image/webp";
    const eleAttr = el.getAttribute("ele");
    const eleVal = eleAttr !== null ? Number.parseFloat(eleAttr) : null;

    // 最寄りトラック点のインデックスを検索
    let nearestIdx = 0;
    let minDist = Number.POSITIVE_INFINITY;
    for (let j = 0; j < points.length; j += 1) {
      const d = haversineDistanceM(lat, lon, points[j].lat, points[j].lon);
      if (d < minDist) {
        minDist = d;
        nearestIdx = j;
      }
    }

    photos.push({
      id: el.getAttribute("id") || `photo-${i + 1}`,
      lat,
      lon,
      ele: Number.isFinite(eleVal) ? eleVal : points[nearestIdx].ele,
      takenAt: el.getAttribute("taken_at") || "",
      mime,
      width: Number.parseInt(el.getAttribute("width") || "0", 10) || null,
      height: Number.parseInt(el.getAttribute("height") || "0", 10) || null,
      caption: el.getAttribute("caption") || `写真 ${i + 1}`,
      url: base64ToBlobUrl(dataB64, mime),
      trackIndex: nearestIdx,
      distanceM: points[nearestIdx].distanceM,
    });
  }

  // 進行距離順に整列
  photos.sort((a, b) => a.trackIndex - b.trackIndex);

  // 立ち寄りメモ（<wpt>）を抽出して最寄りトラック点へ紐付け、ルート順に整列
  const wptEls = findElementsByLocalName(xmlDoc, "wpt");
  const waypoints = [];
  for (let i = 0; i < wptEls.length; i += 1) {
    const el = wptEls[i];
    const lat = Number.parseFloat(el.getAttribute("lat") || "");
    const lon = Number.parseFloat(el.getAttribute("lon") || "");
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleText = getChildText(el, "ele");
    const eleVal = eleText !== "" ? Number.parseFloat(eleText) : null;
    const name = getChildText(el, "name") || `メモ ${i + 1}`;
    const desc = getChildText(el, "desc") || "";
    const speechEls = findElementsByLocalName(el, "speech_text");
    const speechText = speechEls.length > 0 ? (speechEls[0].textContent || "").trim() : "";

    let nearestIdx = 0;
    let minDist = Number.POSITIVE_INFINITY;
    for (let j = 0; j < points.length; j += 1) {
      const d = haversineDistanceM(lat, lon, points[j].lat, points[j].lon);
      if (d < minDist) {
        minDist = d;
        nearestIdx = j;
      }
    }

    waypoints.push({
      id: `wpt-${i + 1}`,
      lat,
      lon,
      ele: Number.isFinite(eleVal) ? eleVal : points[nearestIdx].ele,
      name,
      desc,
      speechText,
      trackIndex: nearestIdx,
      distanceM: points[nearestIdx].distanceM,
    });
  }

  waypoints.sort((a, b) => a.trackIndex - b.trackIndex);

  return {
    filename,
    routeName,
    schemaVersion,
    elevationSource,
    points,
    photos,
    waypoints,
  };
}
