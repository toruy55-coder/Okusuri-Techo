import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDOLoYEOGqHBTL48ykPS4NKSwDeuP5lRto",
  authDomain: "okusuri-techo-5c7a0.firebaseapp.com",
  projectId: "okusuri-techo-5c7a0",
  storageBucket: "okusuri-techo-5c7a0.firebasestorage.app",
  messagingSenderId: "1063322632057",
  appId: "1:1063322632057:web:cd0139d34fdf61b9a879a8",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentSingleTabManager() }),
});
