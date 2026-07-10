import { db, auth } from "./firebase-config.js?v=6";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  where,
  getDocs,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

function scansRef() {
  return collection(db, "users", auth.currentUser.uid, "scans");
}

export function addScan(rawText, parsed) {
  return addDoc(scansRef(), {
    rawText,
    scannedAt: serverTimestamp(),
    parsed,
  });
}

// JAHISの911分割制御レコード(parsed.segment.groupId)で同じ処方箋のQR群をまとめて
// 取得する。1枚の処方箋が複数QRに分かれている場合、どこまで読み取り済みかを判定するために使う。
export async function findScansByGroupId(groupId) {
  const q = query(scansRef(), where("parsed.segment.groupId", "==", groupId));
  const snapshot = await getDocs(q);
  return snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export function watchHistory(onChange) {
  const q = query(scansRef(), orderBy("scannedAt", "desc"));
  return onSnapshot(q, (snapshot) => {
    const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    onChange(items, snapshot.metadata.fromCache);
  });
}

export function deleteScan(scanId) {
  return deleteDoc(doc(db, "users", auth.currentUser.uid, "scans", scanId));
}
