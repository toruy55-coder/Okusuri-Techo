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
  function tick() {
    if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
      canvasEl.width = videoEl.videoWidth;
      canvasEl.height = videoEl.videoHeight;
      ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
      const imageData = ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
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
