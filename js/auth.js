import { auth } from "./firebase-config.js?v=11";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";

const provider = new GoogleAuthProvider();

// signInWithRedirectはauthDomain(firebaseapp.com)とアプリのドメイン(github.io)が
// 別ドメインになるため、SafariのITPでクロスドメインの状態受け渡しがブロックされ
// ログインが完了しないことがある。ポップアップを基本にし、ホーム画面PWA等で
// ポップアップが使えない場合だけリダイレクトにフォールバックする。
export async function login() {
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (
      err.code === "auth/popup-blocked" ||
      err.code === "auth/operation-not-supported-in-this-environment"
    ) {
      return signInWithRedirect(auth, provider);
    }
    throw err;
  }
}

export function logout() {
  return signOut(auth);
}

export function watchAuthState(callback) {
  return onAuthStateChanged(auth, callback);
}

let redirectErrorHandlers = [];
export function onRedirectError(handler) {
  redirectErrorHandlers.push(handler);
}

getRedirectResult(auth).catch((err) => {
  console.error("Sign-in redirect error:", err);
  redirectErrorHandlers.forEach((h) => h(err));
});
