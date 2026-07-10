import { watchAuthState, login, logout, onRedirectError } from "./auth.js?v=8";
import { startScanner } from "./scanner.js?v=8";
import { parseJahisText } from "./jahis-parser.js?v=8";
import { addScan, watchHistory, deleteScan } from "./db.js?v=8";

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

// カメラは止めずに回し続ける。同じQRに何度も当たっても、内容が既出なら無視するので
// 「1枚読んで停止→次へボタン」のような手順は不要で、複数のQRを続けて読み取れる。
async function onDecode(rawText) {
  if (collectedRawTexts.has(rawText)) {
    return;
  }
  collectedRawTexts.add(rawText);

  const parsed = parseJahisText(rawText);
  try {
    await addScan(rawText, parsed);
  } catch (err) {
    console.error("Save error:", err);
    el.scanSaveStatus.textContent = "保存に失敗しました";
    collectedRawTexts.delete(rawText);
    return;
  }

  el.scanSaveStatus.textContent = parsed.segment
    ? `保存しました(${parsed.segment.partIndex}/${parsed.segment.totalParts})`
    : "保存しました";
  el.scanCount.textContent = String(collectedRawTexts.size);

  const li = document.createElement("li");
  const medSummary = (parsed.medicines ?? [])
    .map((med) => [med.name, med.dosageText, med.caution].filter(Boolean).join(" / "))
    .join(" / ");
  li.textContent = medSummary || rawText.slice(0, 40);
  el.scanCollectedList.appendChild(li);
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

    if (item.parsed?.facilityName) {
      const facilityName = document.createElement("p");
      facilityName.className = "facility-name";
      facilityName.textContent = item.parsed.facilityName;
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
      medEl.textContent = [med.name, med.dosageText, med.caution].filter(Boolean).join(" / ");
      li.appendChild(medEl);
    }

    const rawText = document.createElement("pre");
    rawText.textContent = item.rawText;
    li.appendChild(rawText);

    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.textContent = "削除";
    deleteButton.addEventListener("click", () => {
      deleteScan(item.id);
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
