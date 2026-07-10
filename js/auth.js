import { auth } from "./firebase-config.js";
import {
  GoogleAuthProvider,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";

const provider = new GoogleAuthProvider();

export function login() {
  return signInWithRedirect(auth, provider);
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
