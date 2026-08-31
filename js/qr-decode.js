// ZXingでQRコードを1つデコードする共通処理。カメラ(scanner.js)とPDF(pdf-qr.js)の両方から使う。
// グローバルの`ZXing`(index.htmlでCDNから読み込み)に依存する。

// JAHIS電子版お薬手帳データフォーマットの文字コードはShift_JIS。
// ZXingは各QRごとに文字コードを自動判定するため、判定を外して文字化けすることがある。
// 実物の処方箋(5分割QR)で、3個目だけがShift_JIS以外と判定され、
// 半角カタカナの製薬会社名が、別の漢字2文字+置換文字(U+FFFD)に化ける例を確認している。
// 自動判定の結果に置換文字(U+FFFD)が混じったときだけShift_JISを指定して読み直す。
const FALLBACK_CHARSET = "SJIS";
const REPLACEMENT_CHAR = "�";

function decodeOnce(source, charset) {
  const reader = new ZXing.QRCodeReader();
  const hints = new Map();
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
  if (charset) {
    hints.set(ZXing.DecodeHintType.CHARACTER_SET, charset);
  }
  try {
    const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source));
    return reader.decode(bitmap, hints);
  } catch (err) {
    // このソースでは読めなかった(NotFoundException等)
    return null;
  } finally {
    reader.reset();
  }
}

function countReplacementChars(text) {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === REPLACEMENT_CHAR) count++;
  }
  return count;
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

// 読めたら { text, sa } を、読めなければ null を返す。
export function decodeLuminanceSource(source) {
  const result = decodeOnce(source, null);
  if (!result) return null;

  let text = result.getText();
  if (countReplacementChars(text) > 0) {
    const retried = decodeOnce(source, FALLBACK_CHARSET);
    if (retried && countReplacementChars(retried.getText()) < countReplacementChars(text)) {
      text = retried.getText();
    }
  }
  return { text, sa: extractStructuredAppend(result) };
}
