import { watchAuthState, login, logout, onRedirectError } from "./auth.js?v=11";
import { startScanner } from "./scanner.js?v=11";
import { parseJahisText } from "./jahis-parser.js?v=11";
import { addScan, watchHistory, deleteScan } from "./db.js?v=11";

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
        const combined = [...saSession.parts.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, text]) => text)
          .join("");
        await saveScan(combined);
        el.scanSaveStatus.textContent = `全${saSession.total}枚を読み取り、1件として保存しました`;
        saSession = null;
      }
      return;
    }

    if (collectedRawTexts.has(rawText)) {
      return;
    }
    collectedRawTexts.add(rawText);
    await saveScan(rawText);
    el.scanSaveStatus.textContent = "保存しました";
    el.scanCount.textContent = String(collectedRawTexts.size);
  } catch (err) {
    console.error("Save error:", err);
    el.scanSaveStatus.textContent = "保存に失敗しました";
    collectedRawTexts.delete(rawText);
  }
}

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
