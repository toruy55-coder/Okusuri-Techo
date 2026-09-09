// JAHIS電子版お薬手帳データフォーマット仕様書Ver.2.5(2024年3月, JAHIS)に基づく最小パーサー。
// 各行(CRLF区切り)は "レコード番号,フィールド..." のカンマ区切り。
// 291(薬品服用注意)・301(用法)は先頭のRP番号で201(薬品)と同じ薬を指す。
const RECORD = {
  DISPENSE_DATE: "5", // 調剤等年月日レコード
  DISPENSE_FACILITY: "11", // 調剤-医療機関等レコード(薬局名)
  PRESCRIBE_FACILITY: "51", // 処方-医療機関レコード(処方元の医療機関名)
  DRUG: "201", // 薬品レコード
  DRUG_CAUTION: "291", // 薬品服用注意レコード
  DOSAGE: "301", // 用法レコード
  SPLIT_CONTROL: "911", // 分割制御レコード(1枚の処方箋が複数QRに分かれる場合、各QRの末尾に必ず出力される)
};

function splitRecords(rawText) {
  return rawText
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

// 西暦8桁(YYYYMMDD)または和暦7桁(元号記号+YY+MM+DD)を YYYY-MM-DD に変換
function parseDate(value) {
  if (!value) return null;
  if (/^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  const eraMatch = value.match(/^([MTSHR])(\d{2})(\d{2})(\d{2})$/);
  if (eraMatch) {
    const eraStartYear = { M: 1868, T: 1912, S: 1926, H: 1989, R: 2019 }[eraMatch[1]];
    const year = eraStartYear + Number(eraMatch[2]) - 1;
    return `${year}-${eraMatch[3]}-${eraMatch[4]}`;
  }
  return null;
}

function emptyResult() {
  return {
    issuedAt: null,
    facilityName: null, // 調剤を行った薬局名(レコード11)
    clinicName: null, // 処方元の医療機関名(レコード51)
    medicines: null,
    parseStatus: "failed",
    // 1枚の処方箋データが複数QRに分割されている場合の911レコード由来の情報。
    // 分割されていないQRや解析できなかった場合はnull。
    segment: null,
  };
}

export function parseJahisText(rawText) {
  try {
    const lines = splitRecords(rawText);
    if (lines.length === 0) {
      return emptyResult();
    }

    // バージョンレコード(JAHISTC..)は仕様上あるはずだが、分割QRの実装によっては
    // 省略されているケースも見られたため、無くても他のレコードは処理を続ける。
    const result = emptyResult();
    const drugsByRp = new Map();
    let sawKnownRecord = false;

    for (const line of lines) {
      const fields = line.split(",");
      switch (fields[0]) {
        case RECORD.DISPENSE_DATE:
          result.issuedAt = parseDate(fields[1]);
          sawKnownRecord = true;
          break;
        case RECORD.DISPENSE_FACILITY:
          result.facilityName = fields[1] || result.facilityName;
          sawKnownRecord = true;
          break;
        case RECORD.PRESCRIBE_FACILITY:
          result.clinicName = fields[1] || result.clinicName;
          sawKnownRecord = true;
          break;
        case RECORD.DRUG: {
          const rp = fields[1];
          const med = drugsByRp.get(rp) || {};
          med.name = fields[2] || null;
          med.quantity = fields[3] || null;
          med.unit = fields[4] || null;
          drugsByRp.set(rp, med);
          sawKnownRecord = true;
          break;
        }
        case RECORD.DRUG_CAUTION: {
          const rp = fields[1];
          const med = drugsByRp.get(rp) || {};
          med.caution = fields[2] || null;
          drugsByRp.set(rp, med);
          sawKnownRecord = true;
          break;
        }
        case RECORD.DOSAGE: {
          const rp = fields[1];
          const med = drugsByRp.get(rp) || {};
          med.dosageText = fields[2] || null;
          med.days = fields[3] || null;
          med.daysUnit = fields[4] || null; // 調剤単位(日分/回分/調剤 等)
          drugsByRp.set(rp, med);
          sawKnownRecord = true;
          break;
        }
        case RECORD.SPLIT_CONTROL:
          result.segment = {
            groupId: fields[1] || null,
            totalParts: fields[2] ? Number(fields[2]) : null,
            partIndex: fields[3] ? Number(fields[3]) : null,
          };
          break;
        default:
          break;
      }
    }

    if (drugsByRp.size > 0) {
      result.medicines = Array.from(drugsByRp.values());
    }

    if (!sawKnownRecord) {
      result.parseStatus = "failed";
    } else if (result.issuedAt && result.facilityName && result.medicines) {
      result.parseStatus = "ok";
    } else {
      result.parseStatus = "partial";
    }

    return result;
  } catch (err) {
    console.error("JAHIS parse error:", err);
    return emptyResult();
  }
}
