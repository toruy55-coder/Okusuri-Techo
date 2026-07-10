export async function startScanner(videoEl, canvasEl, onDecode) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
  });
  videoEl.srcObject = stream;
  await videoEl.play();

  const ctx = canvasEl.getContext("2d", { willReadFrequently: true });
  let rafId = null;

  // 1枚読んだら停止するのではなく、回し続けたまま検出するたびに呼び出す。
  // 同じ内容を連続で検出したときの重複防止は呼び出し側(app.js)の責務。
  //
  // jsQRは1フレームにつき1つのQRしか検出できない。処方箋のように複数のQRが
  // 並んで印刷されていて全部が画面に写ってしまうと、毎回同じ1〜2枚ばかりが
  // 検出されて他が読めない。そのため中央の正方形だけを切り出して検出対象にし、
  // 画面上のガイド枠(index.html/css参照)と合わせて「1枚ずつ寄せて読む」運用にする。
  function tick() {
    if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      const cropSize = Math.floor(Math.min(vw, vh) * 0.6);
      const sx = Math.floor((vw - cropSize) / 2);
      const sy = Math.floor((vh - cropSize) / 2);

      canvasEl.width = cropSize;
      canvasEl.height = cropSize;
      ctx.drawImage(videoEl, sx, sy, cropSize, cropSize, 0, 0, cropSize, cropSize);
      const imageData = ctx.getImageData(0, 0, cropSize, cropSize);
      const result = jsQR(imageData.data, imageData.width, imageData.height);
      if (result) {
        onDecode(result.data);
      }
    }
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  return {
    stop() {
      if (rafId) cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
