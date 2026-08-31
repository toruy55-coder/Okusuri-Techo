// デコーダーはjsQRからZXing(グローバル`ZXing`、index.htmlでCDN読み込み)に移行した。
// 理由: (1)デコード性能が高く2・3枚目が読めない問題への対策になる
//       (2)QRコード規格の「構造的連接(Structured Append)」ヘッダーを取得できる。
//          処方箋の複数QRは1つのJAHISデータをこの機能で分割している場合があり、
//          「何枚目/全何枚」はデータ本文ではなくこのヘッダーにしか入っていない。
import { decodeLuminanceSource } from "./qr-decode.js?v=12";

export async function startScanner(videoEl, canvasEl, onDecode) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
  });
  videoEl.srcObject = stream;
  await videoEl.play();

  const ctx = canvasEl.getContext("2d", { willReadFrequently: true });

  let rafId = null;
  let lastDecodeAt = 0;
  // PDF解析中はデコードを止めてCPUを空ける(カメラ映像とストリームはそのまま)
  let paused = false;

  // 検出対象は中央の正方形だけ(画面のガイド枠と対応)。複数QRが同時に写り込んで
  // 特定の1枚ばかり検出される事故を防ぎ、1枚ずつ狙って読む運用にする。
  //
  // 実物の処方箋QRで検証したところ、高解像度のままでは読めず縮小すると読める
  // 個体があった(4枚中1枚)。そのため等倍で失敗したら1/2・1/3に縮小して再試行する。
  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (paused) return;
    if (videoEl.readyState !== videoEl.HAVE_ENOUGH_DATA) return;
    if (now - lastDecodeAt < 200) return;
    lastDecodeAt = now;

    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const cropSize = Math.floor(Math.min(vw, vh) * 0.6);
    const sx = Math.floor((vw - cropSize) / 2);
    const sy = Math.floor((vh - cropSize) / 2);

    for (const scale of [1, 2, 3]) {
      const size = Math.floor(cropSize / scale);
      canvasEl.width = size;
      canvasEl.height = size;
      ctx.drawImage(videoEl, sx, sy, cropSize, cropSize, 0, 0, size, size);

      const found = decodeLuminanceSource(new ZXing.HTMLCanvasElementLuminanceSource(canvasEl));
      if (found) {
        onDecode(found.text, found.sa);
        return;
      }
    }
  }
  rafId = requestAnimationFrame(tick);

  return {
    stop() {
      if (rafId) cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
  };
}
