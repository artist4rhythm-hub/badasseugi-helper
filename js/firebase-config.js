// Firebase 연결 정보 (공개되어도 괜찮은 값입니다 — 실제 보호는 보안 규칙이 담당)
export const firebaseConfig = {
  apiKey: "AIzaSyCWMfObf6U9ITvzAoKR8hLkaD1NH_SXHwk",
  authDomain: "badasseugi-helper.firebaseapp.com",
  projectId: "badasseugi-helper",
  storageBucket: "badasseugi-helper.firebasestorage.app",
  messagingSenderId: "385617031798",
  appId: "1:385617031798:web:eb0d82c4482dab6fffe557"
};

// 관리자는 메일 주소가 아니라 Firestore users 문서의 role: "admin" 으로 정합니다 (메일 비공개)
export const ADMIN_EMAILS = [];
