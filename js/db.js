import { db, auth } from "./firebase-config.js?v=11";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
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
