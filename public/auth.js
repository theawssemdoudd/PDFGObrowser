import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

const POLICIES = {
  guest: { tier: 'guest', maxFileMb: 10, maxFiles: 1, dailyLimit: 5, allowProTools: false },
  standard: { tier: 'standard', maxFileMb: 25, maxFiles: 5, dailyLimit: 20, allowProTools: false },
  premium: { tier: 'premium', maxFileMb: 100, maxFiles: 30, dailyLimit: null, allowProTools: true },
};

let app = null;
let auth = null;
let db = null;
let firebaseProjectId = '';
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let currentLang = localStorage.getItem('pdfgo_lang') || 'en';
let currentUser = null;
let currentProfile = null;
let currentEmail = '';
let cloudHistory = [];
let userInvoices = [];
let authReady = false;
let activeModalMode = null; // 'auth' | 'account' | 'upgrade'
let authTab = 'login'; // 'login' | 'register'
let selectedCycle = 'monthly';
let busy = false;
let pendingModalMsg = null; // { type: 'error' | 'info', text: string }
const listeners = new Set();

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid || null,
      email: auth?.currentUser?.email || null,
      emailVerified: auth?.currentUser?.emailVerified ?? null,
      isAnonymous: auth?.currentUser?.isAnonymous ?? null,
      tenantId: auth?.currentUser?.tenantId || null,
      providerInfo:
        auth?.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function formatAuthError(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  const isAr = currentLang === 'ar';
  switch (code) {
    case 'auth/operation-not-allowed':
      return isAr
        ? 'مزوّد البريد الإلكتروني وكلمة المرور غير مفعّل بعد في Firebase Console. افتح Authentication → Sign-in method وفعّل Email/Password.'
        : 'Email/Password sign-in is not enabled yet in Firebase Console. Open Authentication → Sign-in method and enable Email/Password.';
    case 'auth/email-already-in-use':
      return isAr
        ? 'هذا البريد الإلكتروني مسجل بالفعل. انتقل إلى تبويب تسجيل الدخول.'
        : 'This email is already registered. Please switch to Sign in.';
    case 'auth/invalid-email':
      return isAr ? 'صيغة البريد الإلكتروني غير صالحة.' : 'Please enter a valid email address.';
    case 'auth/weak-password':
      return isAr
        ? 'كلمة المرور قصيرة جدًا. يجب أن تكون 6 أحرف على الأقل.'
        : 'Password is too weak. Use at least 6 characters.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return isAr
        ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
        : 'Invalid email or password.';
    case 'auth/too-many-requests':
      return isAr
        ? 'تم تنفيذ محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.'
        : 'Too many attempts. Please wait a moment and try again.';
    case 'auth/popup-closed-by-user':
      return isAr
        ? 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.'
        : 'Sign-in popup was closed before completing.';
    default:
      return err instanceof Error ? err.message : (isAr ? 'تعذر إتمام العملية' : 'Authentication failed');
  }
}

function getEffectiveTier() {
  if (!currentUser) return 'guest';
  if (currentProfile?.tier === 'premium' && currentProfile?.planStatus === 'active') {
    return 'premium';
  }
  return 'standard';
}

function getPolicy() {
  return POLICIES[getEffectiveTier()];
}

function notify() {
  renderHeaderSlot();
  renderMembershipCards();
  if (activeModalMode) renderModal();
  const state = {
    authReady,
    user: currentUser,
    profile: currentProfile,
    email: currentEmail,
    tier: getEffectiveTier(),
    policy: getPolicy(),
    cloudHistory,
  };
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch {
      // ignore listener errors
    }
  });
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function ensureUserProfile(user, fallbackName) {
  const displayName = (fallbackName || user.displayName || user.email?.split('@')[0] || 'PDFGO User')
    .trim()
    .slice(0, 100) || 'PDFGO User';
  const photoURL = (user.photoURL || '').slice(0, 500);
  const email = (user.email || '').slice(0, 254);

  // Firestore rules enforce email_verified == true for writes; keep an in-memory standard profile until verified
  if (!user.emailVerified) {
    currentProfile = {
      uid: user.uid,
      displayName,
      photoURL,
      tier: 'standard',
      billingCycle: 'free',
      planStatus: 'active',
      lastInvoiceId: '',
      dailyCount: 0,
      dailyDate: todayUtc(),
      totalConversions: 0,
    };
    currentEmail = email;
    return;
  }

  const uid = user.uid;
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'info');

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (!snap.exists()) {
    const initialProfile = {
      uid,
      displayName,
      photoURL,
      tier: 'standard',
      billingCycle: 'free',
      planStatus: 'active',
      lastInvoiceId: '',
      dailyCount: 0,
      dailyDate: todayUtc(),
      totalConversions: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, initialProfile);
      const createdSnap = await getDoc(userRef);
      currentProfile = createdSnap.exists() ? createdSnap.data() : initialProfile;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  } else {
    currentProfile = snap.data();
  }

  if (email) {
    try {
      await setDoc(privateRef, {
        uid,
        email,
        updatedAt: serverTimestamp(),
      });
      currentEmail = email;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, privatePath);
    }
  }
}

async function loadCloudRecords(uid) {
  if (!auth?.currentUser?.emailVerified) {
    cloudHistory = [];
    userInvoices = [];
    return;
  }
  const convPath = `users/${uid}/conversions`;
  const invPath = `users/${uid}/invoices`;

  try {
    const cq = query(
      collection(db, 'users', uid, 'conversions'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(8)
    );
    const cSnap = await getDocs(cq);
    cloudHistory = cSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, convPath);
  }

  try {
    const iq = query(
      collection(db, 'users', uid, 'invoices'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(5)
    );
    const iSnap = await getDocs(iq);
    userInvoices = iSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, invPath);
  }
}

async function signInWithGoogle() {
  if (!auth) return;
  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    await signInWithPopup(auth, googleProvider);
    activeModalMode = null;
    closeModalEl();
  } catch (err) {
    pendingModalMsg = { type: 'error', text: formatAuthError(err) };
  } finally {
    busy = false;
    notify();
  }
}

async function submitEmailAuth(nameVal, emailVal, passwordVal) {
  if (!auth) return;
  const isAr = currentLang === 'ar';
  const email = String(emailVal || '').trim();
  const password = String(passwordVal || '');
  const fullName = String(nameVal || '').trim();

  if (!email || !email.includes('@')) {
    pendingModalMsg = {
      type: 'error',
      text: isAr ? 'يرجى إدخال بريد إلكتروني صحيح.' : 'Please enter a valid email address.',
    };
    renderModal();
    return;
  }
  if (password.length < 6) {
    pendingModalMsg = {
      type: 'error',
      text: isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' : 'Password must be at least 6 characters.',
    };
    renderModal();
    return;
  }
  if (authTab === 'register' && fullName.length < 2) {
    pendingModalMsg = {
      type: 'error',
      text: isAr ? 'يرجى إدخال الاسم الكامل (حرفان على الأقل).' : 'Please enter your name (at least 2 characters).',
    };
    renderModal();
    return;
  }

  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    if (authTab === 'register') {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: fullName.slice(0, 100) });
      await sendEmailVerification(cred.user).catch(() => {});
      await ensureUserProfile(cred.user, fullName);
      pendingModalMsg = {
        type: 'info',
        text: isAr
          ? 'تم إنشاء الحساب وإرسال رابط التفعيل إلى بريدك الإلكتروني. فعّل الرابط ثم اضغط "تحديث حالة التفعيل".'
          : 'Account created! A verification link was sent to your email. Verify it, then click Refresh status.',
      };
      activeModalMode = 'account';
    } else {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      if (cred.user.emailVerified) {
        activeModalMode = null;
        closeModalEl();
      } else {
        pendingModalMsg = {
          type: 'info',
          text: isAr
            ? 'حسابك مسجل، لكن يرجى تأكيد بريدك الإلكتروني لتفعيل المزامنة السحابية والترقية.'
            : 'Signed in. Please verify your email address to unlock cloud sync and upgrades.',
        };
        activeModalMode = 'account';
      }
    }
  } catch (err) {
    pendingModalMsg = { type: 'error', text: formatAuthError(err) };
  } finally {
    busy = false;
    notify();
  }
}

async function sendResetEmail(emailVal) {
  if (!auth) return;
  const isAr = currentLang === 'ar';
  const email = String(emailVal || '').trim();
  if (!email || !email.includes('@')) {
    pendingModalMsg = {
      type: 'error',
      text: isAr ? 'أدخل بريدك الإلكتروني أولاً لإرسال رابط الاستعادة.' : 'Enter your email above first to send a reset link.',
    };
    renderModal();
    return;
  }
  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    await sendPasswordResetEmail(auth, email);
    pendingModalMsg = {
      type: 'info',
      text: isAr
        ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.'
        : 'Password reset link sent to your email inbox.',
    };
  } catch (err) {
    pendingModalMsg = { type: 'error', text: formatAuthError(err) };
  } finally {
    busy = false;
    notify();
  }
}

async function resendVerification() {
  if (!auth?.currentUser) return;
  const isAr = currentLang === 'ar';
  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    await sendEmailVerification(auth.currentUser);
    pendingModalMsg = {
      type: 'info',
      text: isAr
        ? 'تمت إعادة إرسال رابط التحقق إلى بريدك الإلكتروني.'
        : 'Verification email resent. Please check your inbox.',
    };
  } catch (err) {
    pendingModalMsg = { type: 'error', text: formatAuthError(err) };
  } finally {
    busy = false;
    notify();
  }
}

async function refreshVerificationStatus() {
  if (!auth?.currentUser) return;
  const isAr = currentLang === 'ar';
  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    currentUser = auth.currentUser;
    if (currentUser.emailVerified) {
      await ensureUserProfile(currentUser);
      await loadCloudRecords(currentUser.uid);
      pendingModalMsg = {
        type: 'info',
        text: isAr ? 'تم تأكيد بريدك الإلكتروني وتفعيل جميع ميزات الحساب!' : 'Email verified! All account features are now active.',
      };
    } else {
      pendingModalMsg = {
        type: 'error',
        text: isAr
          ? 'لم يتم تأكيد البريد بعد. افتح الرابط المرسل إلى بريدك ثم اضغط تحديث مجددًا.'
          : 'Email is not verified yet. Click the link in your inbox, then refresh again.',
      };
    }
  } catch (err) {
    pendingModalMsg = { type: 'error', text: formatAuthError(err) };
  } finally {
    busy = false;
    notify();
  }
}

async function logoutUser() {
  if (!auth) return;
  await signOut(auth);
  pendingModalMsg = null;
  activeModalMode = null;
  closeModalEl();
}

async function recordConversion(toolSlug, toolName, fileName, fileSizeBytes) {
  if (!currentUser || !db || !currentProfile || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  const today = todayUtc();
  const prevCount = currentProfile.dailyDate === today ? Number(currentProfile.dailyCount || 0) : 0;
  const nextDailyCount = prevCount + 1;
  const nextTotal = Number(currentProfile.totalConversions || 0) + 1;
  const tierUsed = getEffectiveTier() === 'premium' ? 'premium' : 'standard';

  try {
    await updateDoc(doc(db, 'users', uid), {
      dailyCount: nextDailyCount,
      dailyDate: today,
      totalConversions: nextTotal,
      updatedAt: serverTimestamp(),
    });
    currentProfile = {
      ...currentProfile,
      dailyCount: nextDailyCount,
      dailyDate: today,
      totalConversions: nextTotal,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }

  try {
    await addDoc(collection(db, 'users', uid, 'conversions'), {
      uid,
      toolSlug: String(toolSlug || 'unknown').slice(0, 80),
      toolName: String(toolName || toolSlug || 'Conversion').slice(0, 120),
      fileName: String(fileName || 'result').slice(0, 255),
      fileSizeBytes: Math.max(0, Math.round(Number(fileSizeBytes) || 0)),
      tierUsed,
      createdAt: serverTimestamp(),
    });
    await loadCloudRecords(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/conversions`);
  }

  notify();
}

async function clearCloudHistory() {
  if (!currentUser || !db || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  const items = cloudHistory.slice();
  for (const item of items) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'conversions', item.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/conversions/${item.id}`);
    }
  }
  cloudHistory = [];
  notify();
}

async function upgradeToPremium(cycle, cardDigits) {
  if (!currentUser || !db) return;
  const isAr = currentLang === 'ar';
  if (!currentUser.emailVerified) {
    pendingModalMsg = {
      type: 'error',
      text: isAr
        ? 'يرجى تأكيد بريدك الإلكتروني أولاً من شاشة الحساب قبل الترقية إلى العضوية المميزة.'
        : 'Please verify your email address from the Account window before upgrading to Premium.',
    };
    activeModalMode = 'account';
    renderModal();
    return;
  }

  const uid = currentUser.uid;
  const billingCycle = cycle === 'yearly' ? 'yearly' : 'monthly';
  const amountUsd = billingCycle === 'yearly' ? 79 : 9;
  const cleanDigits = String(cardDigits || '').replace(/\D/g, '');
  if (cleanDigits.length < 12) {
    pendingModalMsg = {
      type: 'error',
      text: isAr
        ? 'يرجى إدخال رقم بطاقة صالح مكون من 12 إلى 16 رقمًا.'
        : 'Please enter a valid 12–16 digit card number.',
    };
    renderModal();
    return;
  }
  const cardLast4 = cleanDigits.slice(-4);
  const invoiceId = 'inv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    const batch = writeBatch(db);
    const invRef = doc(db, 'users', uid, 'invoices', invoiceId);
    const userRef = doc(db, 'users', uid);

    batch.set(invRef, {
      invoiceId,
      uid,
      plan: 'premium',
      billingCycle,
      amountUsd,
      currency: 'USD',
      status: 'paid',
      cardLast4,
      createdAt: serverTimestamp(),
    });

    batch.update(userRef, {
      tier: 'premium',
      billingCycle,
      planStatus: 'active',
      lastInvoiceId: invoiceId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    const updatedSnap = await getDoc(userRef);
    if (updatedSnap.exists()) {
      currentProfile = updatedSnap.data();
    }
    await loadCloudRecords(uid);
    pendingModalMsg = {
      type: 'info',
      text: isAr ? 'تم تفعيل العضوية المميزة بنجاح!' : 'Premium membership activated!',
    };
    activeModalMode = 'account';
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  } finally {
    busy = false;
    notify();
  }
}

async function downgradeToStandard() {
  if (!currentUser || !db || !currentUser.emailVerified) return;
  const uid = currentUser.uid;
  busy = true;
  pendingModalMsg = null;
  renderModal();
  try {
    const userRef = doc(db, 'users', uid);
    await updateDoc(userRef, {
      tier: 'standard',
      billingCycle: 'free',
      planStatus: 'canceled',
      updatedAt: serverTimestamp(),
    });
    const updatedSnap = await getDoc(userRef);
    if (updatedSnap.exists()) {
      currentProfile = updatedSnap.data();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  } finally {
    busy = false;
    notify();
  }
}

async function getAuthHeaders() {
  if (!auth?.currentUser) return {};
  const token = await auth.currentUser.getIdToken();
  return { Authorization: 'Bearer ' + token };
}

function renderHeaderSlot() {
  const slot = document.getElementById('auth-slot');
  if (!slot) return;
  const isAr = currentLang === 'ar';
  if (!currentUser) {
    slot.innerHTML = `<button class="lang-btn" id="open-login-btn" type="button">${isAr ? 'دخول / حساب' : 'Sign in'}</button>`;
    const btn = document.getElementById('open-login-btn');
    if (btn) btn.onclick = () => openModal('auth', 'login');
    return;
  }
  const tier = getEffectiveTier();
  const tierLabel = tier === 'premium' ? (isAr ? 'مميز Pro' : 'Premium') : (isAr ? 'عادي' : 'Standard');
  const rawName = currentProfile?.displayName || currentUser.displayName || currentUser.email?.split('@')[0] || 'Account';
  const shortName = rawName.split(' ')[0];
  slot.innerHTML = `<button class="account-btn ${tier === 'premium' ? 'is-pro' : ''}" id="open-account-btn" type="button"><span>${esc(shortName)}</span><span class="acct-sep">·</span><span>${esc(tierLabel)}</span></button>`;
  const btn = document.getElementById('open-account-btn');
  if (btn) btn.onclick = () => openModal('account');
}

function renderMembershipCards() {
  const tier = getEffectiveTier();
  const isAr = currentLang === 'ar';
  const stdBtn = document.getElementById('plan-btn-standard');
  const proBtn = document.getElementById('plan-btn-premium');
  const planChip = document.getElementById('active-plan-note');

  if (stdBtn) {
    if (!currentUser) {
      stdBtn.textContent = isAr ? 'إنشاء حساب مجاني' : 'Create free account';
      stdBtn.disabled = false;
      stdBtn.onclick = () => openModal('auth', 'register');
    } else if (tier === 'standard') {
      stdBtn.textContent = isAr ? 'خطتك الحالية' : 'Current plan';
      stdBtn.disabled = true;
    } else {
      stdBtn.textContent = isAr ? 'إدارة الخطة' : 'Manage plan';
      stdBtn.disabled = false;
      stdBtn.onclick = () => openModal('account');
    }
  }

  if (proBtn) {
    if (!currentUser) {
      proBtn.textContent = isAr ? 'اشترك في العضوية المميزة' : 'Upgrade to Premium';
      proBtn.disabled = false;
      proBtn.onclick = () => openModal('auth', 'register');
    } else if (tier === 'premium') {
      proBtn.textContent = isAr ? 'العضوية المميزة مفعّلة ✓' : 'Premium active ✓';
      proBtn.disabled = false;
      proBtn.onclick = () => openModal('account');
    } else {
      proBtn.textContent = isAr ? 'الترقية إلى المميزة — $9/شهر' : 'Upgrade to Premium — $9/mo';
      proBtn.disabled = false;
      proBtn.onclick = () => openModal('upgrade');
    }
  }

  if (planChip) {
    const policy = getPolicy();
    if (!currentUser) {
      planChip.innerHTML = isAr
        ? `الوضع الحالي: <b>زائر</b> (حتى 10 MB · ملف واحد) · <button type="button" class="inline-link" id="plan-inline-signin">سجّل الدخول مجانًا</button>`
        : `Active mode: <b>Guest</b> (10 MB · 1 file) · <button type="button" class="inline-link" id="plan-inline-signin">Sign in free</button>`;
      const b = document.getElementById('plan-inline-signin');
      if (b) b.onclick = () => openModal('auth', 'login');
    } else if (!currentUser.emailVerified) {
      planChip.innerHTML = isAr
        ? `عضوية <b>عادية</b> (بانتظار تأكيد البريد · ${policy.maxFileMb} MB) · <button type="button" class="inline-link" id="plan-inline-verify">تأكيد البريد</button>`
        : `<b>Standard</b> plan (email unverified · ${policy.maxFileMb} MB) · <button type="button" class="inline-link" id="plan-inline-verify">Verify email</button>`;
      const b = document.getElementById('plan-inline-verify');
      if (b) b.onclick = () => openModal('account');
    } else if (tier === 'standard') {
      const today = todayUtc();
      const used = currentProfile?.dailyDate === today ? Number(currentProfile?.dailyCount || 0) : 0;
      planChip.innerHTML = isAr
        ? `عضوية <b>عادية</b> (${used}/20 اليوم · ${policy.maxFileMb} MB) · <button type="button" class="inline-link" id="plan-inline-up">ترقية للمميزة</button>`
        : `<b>Standard</b> plan (${used}/20 today · ${policy.maxFileMb} MB) · <button type="button" class="inline-link" id="plan-inline-up">Upgrade to Pro</button>`;
      const b = document.getElementById('plan-inline-up');
      if (b) b.onclick = () => openModal('upgrade');
    } else {
      planChip.innerHTML = isAr
        ? `عضوية <b>مميزة (Pro)</b> · 100 MB · 30 ملفًا · تحويلات غير محدودة`
        : `<b>Premium Pro</b> · 100 MB · 30 files · Unlimited conversions`;
    }
  }
}

function ensureModalHost() {
  let host = document.getElementById('studio-modal');
  if (!host) {
    host = document.createElement('div');
    host.id = 'studio-modal';
    host.className = 'studio-modal';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    document.body.appendChild(host);
  }
  return host;
}

function closeModalEl() {
  const host = document.getElementById('studio-modal');
  if (host) {
    host.classList.remove('open');
    host.innerHTML = '';
  }
}

function openModal(mode, tab) {
  activeModalMode = mode;
  pendingModalMsg = null;
  if (tab) authTab = tab;
  renderModal();
}

function renderBannerHtml() {
  if (!pendingModalMsg) return '';
  const cls = pendingModalMsg.type === 'info' ? 'modal-info' : 'modal-error';
  return `<div class="${cls}">${esc(pendingModalMsg.text)}</div>`;
}

function renderModal() {
  if (!activeModalMode) return;
  const host = ensureModalHost();
  const isAr = currentLang === 'ar';
  host.classList.add('open');

  let bodyHtml = '';
  if (activeModalMode === 'auth') {
    const isReg = authTab === 'register';
    const prevName = document.getElementById('auth-name')?.value || '';
    const prevEmail = document.getElementById('auth-email')?.value || '';

    bodyHtml = `
      <div class="modal-head">
        <h3>${isAr ? (isReg ? 'إنشاء حساب مجاني' : 'تسجيل الدخول إلى PDFGO') : (isReg ? 'Create a free account' : 'Sign in to PDFGO File Studio')}</h3>
        <button class="modal-close" id="modal-close" type="button" aria-label="Close">×</button>
      </div>
      <div class="modal-tabs">
        <button class="modal-tab ${!isReg ? 'active' : ''}" id="tab-login" type="button">${isAr ? 'تسجيل الدخول' : 'Sign in'}</button>
        <button class="modal-tab ${isReg ? 'active' : ''}" id="tab-register" type="button">${isAr ? 'عضوية جديدة' : 'Create account'}</button>
      </div>
      <p class="modal-sub">${isAr
        ? 'سجّل بالبريد الإلكتروني أو بحساب Google لتفعيل العضوية العادية مجانًا (25 ميغابايت، دفعات حتى 5 ملفات).'
        : 'Sign in or register with email or Google for free Standard membership (25 MB files, 5-file batches).'}</p>
      <form class="auth-form" id="email-auth-form" novalidate>
        ${isReg ? `
          <div class="fieldwrap">
            <label for="auth-name">${isAr ? 'الاسم الكامل' : 'Full name'}</label>
            <input class="field" id="auth-name" type="text" maxlength="100" value="${esc(prevName)}" placeholder="${isAr ? 'مثال: طارق المنصور' : 'Tariq Al-Mansoor'}" required>
          </div>` : ''}
        <div class="fieldwrap">
          <label for="auth-email">${isAr ? 'البريد الإلكتروني' : 'Email address'}</label>
          <input class="field" id="auth-email" type="email" autocomplete="email" value="${esc(prevEmail)}" placeholder="name@example.com" required>
        </div>
        <div class="fieldwrap">
          <div class="auth-row-between">
            <label for="auth-password">${isAr ? 'كلمة المرور' : 'Password'}</label>
            ${!isReg ? `<button class="link-btn" id="forgot-pw-btn" type="button">${isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}</button>` : ''}
          </div>
          <input class="field" id="auth-password" type="password" minlength="6" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="${isAr ? '6 أحرف على الأقل' : 'At least 6 characters'}" required>
        </div>
        ${renderBannerHtml()}
        <button class="primary" style="margin-top:2px" id="email-submit-btn" type="submit" ${busy ? 'disabled' : ''}>
          ${busy
            ? (isAr ? 'جارٍ المعالجة...' : 'Working…')
            : (isReg
              ? (isAr ? 'إنشاء حساب بالبريد الإلكتروني' : 'Create account with Email')
              : (isAr ? 'تسجيل الدخول بالبريد الإلكتروني' : 'Sign in with Email'))}
        </button>
      </form>
      <div class="modal-divider"><span>${isAr ? 'أو' : 'OR'}</span></div>
      <button class="google-btn" id="google-auth-btn" type="button" ${busy ? 'disabled' : ''}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.7 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.6c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.8-5H1.2v3.1C3.2 21.4 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.2 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.2C.4 8.2 0 10.1 0 12s.4 3.8 1.2 5.4l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.2 2.6 1.2 6.6l4 3.1c1-2.9 3.7-4.9 6.8-4.9z"/></svg>
        <span>${isAr ? 'المتابعة باستخدام Google' : 'Continue with Google'}</span>
      </button>`;
  } else if (activeModalMode === 'account' && currentUser) {
    const tier = getEffectiveTier();
    const policy = getPolicy();
    const today = todayUtc();
    const dailyUsed = currentProfile?.dailyDate === today ? Number(currentProfile?.dailyCount || 0) : 0;
    const totalUsed = Number(currentProfile?.totalConversions || 0);
    const invHtml = userInvoices.length
      ? userInvoices.map((inv) => `<div class="inv-row"><span>${esc(inv.billingCycle)} · $${esc(inv.amountUsd)}</span><span class="mono">•••• ${esc(inv.cardLast4)} · ${esc(inv.status)}</span></div>`).join('')
      : `<div class="muted">${isAr ? 'لا توجد فواتير مدفوعة بعد' : 'No paid invoices yet'}</div>`;
    const verifyHtml = !currentUser.emailVerified ? `
      <div class="verify-box">
        <b>${isAr ? 'تأكيد البريد الإلكتروني مطلوب للمزامنة والترقية' : 'Verify your email to unlock cloud sync & upgrades'}</b>
        <span>${isAr
          ? `أرسلنا رابط تفعيل إلى ${esc(currentUser.email)}. افتح الرسالة واضغط رابط التأكيد ثم حدّث الحالة هنا.`
          : `We sent a verification link to ${esc(currentUser.email)}. Open it, then click Refresh status below.`}</span>
        <div class="verify-actions">
          <button class="btn-outline" style="width:auto;padding:7px 12px;min-height:36px" id="verify-refresh-btn" type="button" ${busy ? 'disabled' : ''}>${isAr ? 'تحديث حالة التفعيل' : 'Refresh status'}</button>
          <button class="btn-outline" style="width:auto;padding:7px 12px;min-height:36px" id="verify-resend-btn" type="button" ${busy ? 'disabled' : ''}>${isAr ? 'إعادة إرسال الرابط' : 'Resend link'}</button>
        </div>
      </div>` : '';

    bodyHtml = `
      <div class="modal-head">
        <h3>${isAr ? 'حسابي والعضوية' : 'Account & Membership'}</h3>
        <button class="modal-close" id="modal-close" type="button" aria-label="Close">×</button>
      </div>
      ${verifyHtml}
      <div class="acct-card">
        <div class="acct-top">
          <div>
            <b>${esc(currentProfile?.displayName || currentUser.displayName || 'PDFGO Member')}</b>
            <small>${esc(currentEmail || currentUser.email || '')}</small>
          </div>
          <span class="tier-tag ${tier === 'premium' ? 'pro' : ''}">${tier === 'premium' ? (isAr ? 'عضوية مميزة' : 'Premium') : (isAr ? 'عضوية عادية' : 'Standard')}</span>
        </div>
        <div class="acct-metrics">
          <div><span>${isAr ? 'حد الملف' : 'File limit'}</span><b class="tabular">${policy.maxFileMb} MB</b></div>
          <div><span>${isAr ? 'الدفعة' : 'Batch'}</span><b class="tabular">${policy.maxFiles} ${isAr ? 'ملفات' : 'files'}</b></div>
          <div><span>${isAr ? 'اليوم' : 'Today'}</span><b class="tabular">${policy.dailyLimit ? `${dailyUsed}/${policy.dailyLimit}` : (isAr ? 'غير محدود' : 'Unlimited')}</b></div>
          <div><span>${isAr ? 'الإجمالي' : 'Total'}</span><b class="tabular">${totalUsed}</b></div>
        </div>
      </div>
      <div class="acct-section">
        <h4>${isAr ? 'سجل الفواتير' : 'Billing invoices'}</h4>
        <div class="inv-list">${invHtml}</div>
      </div>
      ${renderBannerHtml()}
      <div class="modal-actions-row">
        ${tier === 'standard'
          ? `<button class="primary" style="margin-top:0" id="go-upgrade-btn" type="button">${isAr ? 'الترقية إلى العضوية المميزة' : 'Upgrade to Premium'}</button>`
          : `<button class="btn-outline-danger" id="cancel-pro-btn" type="button" ${busy ? 'disabled' : ''}>${isAr ? 'إلغاء الاشتراك والعودة للعادية' : 'Downgrade to Standard'}</button>`}
        <button class="btn-outline" id="signout-btn" type="button">${isAr ? 'تسجيل الخروج' : 'Sign out'}</button>
      </div>`;
  } else if (activeModalMode === 'upgrade' && currentUser) {
    const price = selectedCycle === 'yearly' ? '$79' : '$9';
    const per = selectedCycle === 'yearly' ? (isAr ? '/ سنة' : '/ year') : (isAr ? '/ شهر' : '/ month');
    bodyHtml = `
      <div class="modal-head">
        <h3>${isAr ? 'الترقية إلى العضوية المميزة' : 'Upgrade to Premium'}</h3>
        <button class="modal-close" id="modal-close" type="button" aria-label="Close">×</button>
      </div>
      <p class="modal-sub">${isAr
        ? 'افتح حد 100 ميغابايت، دفعات حتى 30 ملفًا، تحويلات غير محدودة، وأدوات OCR و PDF/A واستخراج الصور.'
        : 'Unlock 100 MB files, 30-file batches, unlimited daily conversions, and Pro OCR, PDF/A, and image extraction tools.'}</p>
      <div class="cycle-switch">
        <button class="cycle-opt ${selectedCycle === 'monthly' ? 'active' : ''}" id="cycle-monthly" type="button">
          <b>${isAr ? 'شهري · $9' : 'Monthly · $9'}</b>
          <span>${isAr ? 'مرونة شهرية' : 'Billed monthly'}</span>
        </button>
        <button class="cycle-opt ${selectedCycle === 'yearly' ? 'active' : ''}" id="cycle-yearly" type="button">
          <b>${isAr ? 'سنوي · $79' : 'Annual · $79'}</b>
          <span>${isAr ? 'وفر 27%' : 'Save 27%'}</span>
        </button>
      </div>
      <div class="checkout-fields">
        <div class="fieldwrap">
          <label for="card-holder">${isAr ? 'اسم حامل البطاقة' : 'Cardholder name'}</label>
          <input class="field" id="card-holder" value="${esc(currentProfile?.displayName || currentUser.displayName || '')}" placeholder="Tariq Al-Mansoor">
        </div>
        <div class="fieldwrap">
          <label for="card-num">${isAr ? 'رقم البطاقة' : 'Card number'}</label>
          <input class="field mono" id="card-num" inputmode="numeric" maxlength="19" placeholder="4242 4242 4242 4242">
        </div>
      </div>
      ${renderBannerHtml()}
      <div class="modal-actions-row">
        <button class="primary" style="margin-top:0" id="confirm-upgrade-btn" type="button" ${busy ? 'disabled' : ''}>${busy ? (isAr ? 'جارٍ التفعيل...' : 'Activating…') : (isAr ? `تأكيد الترقية (${price} ${per})` : `Confirm & Pay ${price} ${per}`)}</button>
        <button class="btn-outline" id="back-account-btn" type="button">${isAr ? 'رجوع' : 'Back'}</button>
      </div>`;
  }

  host.innerHTML = `<div class="modal-dialog">${bodyHtml}</div>`;

  host.onclick = (e) => {
    if (e.target === host) {
      activeModalMode = null;
      pendingModalMsg = null;
      closeModalEl();
    }
  };
  const closeBtn = document.getElementById('modal-close');
  if (closeBtn) {
    closeBtn.onclick = () => {
      activeModalMode = null;
      pendingModalMsg = null;
      closeModalEl();
    };
  }

  const tabLogin = document.getElementById('tab-login');
  const tabReg = document.getElementById('tab-register');
  if (tabLogin) tabLogin.onclick = () => { authTab = 'login'; pendingModalMsg = null; renderModal(); };
  if (tabReg) tabReg.onclick = () => { authTab = 'register'; pendingModalMsg = null; renderModal(); };

  const emailForm = document.getElementById('email-auth-form');
  if (emailForm) {
    emailForm.onsubmit = (e) => {
      e.preventDefault();
      const nameEl = document.getElementById('auth-name');
      const emailEl = document.getElementById('auth-email');
      const pwEl = document.getElementById('auth-password');
      submitEmailAuth(nameEl ? nameEl.value : '', emailEl ? emailEl.value : '', pwEl ? pwEl.value : '');
    };
  }

  const forgotBtn = document.getElementById('forgot-pw-btn');
  if (forgotBtn) {
    forgotBtn.onclick = () => {
      const emailEl = document.getElementById('auth-email');
      sendResetEmail(emailEl ? emailEl.value : '');
    };
  }

  const gBtn = document.getElementById('google-auth-btn');
  if (gBtn) gBtn.onclick = signInWithGoogle;

  const vRefBtn = document.getElementById('verify-refresh-btn');
  if (vRefBtn) vRefBtn.onclick = refreshVerificationStatus;

  const vResBtn = document.getElementById('verify-resend-btn');
  if (vResBtn) vResBtn.onclick = resendVerification;

  const signoutBtn = document.getElementById('signout-btn');
  if (signoutBtn) signoutBtn.onclick = logoutUser;

  const goUpBtn = document.getElementById('go-upgrade-btn');
  if (goUpBtn) goUpBtn.onclick = () => openModal('upgrade');

  const cancelBtn = document.getElementById('cancel-pro-btn');
  if (cancelBtn) cancelBtn.onclick = downgradeToStandard;

  const backAcct = document.getElementById('back-account-btn');
  if (backAcct) backAcct.onclick = () => openModal('account');

  const cycM = document.getElementById('cycle-monthly');
  const cycY = document.getElementById('cycle-yearly');
  if (cycM) cycM.onclick = () => { selectedCycle = 'monthly'; renderModal(); };
  if (cycY) cycY.onclick = () => { selectedCycle = 'yearly'; renderModal(); };

  const confirmUp = document.getElementById('confirm-upgrade-btn');
  if (confirmUp) {
    confirmUp.onclick = () => {
      const numEl = document.getElementById('card-num');
      upgradeToPremium(selectedCycle, numEl ? numEl.value : '');
    };
  }
}

async function init() {
  renderHeaderSlot();
  renderMembershipCards();
  try {
    const cfgRes = await fetch('/api/firebase-config');
    if (!cfgRes.ok) {
      authReady = true;
      notify();
      return;
    }
    const cfg = await cfgRes.json();
    firebaseProjectId = cfg.projectId || '';
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app, cfg.firestoreDatabaseId);
    testConnection();

    onAuthStateChanged(auth, async (user) => {
      currentUser = user;
      if (user) {
        try {
          await ensureUserProfile(user);
          await loadCloudRecords(user.uid);
        } catch (err) {
          console.error(err);
        }
      } else {
        currentProfile = null;
        currentEmail = '';
        cloudHistory = [];
        userInvoices = [];
      }
      authReady = true;
      notify();
    });
  } catch (err) {
    console.error('Firebase init failed:', err);
    authReady = true;
    notify();
  }
}

window.PDFGO_AUTH = {
  getState: () => ({
    authReady,
    projectId: firebaseProjectId,
    user: currentUser,
    profile: currentProfile,
    email: currentEmail,
    tier: getEffectiveTier(),
    policy: getPolicy(),
    cloudHistory,
  }),
  getPolicy,
  getAuthHeaders,
  openAuthModal: (tab = 'login') => openModal('auth', tab),
  openAccountModal: () => (currentUser ? openModal('account') : openModal('auth', 'login')),
  openUpgradeModal: () => (currentUser ? openModal('upgrade') : openModal('auth', 'register')),
  recordConversion,
  clearCloudHistory,
  setLang: (l) => {
    currentLang = l;
    notify();
  },
  onChange: (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

init();
