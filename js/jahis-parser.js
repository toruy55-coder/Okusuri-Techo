// JAHIS電子お薬手帳データ形式の本パースはjahis-parser-specialistが実サンプルで検証しながら実装する。
// 現時点ではプレースホルダーとして、rawTextを必ず保持したまま未解析状態を返す。
export function parseJahisText(rawText) {
  return {
    issuedAt: null,
    facilityName: null,
    medicines: null,
    parseStatus: "failed",
  };
}
