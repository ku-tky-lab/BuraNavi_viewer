/**
 * 全行程解析エンジン（SPEC-005）。
 * 標高デッドバンド（5.0m）、階段換算（0.18m/段, 3.0m/階）、
 * ACSM 歩行代謝式ベースの METs / エクササイズ量 (Ex) / 消費カロリー、
 * および 1km ラップ分析を純粋関数として提供する。
 */

export const STAIR_STEP_HEIGHT_M = 0.18;
export const FLOOR_HEIGHT_M = 3.0;
export const ELEVATION_DEADBAND_M = 5.0;
export const DEFAULT_WEIGHT_KG = 70.0;

/**
 * デッドバンド方式で累積獲得標高（上り）と累積下降標高（下り）を算出する。
 * ブラナビ本体 backend/services/dem_service.py と同一アルゴリズム。
 */
export function computeElevationGainLoss(elevations, deadbandM = ELEVATION_DEADBAND_M) {
  if (!elevations || elevations.length < 2) {
    return { gainM: 0, lossM: 0 };
  }
  let gain = 0;
  let loss = 0;
  let ref = elevations[0];
  for (let i = 1; i < elevations.length; i += 1) {
    const v = elevations[i];
    const diff = v - ref;
    if (diff >= deadbandM) {
      gain += diff;
      ref = v;
    } else if (diff <= -deadbandM) {
      loss += -diff;
      ref = v;
    }
  }
  return {
    gainM: Math.round(gain * 10) / 10,
    lossM: Math.round(loss * 10) / 10,
  };
}

/**
 * 速度（m/min）と勾配（小数: 上り正・下り負）から ACSM 歩行式ベースで METs を算出する。
 */
export function computeSegmentMets(speedMPerMin, grade) {
  if (!Number.isFinite(speedMPerMin) || speedMPerMin <= 1.0) {
    return 1.3; // 停止・小休止相当
  }
  // 異常なGPSジャンプ（12km/h超）は上限クリップ
  const clampedSpeed = Math.min(speedMPerMin, 200.0);
  const clampedGrade = Math.max(-0.35, Math.min(0.45, grade));
  const vo2 = 3.5 + 0.1 * clampedSpeed + 1.8 * clampedSpeed * clampedGrade;
  const mets = vo2 / 3.5;
  return Math.max(2.0, Math.min(15.0, mets));
}

/**
 * エクササイズ量 (Ex) と体重 (kg) から消費カロリー (kcal) を算出する。
 */
export function computeCaloriesKcal(totalEx, weightKg = DEFAULT_WEIGHT_KG) {
  const safeWeight = Math.max(20, Math.min(200, Number(weightKg) || DEFAULT_WEIGHT_KG));
  return Math.round(totalEx * safeWeight * 1.05);
}

/**
 * 全行程の詳細解析を実行する。
 * @param {Array} points parseViewerGpxDocument の points
 * @param {number} weightKg 体重(kg)
 */
export function analyzeTrack(points, weightKg = DEFAULT_WEIGHT_KG) {
  if (!points || points.length === 0) {
    throw new Error("解析対象のトラックポイントが空です。");
  }

  const totalDistanceM = points[points.length - 1].distanceM;
  const first = points[0];
  const last = points[points.length - 1];
  const totalDurationSec =
    first.timeMs !== null && last.timeMs !== null
      ? Math.max(0, (last.timeMs - first.timeMs) / 1000)
      : 0;

  const validEles = points.map((p) => p.ele).filter((e) => e !== null && Number.isFinite(e));
  const hasElevation = validEles.length > 0;
  const maxEleM = hasElevation ? Math.max(...validEles) : null;
  const minEleM = hasElevation ? Math.min(...validEles) : null;
  const elevationSpanM =
    maxEleM !== null && minEleM !== null ? Math.round((maxEleM - minEleM) * 10) / 10 : null;

  // セグメント単位で累積獲得・下降標高を算出して合算（セグメント跨ぎの標高ジャンプを除外）
  let gainM = 0;
  let lossM = 0;
  if (hasElevation) {
    const segEleBuckets = new Map();
    for (const p of points) {
      if (p.ele === null || !Number.isFinite(p.ele)) continue;
      const segKey = p.segmentIndex ?? 0;
      if (!segEleBuckets.has(segKey)) segEleBuckets.set(segKey, []);
      segEleBuckets.get(segKey).push(p.ele);
    }
    for (const bucket of segEleBuckets.values()) {
      const segGL = computeElevationGainLoss(bucket);
      gainM += segGL.gainM;
      lossM += segGL.lossM;
    }
    gainM = Math.round(gainM * 10) / 10;
    lossM = Math.round(lossM * 10) / 10;
  }

  const stairsUp = Math.round(gainM / STAIR_STEP_HEIGHT_M);
  const stairsDown = Math.round(lossM / STAIR_STEP_HEIGHT_M);
  const floorsUp = Math.round((gainM / FLOOR_HEIGHT_M) * 10) / 10;

  // 区間ごとの移動時間・METs・Ex・1kmラップ集計
  let movingSec = 0;
  let totalEx = 0;
  let weightedMetsSum = 0;
  let weightedTimeSum = 0;
  let maxMets = 0;

  const laps = [];
  let lapIndex = 1;
  let lapStartDist = 0;
  let lapTimeAccumSec = 0;
  let lapEles = first.ele !== null ? [first.ele] : [];
  let lapWeightedMets = 0;
  let lapTimeSec = 0;

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const prevSeg = prev.segmentIndex ?? 0;
    const currSeg = curr.segmentIndex ?? 0;
    const sameSegment = prevSeg === currSeg;

    if (sameSegment) {
      const segDistM = Math.max(0, curr.distanceM - prev.distanceM);
      const segSec =
        prev.timeMs !== null && curr.timeMs !== null
          ? Math.max(0, (curr.timeMs - prev.timeMs) / 1000)
          : 0;

      if (curr.ele !== null) {
        lapEles.push(curr.ele);
      }

      if (segSec > 0 && segSec < 1800) {
        lapTimeAccumSec += segSec;
        const speedMPerMin = (segDistM / segSec) * 60;
        const isMoving = speedMPerMin >= 10.0; // 約 0.6 km/h 以上を移動とみなす
        if (isMoving) {
          movingSec += segSec;
        }
        const dEle =
          prev.ele !== null && curr.ele !== null ? curr.ele - prev.ele : 0;
        const grade = segDistM >= 2.0 ? dEle / segDistM : 0;
        const mets = isMoving ? computeSegmentMets(speedMPerMin, grade) : 1.3;

        totalEx += mets * (segSec / 3600);
        if (isMoving) {
          weightedMetsSum += mets * segSec;
          weightedTimeSum += segSec;
          if (mets > maxMets) maxMets = mets;
          lapWeightedMets += mets * segSec;
          lapTimeSec += segSec;
        }
      }
    }

    // 1km 到達または最終点でラップを確定
    const isLast = i === points.length - 1;
    if (curr.distanceM - lapStartDist >= 1000 || (isLast && curr.distanceM - lapStartDist >= 50)) {
      const lapDistM = curr.distanceM - lapStartDist;
      const lapDurationSec = lapTimeAccumSec;
      const lapGainLoss =
        lapEles.length >= 2
          ? computeElevationGainLoss(lapEles, 2.0)
          : { gainM: 0, lossM: 0 };
      const paceSecPerKm = lapDistM > 0 && lapDurationSec > 0 ? (lapDurationSec / lapDistM) * 1000 : null;

      laps.push({
        lap: lapIndex,
        distanceM: Math.round(lapDistM),
        durationSec: Math.round(lapDurationSec),
        paceSecPerKm: paceSecPerKm !== null ? Math.round(paceSecPerKm) : null,
        gainM: lapGainLoss.gainM,
        lossM: lapGainLoss.lossM,
        avgMets:
          lapTimeSec > 0 ? Math.round((lapWeightedMets / lapTimeSec) * 10) / 10 : null,
      });

      lapIndex += 1;
      lapStartDist = curr.distanceM;
      lapTimeAccumSec = 0;
      lapEles = curr.ele !== null ? [curr.ele] : [];
      lapWeightedMets = 0;
      lapTimeSec = 0;
    }
  }

  const avgSpeedKmh =
    movingSec > 0
      ? Math.round(((totalDistanceM / 1000) / (movingSec / 3600)) * 10) / 10
      : totalDurationSec > 0
        ? Math.round(((totalDistanceM / 1000) / (totalDurationSec / 3600)) * 10) / 10
        : 0;

  const avgMets =
    weightedTimeSum > 0 ? Math.round((weightedMetsSum / weightedTimeSum) * 10) / 10 : 0;
  const roundedEx = Math.round(totalEx * 100) / 100;

  return {
    totalDistanceM: Math.round(totalDistanceM),
    totalDurationSec: Math.round(totalDurationSec),
    movingSec: Math.round(movingSec),
    avgSpeedKmh,
    startedAt: first.time,
    endedAt: last.time,
    hasElevation,
    maxEleM: maxEleM !== null ? Math.round(maxEleM * 10) / 10 : null,
    minEleM: minEleM !== null ? Math.round(minEleM * 10) / 10 : null,
    elevationSpanM,
    gainM,
    lossM,
    stairsUp,
    stairsDown,
    floorsUp,
    avgMets,
    maxMets: Math.round(maxMets * 10) / 10,
    totalEx: roundedEx,
    caloriesKcal: computeCaloriesKcal(roundedEx, weightKg),
    laps,
  };
}
