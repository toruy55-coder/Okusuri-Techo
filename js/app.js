import { watchAuthState, login, logout, onRedirectError } from "./auth.js?v=12";
import { startScanner } from "./scanner.js?v=12";
import { parseJahisText } from "./jahis-parser.js?v=12";
import { addScan, watchHistory, deleteScan } from "./db.js?v=12";
import { decodeQrCodesFromPdf, groupDecodedResults } from "./pdf-qr.js?v=12";

const views = {
  login: document.getElementById("view-login"),
  scan: document.getElementById("view-scan"),
  history: document.getElementById("view-history"),
};

const el = {
  loginButton: document.getElementById("login-button"),
  logoutButton: document.getElementById("logout-button"),
  logoutButton2: document.getElementById("logout-button-2"),
  navHistory: document.getElementById("nav-history"),
  navScan: document.getElementById("nav-scan"),
  scanCamera: document.getElementById("scan-camera"),
  scanVideo: document.getElementById("scan-video"),
  scanCanvas: document.getElementById("scan-canvas"),
  pdfButton: document.getElementById("pdf-button"),
  pdfInput: document.getElementById("pdf-input"),
  scanSaveStatus: document.getElementById("scan-save-status"),
  scanCount: document.getElementById("scan-count"),
  scanCollectedList: document.getElementById("scan-collected-list"),
  scanError: document.getElementById("scan-error"),
  historyList: document.getElementById("history-list"),
  historySyncStatus: document.getElementById("history-sync-status"),
  loginError: document.getElementById("login-error"),
};

let scannerController = null;
let unwatchHistory = null;
// 今回のスキャン画面表示中に読み取った内容の重複防止(カメラを止めずに回し続けるため、
// 同じQRに何度も当たっても1回だけ保存する)
let collectedRawTexts = new Set();
// 構造的連接(コード連結)で分割されたQR群の収集状況。
// 4枚全部揃ってから結合して1件として保存する。{ total, parity, parts: Map<index, text> }
let saSession = null;

function setView(name) {
  for (const [key, viewEl] of Object.entries(views)) {
    viewEl.classList.toggle("hidden", key !== name);
  }
}

function stopScannerIfRunning() {
  if (scannerController) {
    scannerController.stop();
    scannerController = null;
  }
}

function stopHistoryWatchIfRunning() {
  if (unwatchHistory) {
    unwatchHistory();
    unwatchHistory = null;
  }
}

async function beginScanning() {
  el.scanError.classList.add("hidden");
  el.scanSaveStatus.textContent = "";
  collectedRawTexts = new Set();
  saSession = null;
  el.scanCount.textContent = "0";
  el.scanCollectedList.innerHTML = "";
  try {
    scannerController = await startScanner(el.scanVideo, el.scanCanvas, onDecode);
  } catch (err) {
    console.error("Camera error:", err);
    el.scanError.textContent = "カメラを起動できませんでした。権限を確認してください。";
    el.scanError.classList.remove("hidden");
  }
}

function renderSaProgress() {
  const capturedIndexes = [...saSession.parts.keys()].sort((a, b) => a - b);
  const missing = [];
  for (let i = 1; i <= saSession.total; i++) {
    if (!saSession.parts.has(i)) missing.push(i);
  }
  el.scanCount.textContent = `${capturedIndexes.length}/${saSession.total}`;
  el.scanSaveStatus.textContent =
    `QRコードは全部で${saSession.total}個です。読み取り済み: ${capturedIndexes.join(",")}枚目` +
    (missing.length > 0 ? `(残り: ${missing.join(",")}枚目)` : "");
}

function formatMedicine(med) {
  const days = med.days ? `${med.days}${med.daysUnit ?? ""}` : null;
  return [med.name, med.dosageText, days, med.caution].filter(Boolean).join(" / ");
}

// 同一内容の二重保存を防ぎつつ保存する。保存したらtrue、既に読み取り済みならfalse。
async function saveNewScan(rawText) {
  if (collectedRawTexts.has(rawText)) {
    return false;
  }
  collectedRawTexts.add(rawText);
  try {
    await saveScan(rawText);
  } catch (err) {
    collectedRawTexts.delete(rawText);
    throw err;
  }
  return true;
}

async function saveScan(rawText) {
  const parsed = parseJahisText(rawText);
  await addScan(rawText, parsed);

  const li = document.createElement("li");
  const medSummary = (parsed.medicines ?? []).map(formatMedicine).join(" / ");
  li.textContent = medSummary || rawText.slice(0, 40);
  el.scanCollectedList.appendChild(li);
}

// カメラは止めずに回し続け、検出するたびに呼ばれる。
// 構造的連接(sa)付きのQRは即保存せず、全枚数が揃ってから結合して1件として保存する。
// sa無しの単独QRは従来通りその場で1件として保存する。
async function onDecode(rawText, sa) {
  try {
    if (sa) {
      if (saSession && (saSession.total !== sa.total || saSession.parity !== sa.parity)) {
        // 別の処方箋のQR群を読み始めた場合は収集をやり直す
        saSession = null;
      }
      if (!saSession) {
        saSession = { total: sa.total, parity: sa.parity, parts: new Map() };
      }
      if (saSession.parts.has(sa.index)) {
        return;
      }
      saSession.parts.set(sa.index, rawText);
      renderSaProgress();

      if (saSession.parts.size === saSession.total) {
        const total = saSession.total;
        const combined = [...saSession.parts.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, text]) => text)
          .join("");
        saSession = null;
        const saved = await saveNewScan(combined);
        el.scanSaveStatus.textContent = saved
          ? `全${total}枚を読み取り、1件として保存しました`
          : "この処方箋は今回すでに読み取り済みです";
        el.scanCount.textContent = String(collectedRawTexts.size);
      }
      return;
    }

    if (await saveNewScan(rawText)) {
      el.scanSaveStatus.textContent = "保存しました";
      el.scanCount.textContent = String(collectedRawTexts.size);
    }
  } catch (err) {
    console.error("Save error:", err);
    el.scanSaveStatus.textContent = "保存に失敗しました";
  }
}

// ---- スキャナで取り込んだPDFからの読み取り ----

// Firestoreはオフライン永続化を有効にしているため、圏外では書き込みがローカルに積まれ、
// addDocのPromiseはサーバーが受け付けるまで解決しない。PDF取り込みは「ボタンを押して
// 結果を待つ」操作なので、待ち続けると画面が固まったように見える。一定時間で
// 「同期待ち」と判断して先へ進む(書き込み自体は消えず、復帰時に同期される)。
const SAVE_ACK_TIMEOUT_MS = 8000;
let pendingSync = false;

function waitForSave(savePromise) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      pendingSync = true;
      resolve(true);
    }, SAVE_ACK_TIMEOUT_MS);
    savePromise.then(
      (saved) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(saved);
      },
      (err) => {
        clearTimeout(timer);
        if (settled) {
          // 待ち切れずに先へ進んだ後の失敗。表示は済んでいるのでログだけ残す。
          console.error("Save error (待機打ち切り後):", err);
          return;
        }
        settled = true;
        reject(err);
      },
    );
  });
}

// 分割QRが欠けているグループは保存しない(不完全なデータを履歴に残さないため)。
// 何個目が読めなかったかを画面に出して、その面だけ撮り直せるようにする。
async function saveDecodedResults(results) {
  let savedCount = 0;
  let duplicateCount = 0;
  let failedCount = 0;
  const problems = [];
  pendingSync = false;

  for (const group of groupDecodedResults(results)) {
    if (group.parts.size < group.total) {
      const missing = [];
      for (let i = 1; i <= group.total; i++) {
        if (!group.parts.has(i)) missing.push(i);
      }
      problems.push(`全${group.total}個のうち${missing.join(",")}個目が読み取れませんでした`);
      continue;
    }
    const combined = [...group.parts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text)
      .join("");
    try {
      if (await waitForSave(saveNewScan(combined))) {
        savedCount++;
      } else {
        duplicateCount++;
      }
    } catch (err) {
      console.error("Save error:", err);
      failedCount++;
    }
  }

  el.scanCount.textContent = String(collectedRawTexts.size);

  const messages = [];
  if (savedCount > 0) messages.push(`PDFから${savedCount}件を保存しました`);
  if (duplicateCount > 0) messages.push(`${duplicateCount}件は今回すでに読み取り済みでした`);
  if (pendingSync) messages.push("通信が回復したときにサーバーへ同期されます");
  el.scanSaveStatus.textContent = messages.join("。");

  const errors = [];
  if (problems.length > 0) {
    errors.push(
      `${problems.join("。")}。カメラでその面だけ読み取るか、解像度を上げてスキャンし直してください。`,
    );
  }
  if (failedCount > 0) {
    errors.push(`${failedCount}件の保存に失敗しました。`);
  }
  if (errors.length > 0) {
    el.scanError.textContent = errors.join("");
    el.scanError.classList.remove("hidden");
  }
}

async function importPdf(file) {
  el.scanError.classList.add("hidden");
  el.pdfButton.disabled = true;
  // 解析中はカメラのデコードを止めてCPUを譲る(映像は映したまま)
  if (scannerController) scannerController.pause();

  try {
    el.scanSaveStatus.textContent = "PDFを解析しています...";
    const results = await decodeQrCodesFromPdf(file, (page, totalPages, attempt) => {
      const retry = attempt > 1 ? "・高解像度で再解析中" : "";
      el.scanSaveStatus.textContent =
        `PDFを解析しています...(${page}/${totalPages}ページ目${retry})`;
    });

    if (results.length === 0) {
      el.scanSaveStatus.textContent = "";
      el.scanError.textContent =
        "PDFの中にQRコードが見つかりませんでした。300dpi程度の解像度でスキャンし直すか、カメラで読み取ってください。";
      el.scanError.classList.remove("hidden");
      return;
    }

    await saveDecodedResults(results);
  } catch (err) {
    console.error("PDF import error:", err);
    el.scanSaveStatus.textContent = "";
    el.scanError.textContent = `PDFを読み取れませんでした: ${err.message ?? err}`;
    el.scanError.classList.remove("hidden");
  } finally {
    el.pdfButton.disabled = false;
    if (scannerController) scannerController.resume();
  }
}

el.pdfButton.addEventListener("click", () => {
  el.pdfInput.click();
});

el.pdfInput.addEventListener("change", async () => {
  const file = el.pdfInput.files?.[0];
  // 同じファイルを連続で選べるように、値は毎回クリアする
  el.pdfInput.value = "";
  if (file) {
    await importPdf(file);
  }
});

el.loginButton.addEventListener("click", async () => {
  el.loginError.classList.add("hidden");
  try {
    await login();
  } catch (err) {
    console.error("Login error:", err);
    el.loginError.textContent = `ログインに失敗しました: ${err.code ?? err.message}`;
    el.loginError.classList.remove("hidden");
  }
});

el.logoutButton.addEventListener("click", () => {
  logout();
});
el.logoutButton2.addEventListener("click", () => {
  logout();
});

el.navHistory.addEventListener("click", () => {
  stopScannerIfRunning();
  setView("history");
  unwatchHistory = watchHistory(renderHistory);
});

el.navScan.addEventListener("click", () => {
  stopHistoryWatchIfRunning();
  setView("scan");
  beginScanning();
});

function formatScannedAt(scannedAt) {
  if (!scannedAt || typeof scannedAt.toDate !== "function") {
    return "同期中...";
  }
  return scannedAt.toDate().toLocaleString("ja-JP");
}

function renderHistory(items, fromCache) {
  el.historySyncStatus.classList.toggle("hidden", !fromCache);
  el.historyList.innerHTML = "";

  for (const item of items) {
    const li = document.createElement("li");

    const scannedAt = document.createElement("p");
    scannedAt.className = "scanned-at";
    scannedAt.textContent = formatScannedAt(item.scannedAt);
    li.appendChild(scannedAt);

    const parseStatus = document.createElement("span");
    parseStatus.className = `parse-status ${item.parsed?.parseStatus ?? "failed"}`;
    parseStatus.textContent = item.parsed?.parseStatus ?? "failed";
    li.appendChild(parseStatus);

    if (item.parsed?.issuedAt) {
      const issuedAt = document.createElement("p");
      issuedAt.className = "scanned-at";
      issuedAt.textContent = `訪問日: ${item.parsed.issuedAt}`;
      li.appendChild(issuedAt);
    }

    if (item.parsed?.clinicName) {
      const clinicName = document.createElement("p");
      clinicName.className = "facility-name";
      clinicName.textContent = `医療機関: ${item.parsed.clinicName}`;
      li.appendChild(clinicName);
    }

    if (item.parsed?.facilityName) {
      const facilityName = document.createElement("p");
      facilityName.className = "facility-name";
      facilityName.textContent = `薬局: ${item.parsed.facilityName}`;
      li.appendChild(facilityName);
    }

    if (item.parsed?.segment?.groupId) {
      const segment = document.createElement("p");
      segment.className = "scanned-at";
      segment.textContent = `${item.parsed.segment.partIndex}/${item.parsed.segment.totalParts}枚目`;
      li.appendChild(segment);
    }

    for (const med of item.parsed?.medicines ?? []) {
      const medEl = document.createElement("p");
      medEl.className = "facility-name";
      medEl.textContent = formatMedicine(med);
      li.appendChild(medEl);
    }

    const rawText = document.createElement("pre");
    rawText.textContent = item.rawText;
    li.appendChild(rawText);

    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.textContent = "削除";
    let confirmTimer = null;
    deleteButton.addEventListener("click", () => {
      if (deleteButton.dataset.confirming) {
        clearTimeout(confirmTimer);
        deleteScan(item.id);
        return;
      }
      deleteButton.dataset.confirming = "1";
      deleteButton.textContent = "本当に削除しますか？";
      confirmTimer = setTimeout(() => {
        delete deleteButton.dataset.confirming;
        deleteButton.textContent = "削除";
      }, 4000);
    });
    li.appendChild(deleteButton);

    el.historyList.appendChild(li);
  }
}

watchAuthState((user) => {
  stopScannerIfRunning();
  stopHistoryWatchIfRunning();

  if (user) {
    setView("scan");
    beginScanning();
  } else {
    setView("login");
  }
});

onRedirectError((err) => {
  el.loginError.textContent = `ログインに失敗しました: ${err.code ?? err.message}`;
  el.loginError.classList.remove("hidden");
});
