import { watchAuthState, login, logout, onRedirectError } from "./auth.js?v=6";
import { startScanner } from "./scanner.js?v=6";
import { parseJahisText } from "./jahis-parser.js?v=6";
import { addScan, watchHistory, deleteScan, findScansByGroupId } from "./db.js?v=6";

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
  scanResult: document.getElementById("scan-result"),
  scanResultText: document.getElementById("scan-result-text"),
  scanSaveStatus: document.getElementById("scan-save-status"),
  scanNextButton: document.getElementById("scan-next-button"),
  scanError: document.getElementById("scan-error"),
  historyList: document.getElementById("history-list"),
  historySyncStatus: document.getElementById("history-sync-status"),
  loginError: document.getElementById("login-error"),
};

let scannerController = null;
let unwatchHistory = null;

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
  el.scanResult.classList.add("hidden");
  el.scanCamera.classList.remove("hidden");
  try {
    scannerController = await startScanner(el.scanVideo, el.scanCanvas, onDecode);
  } catch (err) {
    console.error("Camera error:", err);
    el.scanError.textContent = "カメラを起動できませんでした。権限を確認してください。";
    el.scanError.classList.remove("hidden");
  }
}

async function onDecode(rawText) {
  el.scanCamera.classList.add("hidden");
  el.scanResultText.textContent = rawText;
  el.scanResult.classList.remove("hidden");
  el.scanSaveStatus.textContent = "保存中...";

  const parsed = parseJahisText(rawText);
  try {
    // 1枚の処方箋が複数QRに分割されている場合(JAHIS 911レコード)、
    // 同じgroupIdの読み取り済み分を確認し、二重保存を避けつつ進捗を表示する。
    if (parsed.segment?.groupId) {
      const existing = await findScansByGroupId(parsed.segment.groupId);
      const alreadyCaptured = existing.some(
        (item) => item.parsed?.segment?.partIndex === parsed.segment.partIndex
      );

      if (alreadyCaptured) {
        el.scanSaveStatus.textContent = `このQR(${parsed.segment.partIndex}/${parsed.segment.totalParts})は読み取り済みです`;
        return;
      }

      await addScan(rawText, parsed);
      const capturedIndexes = [
        ...existing.map((item) => item.parsed?.segment?.partIndex),
        parsed.segment.partIndex,
      ]
        .filter((i) => i != null)
        .sort((a, b) => a - b);
      el.scanSaveStatus.textContent = `保存しました(${capturedIndexes.join(",")} / 全${parsed.segment.totalParts}枚)`;
    } else {
      await addScan(rawText, parsed);
      el.scanSaveStatus.textContent = "保存しました";
    }
  } catch (err) {
    console.error("Save error:", err);
    el.scanSaveStatus.textContent = "保存に失敗しました";
  }
}

el.scanNextButton.addEventListener("click", () => {
  beginScanning();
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
