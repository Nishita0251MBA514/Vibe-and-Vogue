import { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ActivityLogEntry,
  ActivityType,
  AuthorizedFirebaseUser,
  DesignerRecord,
  LoginEventRecord,
  RecordStatus,
  User,
  UserRole,
} from '../types/venture';
import { calculateAssessment } from '../utils/calculations';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'nishita.0251mba514@dgu.ac.in';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function clampStr(val: string | null | undefined, maxLen: number, fallback = ''): string {
  const s = (val ?? fallback).trim();
  return s.slice(0, maxLen);
}

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function recordAuthorizedGoogleLogin(fbUser: FirebaseUser): Promise<User> {
  const uid = sanitizeId(fbUser.uid);
  const email = clampStr(fbUser.email, 160);
  if (!email) {
    throw new Error('Google account did not return an email address.');
  }

  const userDocPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  const isBootstrappedAdmin =
    fbUser.emailVerified && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userDocPath);
  }

  const displayName = clampStr(fbUser.displayName, 120, email.split('@')[0] || 'Studio User');
  const photoURL = fbUser.photoURL ? clampStr(fbUser.photoURL, 500) : undefined;

  let assignedRole: UserRole = isBootstrappedAdmin ? 'Admin' : 'Designer';
  let loginCount = 1;
  let createdAtIso = new Date().toISOString();

  if (existingSnap && existingSnap.exists()) {
    const data = existingSnap.data();
    const prevRole = data.role === 'Admin' ? 'Admin' : 'Designer';
    assignedRole = isBootstrappedAdmin ? 'Admin' : prevRole;
    loginCount = typeof data.loginCount === 'number' ? data.loginCount + 1 : 1;
    createdAtIso = toIso(data.createdAt);

    const updatePayload: Record<string, unknown> = {
      name: displayName,
      emailVerified: Boolean(fbUser.emailVerified),
      loginCount,
      lastLoginAt: serverTimestamp(),
    };
    if (photoURL) {
      updatePayload.photoURL = photoURL;
    }

    try {
      await updateDoc(userRef, updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, userDocPath);
    }
  } else {
    const createPayload: Record<string, unknown> = {
      uid,
      name: displayName,
      email,
      emailVerified: Boolean(fbUser.emailVerified),
      role: assignedRole,
      loginCount: 1,
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    };
    if (photoURL) {
      createPayload.photoURL = photoURL;
    }

    try {
      await setDoc(userRef, createPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userDocPath);
    }
  }

  // Record immutable login event for Firebase Console & Founder audit trail
  const eventId = sanitizeId(`login_${uid}_${Date.now()}`);
  const eventPath = `loginEvents/${eventId}`;
  const providerId = clampStr(fbUser.providerData?.[0]?.providerId, 64, 'google.com');

  try {
    await setDoc(doc(db, 'loginEvents', eventId), {
      id: eventId,
      uid,
      name: displayName,
      email,
      emailVerified: Boolean(fbUser.emailVerified),
      providerId,
      role: assignedRole,
      loggedInAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, eventPath);
  }

  // Record activity log entry
  await appendActivityToFirestore(
    uid,
    email,
    'login',
    `signed in via Google Auth (${assignedRole})`
  );

  return {
    id: uid,
    name: displayName,
    email,
    password: '',
    role: assignedRole,
    createdAt: createdAtIso,
    authMode: 'firebase',
    emailVerified: Boolean(fbUser.emailVerified),
    photoURL,
  };
}

export async function appendActivityToFirestore(
  uid: string,
  email: string,
  type: ActivityType,
  message: string
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const logId = sanitizeId(`act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const path = `activityLogs/${logId}`;
  try {
    await setDoc(doc(db, 'activityLogs', logId), {
      id: logId,
      uid: safeUid,
      email: clampStr(email, 160),
      type,
      message: clampStr(message, 300, 'performed an action'),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveAssessmentToFirestore(
  record: DesignerRecord,
  ownerUid: string
): Promise<void> {
  const id = sanitizeId(record.id);
  const safeOwnerUid = sanitizeId(ownerUid);
  const path = `assessments/${id}`;
  const validNeeds = record.input.needs.slice(0, 4);

  try {
    await setDoc(doc(db, 'assessments', id), {
      id,
      ownerUid: safeOwnerUid,
      designerName: clampStr(record.designerName, 120, 'Designer'),
      email: clampStr(record.email, 160),
      brandName: clampStr(record.input.brandName, 120, 'Untitled Label'),
      city: clampStr(record.input.city, 80, 'New Delhi'),
      category: record.input.category,
      preferredMonth: clampStr(record.input.preferredMonth, 32, 'November'),
      preferredStallSize: record.input.preferredStallSize,
      needs: validNeeds,
      avgSellingPrice: Math.max(1000, Math.min(10000000, Number(record.input.avgSellingPrice))),
      expectedPiecesSold: Math.max(1, Math.min(10000, Number(record.input.expectedPiecesSold))),
      monthlyAdSpend: Math.max(0, Math.min(10000000, Number(record.input.monthlyAdSpend))),
      onlineCustomersPerMonth: Math.max(
        1,
        Math.min(100000, Number(record.input.onlineCustomersPerMonth))
      ),
      expectedWalkInLeads: Math.max(5, Math.min(100000, Number(record.input.expectedWalkInLeads))),
      expectedConversionRate: Math.max(
        0.1,
        Math.min(100, Number(record.input.expectedConversionRate))
      ),
      grossMarginPct: Math.max(5, Math.min(95, Number(record.input.grossMarginPct))),
      stallFee: Math.max(10000, Math.min(500000, Number(record.metrics.stallFee))),
      projectedRevenue: Number(record.metrics.projectedRevenue),
      grossProfit: Number(record.metrics.grossProfit),
      netProfit: Number(record.metrics.netProfit),
      roiPct: Number(record.metrics.roiPct),
      breakEvenPieces: Math.max(0, Number(record.metrics.breakEvenPieces)),
      readinessScore: Math.max(0, Math.min(100, Number(record.metrics.readinessScore))),
      recommendation: record.metrics.recommendation,
      status: record.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateAssessmentStatusInFirestore(
  recordId: string,
  nextStatus: RecordStatus
): Promise<void> {
  const id = sanitizeId(recordId);
  const path = `assessments/${id}`;
  try {
    await updateDoc(doc(db, 'assessments', id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStallFeeToFirestore(
  fee: number,
  adminEmail: string
): Promise<void> {
  const path = 'settings/stallConfig';
  try {
    await setDoc(doc(db, 'settings', 'stallConfig'), {
      stallFee: Math.max(10000, Math.min(500000, Math.round(fee))),
      updatedByEmail: clampStr(adminEmail, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserRoleInFirestore(
  targetUid: string,
  email: string,
  nextRole: UserRole
): Promise<void> {
  const safeUid = sanitizeId(targetUid);
  const userPath = `users/${safeUid}`;
  try {
    await updateDoc(doc(db, 'users', safeUid), {
      role: nextRole,
      lastLoginAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }

  const adminRef = doc(db, 'admins', safeUid);
  const adminPath = `admins/${safeUid}`;
  try {
    if (nextRole === 'Admin') {
      await setDoc(adminRef, {
        uid: safeUid,
        email: clampStr(email, 160),
        grantedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(adminRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, adminPath);
  }
}

export function subscribeAuthorizedUsers(
  uid: string,
  isAdmin: boolean,
  onData: (users: AuthorizedFirebaseUser[]) => void
): () => void {
  const colRef = collection(db, 'users');
  const q = isAdmin ? query(colRef) : query(colRef, where('uid', '==', sanitizeId(uid)));

  return onSnapshot(
    q,
    (snap) => {
      const list: AuthorizedFirebaseUser[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          uid: String(data.uid ?? d.id),
          name: String(data.name ?? ''),
          email: String(data.email ?? ''),
          emailVerified: Boolean(data.emailVerified),
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          role: data.role === 'Admin' ? 'Admin' : 'Designer',
          loginCount: typeof data.loginCount === 'number' ? data.loginCount : 1,
          createdAt: toIso(data.createdAt),
          lastLoginAt: toIso(data.lastLoginAt),
        };
      });
      list.sort((a, b) => b.lastLoginAt.localeCompare(a.lastLoginAt));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'users');
    }
  );
}

export function subscribeLoginEvents(
  uid: string,
  isAdmin: boolean,
  onData: (events: LoginEventRecord[]) => void
): () => void {
  const colRef = collection(db, 'loginEvents');
  const q = isAdmin ? query(colRef) : query(colRef, where('uid', '==', sanitizeId(uid)));

  return onSnapshot(
    q,
    (snap) => {
      const list: LoginEventRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          uid: String(data.uid ?? ''),
          name: String(data.name ?? ''),
          email: String(data.email ?? ''),
          emailVerified: Boolean(data.emailVerified),
          providerId: String(data.providerId ?? 'google.com'),
          role: data.role === 'Admin' ? 'Admin' : 'Designer',
          loggedInAt: toIso(data.loggedInAt),
        };
      });
      list.sort((a, b) => b.loggedInAt.localeCompare(a.loggedInAt));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'loginEvents');
    }
  );
}

export function subscribeAssessments(
  uid: string,
  isAdmin: boolean,
  onData: (records: DesignerRecord[]) => void
): () => void {
  const colRef = collection(db, 'assessments');
  const q = isAdmin ? query(colRef) : query(colRef, where('ownerUid', '==', sanitizeId(uid)));

  return onSnapshot(
    q,
    (snap) => {
      const list: DesignerRecord[] = snap.docs.map((d) => {
        const data = d.data();
        const input = {
          brandName: String(data.brandName ?? ''),
          city: String(data.city ?? 'New Delhi'),
          category: data.category,
          avgSellingPrice: Number(data.avgSellingPrice ?? 50000),
          expectedPiecesSold: Number(data.expectedPiecesSold ?? 5),
          monthlyAdSpend: Number(data.monthlyAdSpend ?? 80000),
          onlineCustomersPerMonth: Number(data.onlineCustomersPerMonth ?? 4),
          expectedWalkInLeads: Number(data.expectedWalkInLeads ?? 100),
          expectedConversionRate: Number(data.expectedConversionRate ?? 5),
          grossMarginPct: Number(data.grossMarginPct ?? 55),
          preferredMonth: String(data.preferredMonth ?? 'November'),
          preferredStallSize: data.preferredStallSize ?? 'Medium',
          needs: Array.isArray(data.needs) ? data.needs : [],
        };
        const fee = Number(data.stallFee ?? 85000);
        return {
          id: String(data.id ?? d.id),
          ownerUid: String(data.ownerUid ?? ''),
          designerName: String(data.designerName ?? ''),
          email: String(data.email ?? ''),
          input,
          metrics: calculateAssessment(input, fee),
          status: data.status ?? 'Assessed',
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      });
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'assessments');
    }
  );
}

export function subscribeActivityLogs(
  uid: string,
  isAdmin: boolean,
  onData: (entries: ActivityLogEntry[]) => void
): () => void {
  const colRef = collection(db, 'activityLogs');
  const q = isAdmin ? query(colRef) : query(colRef, where('uid', '==', sanitizeId(uid)));

  return onSnapshot(
    q,
    (snap) => {
      const list: ActivityLogEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          uid: String(data.uid ?? ''),
          timestamp: toIso(data.createdAt),
          email: String(data.email ?? ''),
          type: data.type ?? 'login',
          message: String(data.message ?? ''),
        };
      });
      list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'activityLogs');
    }
  );
}

export function subscribeStallFee(onFee: (fee: number) => void): () => void {
  const ref = doc(db, 'settings', 'stallConfig');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const val = snap.data().stallFee;
        if (typeof val === 'number' && val >= 10000) {
          onFee(val);
        }
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/stallConfig');
    }
  );
}
