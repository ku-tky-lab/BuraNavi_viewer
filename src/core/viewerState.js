/**
 * ビューアーの初期設定定数およびファイル切替リセット計画（SPEC-009 / SPEC-010 / SPEC-011）。
 * DOM 依存を持たない純粋 ES Module として公開する。
 */

import { DEFAULT_WEIGHT_KG } from "./analytics.js";

/** デフォルト地図タイル（OpenStreetMap） */
export const DEFAULT_BASEMAP = "osm";
/** デフォルト再生速度（2x） */
export const DEFAULT_PLAYBACK_SPEED = 2;
/** 写真・メモ自動表示停止のデフォルト秒数 */
export const DEFAULT_PHOTO_DWELL_SEC = 3;
/** 写真・メモ到達時の自動一時停止デフォルト */
export const DEFAULT_AUTO_PAUSE_PHOTO = false;
/** 写真カードサイズ倍率のデフォルトインデックス（1.0x 相当） */
export const DEFAULT_PHOTO_SCALE_INDEX = 2;
/** デフォルト表示ページ（ルート再生） */
export const DEFAULT_PAGE = "replay";
/** 起動時オープニング動画パス */
export const OPENING_VIDEO_PATH = "./assets/opening.mp4";

/**
 * 別 GPX ファイル読込時の「維持する設定」と「初期化する操作状態」を返す純粋関数。
 * @param {object} [preservedPrefs] 現在ユーザーが使用中の設定値
 * @returns {{ preserved: object, reset: object }} ファイル切替リセット計画
 */
export function createFileReloadResetPlan(preservedPrefs = {}) {
  return {
    preserved: {
      basemap: preservedPrefs.basemap ?? DEFAULT_BASEMAP,
      playbackSpeed: preservedPrefs.playbackSpeed ?? DEFAULT_PLAYBACK_SPEED,
      weightKg: preservedPrefs.weightKg ?? DEFAULT_WEIGHT_KG,
      theme: preservedPrefs.theme ?? "dark",
    },
    reset: {
      activePage: DEFAULT_PAGE,
      currentIndex: 0,
      isPlaying: false,
      autoPausePhoto: DEFAULT_AUTO_PAUSE_PHOTO,
      photoDwellSec: DEFAULT_PHOTO_DWELL_SEC,
      photoCardHidden: true,
      resetPhotoCardPosition: true,
      photoScaleIndex: DEFAULT_PHOTO_SCALE_INDEX,
      closeModals: true,
      clearFileInputs: true,
    },
  };
}
