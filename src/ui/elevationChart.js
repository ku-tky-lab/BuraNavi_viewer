/**
 * 連動標高プロファイル Canvas 描画モジュール（SPEC-004）。
 * 再生ページ下部・全行程解析ページの双方で再利用する。
 */

export function drawElevationChart(canvas, points, currentIndex = -1, photos = []) {
  if (!canvas || !points || points.length < 2) return;

  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  const pad = { top: 10, right: 12, bottom: 20, left: 44 };
  const plotW = Math.max(1, w - pad.left - pad.right);
  const plotH = Math.max(1, h - pad.top - pad.bottom);

  const eles = points.map((p) => p.ele).filter((e) => e !== null && Number.isFinite(e));
  if (eles.length < 2) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "12px sans-serif";
    ctx.fillText("標高データがありません", pad.left, h / 2);
    return;
  }

  const minEle = Math.min(...eles);
  const maxEle = Math.max(...eles);
  const eleRange = Math.max(10, maxEle - minEle);
  const totalDist = Math.max(1, points[points.length - 1].distanceM);

  const xOf = (distM) => pad.left + (distM / totalDist) * plotW;
  const yOf = (ele) => pad.top + plotH - ((ele - minEle) / eleRange) * plotH;

  // グリッド線とY軸ラベル
  ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
  ctx.fillStyle = "#94a3b8";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 2; i += 1) {
    const ratio = i / 2;
    const eleVal = minEle + eleRange * ratio;
    const y = yOf(eleVal);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(eleVal)}m`, pad.left - 6, y + 3);
  }

  // 標高塗りつぶしパス
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.ele === null) continue;
    const x = xOf(p.distanceM);
    const y = yOf(p.ele);
    if (!started) {
      ctx.moveTo(x, pad.top + plotH);
      ctx.lineTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.lineTo(xOf(totalDist), pad.top + plotH);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  grad.addColorStop(0, "rgba(56, 189, 248, 0.45)");
  grad.addColorStop(1, "rgba(56, 189, 248, 0.04)");
  ctx.fillStyle = grad;
  ctx.fill();

  // 標高折れ線
  ctx.beginPath();
  started = false;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.ele === null) continue;
    const x = xOf(p.distanceM);
    const y = yOf(p.ele);
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = 2;
  ctx.stroke();

  // 写真地点ドット
  if (photos && photos.length > 0) {
    ctx.fillStyle = "#f59e0b";
    for (const ph of photos) {
      const pt = points[ph.trackIndex];
      if (!pt || pt.ele === null) continue;
      ctx.beginPath();
      ctx.arc(xOf(pt.distanceM), yOf(pt.ele), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 現在再生位置インジケータ
  if (currentIndex >= 0 && currentIndex < points.length) {
    const cur = points[currentIndex];
    const cx = xOf(cur.distanceM);
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, pad.top);
    ctx.lineTo(cx, pad.top + plotH);
    ctx.stroke();

    if (cur.ele !== null) {
      ctx.fillStyle = "#f43f5e";
      ctx.beginPath();
      ctx.arc(cx, yOf(cur.ele), 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // X軸ラベル（距離）
  ctx.fillStyle = "#94a3b8";
  ctx.textAlign = "center";
  ctx.fillText("0 km", pad.left, h - 4);
  ctx.fillText(`${(totalDist / 2000).toFixed(1)} km`, pad.left + plotW / 2, h - 4);
  ctx.fillText(`${(totalDist / 1000).toFixed(1)} km`, w - pad.right - 12, h - 4);
}
