// スキャナで取り込んだPDF(QRコードが印刷されている)からQRコードを読み取るモジュール。
//
// カメラ(scanner.js)との違いは「1枚の画像の中に複数のQRコードが同時に写っている」こと。
// ZXingのUMDビルドには複数バーコード読み取り(GenericMultipleBarcodeReader)が含まれて
// いないため、自前で以下の手順を踏む:
//   1. pdf.jsでページを高解像度でcanvasに描画し、グレースケール配列にする
//   2. 濃いピクセルのかたまり(連結成分)からQRコードらしい正方形の候補領域を切り出す
//   3. 候補領域だけをZXingの単体QRリーダーでデコードする
//
// ページ全体を一度にデコードさせる方式は実測で失敗する(A4の中の小さなQRは検出できず、
// 隣のQRが部分的に写り込んだ切り抜きも検出が壊れる)。候補領域に絞ることでこれを避ける。

import { decodeLuminanceSource } from "./qr-decode.js?v=12";

const PDFJS_VERSION = "3.11.174";
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/legacy/build/`;

// 解析に使うページ画像の長辺(px)。1回目で読み切れなければ2回目を高解像度で試す。
//
// 複合機が白黒2値・400dpiで取り込んだ実物の処方箋(A4に5分割QR)で計測したところ、
// 長辺2600pxでは5個中1個しか読めず、3200pxで5個中5個読めた。pdf.jsがcanvasへ縮小描画
// するときの間引きでQRのモジュールが潰れるためで、余裕を見て3400pxを既定とする。
// 2回目の4600pxはA4で約15.3M画素。端末によってはcanvasの上限に当たるが、
// その場合も1回目の結果は残る。
const PAGE_SIDES = [3400, 4600];
// 候補領域の探索を行う縮小画像の短辺の目安(処理を軽くするため)
const ANALYSIS_SHORT_SIDE = 800;
// 等倍で読めないQRがある(印刷・スキャン品質による)。scanner.jsと同様に縮小して再試行する。
const DECODE_SCALES = [1, 2, 3];
// 候補領域が多すぎる場合(文字だらけのページ等)に打ち切る上限
const MAX_CANDIDATES = 16;

// ---- ここから下は純粋関数(DOM非依存)。Node上で単体テストできる ----

// canvasのImageData(RGBA)を輝度1バイト/画素の配列にする
export function toGray(imageData) {
  const { data, width, height } = imageData;
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0; i < width * height; i++) {
    // ITU-R BT.601。透明画素は白紙とみなす。
    const a = data[i * 4 + 3] / 255;
    const r = data[i * 4] * a + 255 * (1 - a);
    const g = data[i * 4 + 1] * a + 255 * (1 - a);
    const b = data[i * 4 + 2] * a + 255 * (1 - a);
    gray[i] = (r * 306 + g * 601 + b * 117) >> 10;
  }
  return { data: gray, width, height };
}

// 矩形を切り出し、1/scaleに面積平均で縮小した輝度配列を返す
export function cropAndShrink(gray, box, scale) {
  const w = Math.max(1, Math.floor(box.w / scale));
  const h = Math.max(1, Math.floor(box.h / scale));
  const out = new Uint8ClampedArray(w * h);
  const stepX = box.w / w;
  const stepY = box.h / h;
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(box.y + y * stepY);
    const sy1 = Math.max(sy0 + 1, Math.floor(box.y + (y + 1) * stepY));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(box.x + x * stepX);
      const sx1 = Math.max(sx0 + 1, Math.floor(box.x + (x + 1) * stepX));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1 && sy < gray.height; sy++) {
        for (let sx = sx0; sx < sx1 && sx < gray.width; sx++) {
          sum += gray.data[sy * gray.width + sx];
          count++;
        }
      }
      out[y * w + x] = count > 0 ? sum / count : 255;
    }
  }
  return { data: out, width: w, height: h };
}

// 黒を1画素細らせる(3x3の最大値フィルタ)。
// 複合機・スキャナが白黒2値で取り込んだPDFでは、インクのにじみと2値化のせいで
// QRの黒モジュールが太り、隣のモジュールとくっついてデコードできなくなる。
// 実物のScanSnap出力(400dpi・1bit)で、この処理を入れないと5個中0個、
// 入れると5個中5個読めることを確認している。
export function thinDark(image) {
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x < width - 1 ? x + 1 : width - 1;
      let max = 0;
      for (const row of [yPrev, y, yNext]) {
        for (const col of [xPrev, x, xNext]) {
          const v = data[row * width + col];
          if (v > max) max = v;
        }
      }
      out[y * width + x] = max;
    }
  }
  return { data: out, width, height };
}

// 大津の二値化しきい値
export function otsuThreshold(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.data.length; i++) hist[gray.data[i]]++;
  const total = gray.data.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

// QRコードらしい「インクが密なかたまり」の候補矩形を、元画像の座標系で返す。
// 面積の大きい順。
export function findQrCandidates(gray) {
  const shrink = Math.max(1, Math.round(Math.min(gray.width, gray.height) / ANALYSIS_SHORT_SIDE));
  const small = shrink === 1
    ? gray
    : cropAndShrink(gray, { x: 0, y: 0, w: gray.width, h: gray.height }, shrink);
  const threshold = otsuThreshold(small);

  // 4x4画素のセル単位で「暗い画素の割合」を見る。QRコードは約半分が黒。
  const cell = 4;
  const cols = Math.floor(small.width / cell);
  const rows = Math.floor(small.height / cell);
  const dense = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let dark = 0;
      for (let y = cy * cell; y < (cy + 1) * cell; y++) {
        for (let x = cx * cell; x < (cx + 1) * cell; x++) {
          if (small.data[y * small.width + x] <= threshold) dark++;
        }
      }
      dense[cy * cols + cx] = dark / (cell * cell) >= 0.15 ? 1 : 0;
    }
  }

  // 連結成分(8近傍)のラベリング
  const label = new Int32Array(cols * rows).fill(-1);
  const boxes = [];
  const stack = [];
  for (let start = 0; start < dense.length; start++) {
    if (dense[start] === 0 || label[start] !== -1) continue;
    const id = boxes.length;
    const box = { minX: cols, minY: rows, maxX: -1, maxY: -1, cells: 0 };
    stack.push(start);
    label[start] = id;
    while (stack.length > 0) {
      const p = stack.pop();
      const px = p % cols;
      const py = (p - px) / cols;
      box.cells++;
      if (px < box.minX) box.minX = px;
      if (px > box.maxX) box.maxX = px;
      if (py < box.minY) box.minY = py;
      if (py > box.maxY) box.maxY = py;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (dense[n] === 1 && label[n] === -1) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
    }
    boxes.push(box);
  }

  // 元画像の座標に戻し、小さすぎるものを捨てる。
  // QRコードは短辺がページ短辺の3%以上あるという前提(本文の文字行を除外するため)。
  const toSource = cell * shrink;
  const minSide = Math.max(48, Math.min(gray.width, gray.height) * 0.03);
  return boxes
    .map((b) => ({
      x: b.minX * toSource,
      y: b.minY * toSource,
      w: (b.maxX - b.minX + 1) * toSource,
      h: (b.maxY - b.minY + 1) * toSource,
    }))
    .filter((b) => Math.min(b.w, b.h) >= minSide)
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .slice(0, MAX_CANDIDATES);
}

// 候補矩形から、実際にデコードを試す領域を組み立てる。
// (1) 矩形そのもの。まず余白をほとんど付けずに切り出す。QRが数mm間隔で並んで印刷されて
//     いる場合、大きな余白を付けると隣のQRが写り込んで検出が壊れるため。
//     クワイエットゾーンはdecodeRegion側で白を合成して確保する。
// (2) 続いて広めの余白付き。密度解析がQRの外周を取りこぼした場合の保険。
// (3) 横長・縦長の場合は、QRが複数くっついて1つの成分になった可能性があるので、
//     長辺方向に正方形の窓を半分ずつずらしながら切り出す
const REGION_MARGINS = [0.04, 0.2];

export function expandRegions(box, imageWidth, imageHeight) {
  const regions = [];
  const push = (x, y, w, h) => {
    for (const margin of REGION_MARGINS) {
      const m = Math.max(2, Math.min(w, h) * margin);
      const x0 = Math.max(0, Math.floor(x - m));
      const y0 = Math.max(0, Math.floor(y - m));
      const x1 = Math.min(imageWidth, Math.ceil(x + w + m));
      const y1 = Math.min(imageHeight, Math.ceil(y + h + m));
      if (x1 - x0 > 0 && y1 - y0 > 0) regions.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  };

  push(box.x, box.y, box.w, box.h);

  const side = Math.min(box.w, box.h);
  const long = Math.max(box.w, box.h);
  if (long > side * 1.4) {
    const horizontal = box.w > box.h;
    const step = Math.max(1, Math.floor(side / 2));
    for (let off = 0; off < long - side + step; off += step) {
      const o = Math.min(off, long - side);
      if (horizontal) push(box.x + o, box.y, side, side);
      else push(box.x, box.y + o, side, side);
    }
  }
  return regions;
}

// 切り出した画像の周囲に白い余白を合成する。QRコードの検出には規格上4モジュール分の
// クワイエットゾーンが要るが、紙面から実寸で取ると隣のQRを巻き込むため白で作る。
export function withWhiteBorder(image, pad) {
  const width = image.width + pad * 2;
  const height = image.height + pad * 2;
  const data = new Uint8ClampedArray(width * height).fill(255);
  for (let y = 0; y < image.height; y++) {
    data.set(image.data.subarray(y * image.width, (y + 1) * image.width), (y + pad) * width + pad);
  }
  return { data, width, height };
}

// ---- ここから下はZXing(グローバル)に依存する ----

export function decodeRegion(gray, region) {
  const cropped = cropAndShrink(gray, region, 1);
  // まず原画のまま、だめなら黒を細らせて再挑戦する(白黒2値スキャンのつぶれ対策)。
  for (const variant of [cropped, thinDark(cropped)]) {
    for (const scale of DECODE_SCALES) {
      if (Math.floor(Math.min(variant.width, variant.height) / scale) < 20) break;
      const shrunk = scale === 1
        ? variant
        : cropAndShrink(variant, { x: 0, y: 0, w: variant.width, h: variant.height }, scale);
      const padded = withWhiteBorder(
        shrunk,
        Math.max(4, Math.round(Math.min(shrunk.width, shrunk.height) * 0.1)),
      );
      const found = decodeLuminanceSource(
        new ZXing.RGBLuminanceSource(padded.data, padded.width, padded.height),
      );
      if (found) return found;
    }
  }
  return null;
}

// 1ページ分の画像から、見つかったQRコードを全て返す(同一内容は1つにまとめる)
export function decodeAllQrCodes(gray) {
  const byText = new Map();
  for (const box of findQrCandidates(gray)) {
    for (const region of expandRegions(box, gray.width, gray.height)) {
      const found = decodeRegion(gray, region);
      if (found && !byText.has(found.text)) {
        byText.set(found.text, found);
      }
    }
  }
  return [...byText.values()];
}

// 読み取れたQRを「構造的連接のグループ」単位にまとめる。
// 連接情報を持たないQRは、それ単体で1件とみなす。
export function groupDecodedResults(results) {
  const groups = new Map();
  const singles = [];
  for (const result of results) {
    if (!result.sa) {
      singles.push({ total: 1, parts: new Map([[1, result.text]]) });
      continue;
    }
    const key = `${result.sa.total}:${result.sa.parity}`;
    let group = groups.get(key);
    if (!group) {
      group = { total: result.sa.total, parts: new Map() };
      groups.set(key, group);
    }
    if (!group.parts.has(result.sa.index)) {
      group.parts.set(result.sa.index, result.text);
    }
  }
  return [...groups.values(), ...singles];
}

// ---- ここから下はブラウザ専用(pdf.js) ----

let pdfjsPromise = null;

function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsPromise) {
    pdfjsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${PDFJS_BASE}pdf.min.js`;
      script.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}pdf.worker.min.js`;
        resolve(window.pdfjsLib);
      };
      script.onerror = () => {
        pdfjsPromise = null;
        reject(new Error("pdf.jsの読み込みに失敗しました"));
      };
      document.head.appendChild(script);
    });
  }
  return pdfjsPromise;
}

// PDFファイルから全ページ分のQRコードを読み取る。
// onProgress(pageNumber, totalPages, attempt) は解析を始めるたびに呼ばれる
// (attemptは1回目=1、高解像度でのやり直し=2)。
export async function decodeQrCodesFromPdf(file, onProgress) {
  const pdfjsLib = await loadPdfJs();
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const byText = new Map();

  // ページを指定の長辺で描画し、見つかったQRを byText に足す
  async function scanPage(page, maxSide) {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(8, maxSide / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    // 透明部分を白紙として扱うため、先に白で塗る
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const gray = toGray(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const found = decodeAllQrCodes(gray);
    for (const item of found) {
      if (!byText.has(item.text)) byText.set(item.text, item);
    }
    return found;
  }

  // 1個も読めなかった、または分割QRが欠けている場合は解像度を上げてやり直す価値がある
  function isIncomplete(found) {
    if (found.length === 0) return true;
    return groupDecodedResults(found).some((group) => group.parts.size < group.total);
  }

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      for (const [attempt, maxSide] of PAGE_SIDES.entries()) {
        if (onProgress) onProgress(pageNumber, pdf.numPages, attempt + 1);
        // 解析は同期処理で数秒掛かる。進捗表示を描画させるため一度制御を返す。
        await new Promise((resolve) => setTimeout(resolve, 0));
        try {
          if (!isIncomplete(await scanPage(page, maxSide))) break;
        } catch (err) {
          // 高解像度側でcanvasの確保に失敗することがある。1回目の結果は残す。
          console.error(`PDF ${pageNumber}ページ目の解析に失敗(長辺${maxSide}px):`, err);
          if (attempt === 0) throw err;
        }
      }
      page.cleanup();
    }
  } finally {
    await pdf.destroy();
    canvas.width = 0;
    canvas.height = 0;
  }

  return [...byText.values()];
}
