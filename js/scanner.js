// デコーダーはjsQRからZXing(グローバル`ZXing`、index.htmlでCDN読み込み)に移行した。
// 理由: (1)デコード性能が高く2・3枚目が読めない問題への対策になる
//       (2)QRコード規格の「構造的連接(Structured Append)」ヘッダーを取得できる。
//          処方箋の複数QRは1つのJAHISデータをこの機能で分割している場合があり、
//          「何枚目/全何枚」はデータ本文ではなくこのヘッダーにしか入っていない。
export async function startScanner(videoEl, canvasEl, onDecode) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
  });
  videoEl.srcObject = stream;
  await videoEl.play();

  const ctx = canvasEl.getContext("2d", { willReadFrequently: true });
  const reader = new ZXing.QRCodeReader();
  const hints = new Map();
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true);

  let rafId = null;
  let lastDecodeAt = 0;

  // 検出対象は中央の正方形だけ(画面のガイド枠と対応)。複数QRが同時に写り込んで
  // 特定の1枚ばかり検出される事故を防ぎ、1枚ずつ狙って読む運用にする。
  //
  // 実物の処方箋QRで検証したところ、高解像度のままでは読めず縮小すると読める
  // 個体があった(4枚中1枚)。そのため等倍で失敗したら1/2・1/3に縮小して再試行する。
  function tick(now) {
    rafId = requestAnimationFrame(tick);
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

      try {
        const luminance = new ZXing.HTMLCanvasElementLuminanceSource(canvasEl);
        const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(luminance));
        const result = reader.decode(bitmap, hints);
        onDecode(result.getText(), extractStructuredAppend(result));
        return;
      } catch (err) {
        // NotFoundException: このスケールでは読めなかった。次のスケールへ。
      } finally {
        reader.reset();
      }
    }
  }
  rafId = requestAnimationFrame(tick);

  return {
    stop() {
      if (rafId) cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

// 構造的連接ヘッダー(8bit: 上位4bit=何枚目-1, 下位4bit=全枚数-1)と、
// 同じ分割グループかを判定するためのパリティ値を取り出す。無ければ単独QR。
function extractStructuredAppend(result) {
  const md = result.getResultMetadata();
  if (!md || !md.has(ZXing.ResultMetadataType.STRUCTURED_APPEND_SEQUENCE)) {
    return null;
  }
  const seq = md.get(ZXing.ResultMetadataType.STRUCTURED_APPEND_SEQUENCE);
  const parity = md.has(ZXing.ResultMetadataType.STRUCTURED_APPEND_PARITY)
    ? md.get(ZXing.ResultMetadataType.STRUCTURED_APPEND_PARITY)
    : null;
  return {
    index: (seq >> 4) + 1,
    total: (seq & 0x0f) + 1,
    parity,
  };
}
