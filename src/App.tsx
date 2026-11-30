import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, CheckCircle2 } from 'lucide-react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import {
  appendActivityToFirestore,
  BOOTSTRAPPED_ADMIN_EMAIL,
  recordAuthorizedGoogleLogin,
  saveAssessmentToFirestore,
  saveStallFeeToFirestore,
  subscribeActivityLogs,
  subscribeAssessments,
  subscribeAuthorizedUsers,
  subscribeLoginEvents,
  subscribeStallFee,
  updateAssessmentStatusInFirestore,
  updateUserRoleInFirestore,
} from './services/firestoreSync';
import {
  ActivityLogEntry,
  AuthorizedFirebaseUser,
  DesignerInput,
  DesignerRecord,
  LoginEventRecord,
  RecordStatus,
  User,
  UserRole,
} from './types/venture';
import {
  DEFAULT_DESIGNER_INPUT,
  appendActivity,
  getActivityLog,
  getRecords,
  getSavedInput,
  getSession,
  getStallFee,
  getUsers,
  initializeStorage,
  resetDemoRecords,
  saveInputForUser,
  saveRecords,
  saveSession,
  saveStallFee,
  saveUsers,
} from './utils/storage';
import { calculateAssessment } from './utils/calculations';
import { exportRecordsToCSV, formatINR } from './utils/format';
import { downloadDesignerPDF } from './utils/pdfExport';
import { AuthScreen } from './components/AuthScreen';
import { AppView, Header } from './components/Header';
import { StepOnboarding } from './components/StepOnboarding';
import { StepInputs } from './components/StepInputs';
import { StepResults } from './components/StepResults';
import { StepReserveExport } from './components/StepReserveExport';
import { AdminDashboard } from './components/AdminDashboard';
import { RecordsView } from './components/RecordsView';
import { ProfileView } from './components/ProfileView';
import { ActivityLogPanel } from './components/ActivityLogPanel';

type StudioStep = 1 | 2 | 3 | 4;

const STUDIO_STEPS: { step: StudioStep; label: string }[] = [
  { step: 1, label: '01. Framing' },
  { step: 2, label: '02. Commercial Inputs' },
  { step: 3, label: '03. ROI & Readiness' },
  { step: 4, label: '04. Reserve & Export' },
];

export default function App() {
  const [initialized, setInitialized] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);

  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [localRecords, setLocalRecords] = useState<DesignerRecord[]>([]);
  const [firestoreRecords, setFirestoreRecords] = useState<DesignerRecord[]>([]);
  const [localActivity, setLocalActivity] = useState<ActivityLogEntry[]>([]);
  const [firestoreActivity, setFirestoreActivity] = useState<ActivityLogEntry[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedFirebaseUser[]>([]);
  const [loginEvents, setLoginEvents] = useState<LoginEventRecord[]>([]);
  const [stallFee, setStallFee] = useState<number>(85000);

  const [activeView, setActiveView] = useState<AppView>('studio');
  const [studioStep, setStudioStep] = useState<StudioStep>(1);
  const [designerInput, setDesignerInput] = useState<DesignerInput>(DEFAULT_DESIGNER_INPUT);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const explicitPopupLoginRef = useRef(false);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  useEffect(() => {
    initializeStorage();
    const loadedUsers = getUsers();
    const loadedRecords = getRecords();
    const loadedActivity = getActivityLog();
    const loadedFee = getStallFee();
    const session = getSession();

    setUsers(loadedUsers);
    setLocalRecords(loadedRecords);
    setLocalActivity(loadedActivity);
    setStallFee(loadedFee);

    if (session && session.authMode !== 'firebase') {
      const matched = loadedUsers.find(
        (u) => u.id === session.userId || u.email.toLowerCase() === session.email.toLowerCase()
      );
      if (matched) {
        setCurrentUser({ ...matched, authMode: 'local' });
        const savedInput = getSavedInput(matched.email);
        if (savedInput) setDesignerInput(savedInput);
        if (matched.role === 'Admin') {
          setActiveView('admin');
        }
      } else {
        saveSession(null);
      }
    }
    setInitialized(true);
  }, []);

  // Firebase Auth State Observer
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser) {
        if (explicitPopupLoginRef.current) {
          explicitPopupLoginRef.current = false;
          setAuthReady(true);
          return;
        }
        try {
          const userRef = doc(db, 'users', fbUser.uid);
          let snap;
          try {
            snap = await getDoc(userRef);
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
          }

          let appUser: User;
          if (snap && snap.exists()) {
            const data = snap.data();
            const email = String(data.email ?? fbUser.email ?? '');
            const isBootstrapped =
              fbUser.emailVerified && email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
            appUser = {
              id: fbUser.uid,
              name: String(data.name ?? fbUser.displayName ?? 'Studio User'),
              email,
              password: '',
              role: isBootstrapped ? 'Admin' : data.role === 'Admin' ? 'Admin' : 'Designer',
              createdAt: new Date().toISOString(),
              authMode: 'firebase',
              emailVerified: Boolean(fbUser.emailVerified),
              photoURL: fbUser.photoURL ?? undefined,
            };
          } else {
            appUser = await recordAuthorizedGoogleLogin(fbUser);
          }

          saveSession({
            userId: appUser.id,
            email: appUser.email,
            loggedInAt: new Date().toISOString(),
            authMode: 'firebase',
          });
          setCurrentUser(appUser);
          const savedInput = getSavedInput(appUser.email);
          if (savedInput) setDesignerInput(savedInput);
          if (appUser.role === 'Admin') {
            setActiveView((prev) => (prev === 'studio' ? 'admin' : prev));
          }
        } catch (err) {
          console.error('Failed to hydrate Firebase user session:', err);
        }
      }
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  // Firestore Real-Time Listeners (Active ONLY when Firebase Auth is ready & authenticated)
  useEffect(() => {
    if (!authReady || !firebaseUser || !currentUser || currentUser.authMode !== 'firebase') {
      setAuthorizedUsers([]);
      setLoginEvents([]);
      setFirestoreRecords([]);
      setFirestoreActivity([]);
      return;
    }

    const isAdmin = currentUser.role === 'Admin';
    const unsubUsers = subscribeAuthorizedUsers(firebaseUser.uid, isAdmin, setAuthorizedUsers);
    const unsubLogins = subscribeLoginEvents(firebaseUser.uid, isAdmin, setLoginEvents);
    const unsubAssessments = subscribeAssessments(firebaseUser.uid, isAdmin, setFirestoreRecords);
    const unsubLogs = subscribeActivityLogs(firebaseUser.uid, isAdmin, setFirestoreActivity);
    const unsubFee = subscribeStallFee((cloudFee) => {
      setStallFee(cloudFee);
      saveStallFee(cloudFee);
    });

    return () => {
      unsubUsers();
      unsubLogins();
      unsubAssessments();
      unsubLogs();
      unsubFee();
    };
  }, [authReady, firebaseUser, currentUser]);

  const records = useMemo(() => {
    const map = new Map<string, DesignerRecord>();
    localRecords.forEach((r) => map.set(r.id, r));
    firestoreRecords.forEach((r) => map.set(r.id, r));
    return Array.from(map.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
  }, [localRecords, firestoreRecords]);

  const activityLog = useMemo(() => {
    const map = new Map<string, ActivityLogEntry>();
    localActivity.forEach((a) => map.set(a.id, a));
    firestoreActivity.forEach((a) => map.set(a.id, a));
    return Array.from(map.values()).sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp)
    );
  }, [localActivity, firestoreActivity]);

  const runAsync = async <T,>(fn: () => T | Promise<T>, delayMs = 220): Promise<T> => {
    setIsLoading(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
      return await fn();
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async (): Promise<string | null> => {
    setIsLoading(true);
    explicitPopupLoginRef.current = true;
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const appUser = await recordAuthorizedGoogleLogin(cred.user);
      saveSession({
        userId: appUser.id,
        email: appUser.email,
        loggedInAt: new Date().toISOString(),
        authMode: 'firebase',
      });
      setCurrentUser(appUser);
      const saved = getSavedInput(appUser.email);
      setDesignerInput(saved ?? DEFAULT_DESIGNER_INPUT);
      setActiveRecordId(null);
      setStudioStep(1);
      setActiveView(appUser.role === 'Admin' ? 'admin' : 'studio');
      showToast(`Authorized via Google Firebase Auth: ${appUser.email}`);
      return null;
    } catch (error) {
      explicitPopupLoginRef.current = false;
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('popup-closed-by-user')) {
        return 'Google sign-in popup was closed before completing.';
      }
      if (msg.includes('popup-blocked')) {
        return 'Browser blocked the Google sign-in popup. Please allow popups for this site.';
      }
      return msg || 'Failed to sign in with Google Firebase Auth.';
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = async (email: string, password: string): Promise<string | null> => {
    return runAsync(() => {
      const latestUsers = getUsers();
      const found = latestUsers.find(
        (u) => u.email.toLowerCase() === email.trim().toLowerCase()
      );
      if (!found || found.password !== password) {
        return 'Invalid email or password. Please verify your credentials or use Google Sign-In.';
      }
      saveSession({
        userId: found.id,
        email: found.email,
        loggedInAt: new Date().toISOString(),
        authMode: 'local',
      });
      const nextLog = appendActivity(found.email, 'login', `signed in (${found.role})`);
      setUsers(latestUsers);
      setCurrentUser({ ...found, authMode: 'local' });
      setLocalActivity(nextLog);

      const saved = getSavedInput(found.email);
      setDesignerInput(saved ?? DEFAULT_DESIGNER_INPUT);
      setActiveRecordId(null);
      setStudioStep(1);
      setActiveView(found.role === 'Admin' ? 'admin' : 'studio');
      showToast(`Signed in as ${found.name} (${found.email})`);
      return null;
    });
  };

  const handleSignUp = async (
    name: string,
    email: string,
    password: string,
    role: UserRole
  ): Promise<string | null> => {
    return runAsync(() => {
      const latestUsers = getUsers();
      const normalized = email.trim().toLowerCase();
      const duplicate = latestUsers.some((u) => u.email.toLowerCase() === normalized);
      if (duplicate) {
        return `An account with ${normalized} already exists. Please sign in instead.`;
      }

      const newUser: User = {
        id: `usr-${Date.now()}`,
        name: name.trim(),
        email: normalized,
        password,
        role,
        createdAt: new Date().toISOString(),
        authMode: 'local',
      };
      const updatedUsers = [...latestUsers, newUser];
      saveUsers(updatedUsers);
      saveSession({
        userId: newUser.id,
        email: newUser.email,
        loggedInAt: new Date().toISOString(),
        authMode: 'local',
      });
      const nextLog = appendActivity(newUser.email, 'signup', `created a ${role} account`);
      setUsers(updatedUsers);
      setCurrentUser(newUser);
      setLocalActivity(nextLog);
      setDesignerInput(DEFAULT_DESIGNER_INPUT);
      setActiveRecordId(null);
      setStudioStep(1);
      setActiveView(newUser.role === 'Admin' ? 'admin' : 'studio');
      showToast(`Account created for ${newUser.email}`);
      return null;
    });
  };

  const handleLogout = async () => {
    if (!currentUser) return;
    setIsLoading(true);
    try {
      if (firebaseUser && currentUser.authMode === 'firebase') {
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'logout',
          'logged out of Studio'
        );
        await signOut(auth);
      } else {
        const nextLog = appendActivity(currentUser.email, 'logout', 'logged out of Studio');
        setLocalActivity(nextLog);
      }
      saveSession(null);
      setCurrentUser(null);
      setActiveRecordId(null);
      setStudioStep(1);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInputChange = (next: DesignerInput) => {
    setDesignerInput(next);
    if (currentUser) {
      saveInputForUser(currentUser.email, next);
    }
  };

  const handleUpdateStallFee = async (nextFee: number) => {
    if (!currentUser || currentUser.role !== 'Admin') return;
    await runAsync(async () => {
      saveStallFee(nextFee);
      setStallFee(nextFee);
      const recalculated = localRecords.map((rec) => ({
        ...rec,
        metrics: calculateAssessment(rec.input, nextFee),
      }));
      saveRecords(recalculated);
      setLocalRecords(recalculated);

      if (firebaseUser && currentUser.authMode === 'firebase') {
        await saveStallFeeToFirestore(nextFee, currentUser.email);
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'fee_update',
          `updated turnkey stall fee to ${formatINR(nextFee)}`
        );
      } else {
        const nextLog = appendActivity(
          currentUser.email,
          'fee_update',
          `updated turnkey stall fee to ${formatINR(nextFee)}`
        );
        setLocalActivity(nextLog);
      }
      showToast(`Stall fee updated to ${formatINR(nextFee)}`);
    });
  };

  const handleRunAssessment = async () => {
    if (!currentUser) return;
    await runAsync(async () => {
      const metrics = calculateAssessment(designerInput, stallFee);
      const now = new Date().toISOString();
      const newRecord: DesignerRecord = {
        id: `rec_${Date.now()}`,
        ownerUid: firebaseUser?.uid,
        designerName: currentUser.name,
        email: currentUser.email,
        input: { ...designerInput, brandName: designerInput.brandName.trim() },
        metrics,
        status: 'Assessed',
        createdAt: now,
        updatedAt: now,
      };

      if (firebaseUser && currentUser.authMode === 'firebase') {
        await saveAssessmentToFirestore(newRecord, firebaseUser.uid);
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'assessment',
          `ran an assessment for "${newRecord.input.brandName}" (Score ${metrics.readinessScore}/100)`
        );
      } else {
        const nextRecords = [newRecord, ...localRecords];
        saveRecords(nextRecords);
        setLocalRecords(nextRecords);
        const nextLog = appendActivity(
          currentUser.email,
          'assessment',
          `ran an assessment for "${newRecord.input.brandName}" (Score ${metrics.readinessScore}/100)`
        );
        setLocalActivity(nextLog);
      }

      setActiveRecordId(newRecord.id);
      setStudioStep(3);
      showToast(`Assessment saved for ${currentUser.email}`);
    });
  };

  const handleUpdateRecordStatus = async (recordId: string, nextStatus: RecordStatus) => {
    if (!currentUser) return;
    await runAsync(async () => {
      const now = new Date().toISOString();
      const targetRec = records.find((r) => r.id === recordId);
      const targetBrand = targetRec?.input.brandName ?? recordId;
      const existsInFirestore = firestoreRecords.some((r) => r.id === recordId);

      if (firebaseUser && currentUser.authMode === 'firebase' && existsInFirestore) {
        await updateAssessmentStatusInFirestore(recordId, nextStatus);
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'status_change',
          `changed status for "${targetBrand}" to ${nextStatus}`
        );
      } else {
        const nextRecords = localRecords.map((rec) =>
          rec.id === recordId ? { ...rec, status: nextStatus, updatedAt: now } : rec
        );
        saveRecords(nextRecords);
        setLocalRecords(nextRecords);
        if (firebaseUser && currentUser.authMode === 'firebase') {
          await appendActivityToFirestore(
            firebaseUser.uid,
            currentUser.email,
            'status_change',
            `changed status for "${targetBrand}" to ${nextStatus}`
          );
        } else {
          const nextLog = appendActivity(
            currentUser.email,
            'status_change',
            `changed status for "${targetBrand}" to ${nextStatus}`
          );
          setLocalActivity(nextLog);
        }
      }
      showToast(`Confirmation recorded for ${currentUser.email} (${nextStatus})`);
    });
  };

  const handleUpdateUserRole = async (uid: string, email: string, nextRole: UserRole) => {
    if (!currentUser || currentUser.role !== 'Admin' || !firebaseUser) return;
    await runAsync(async () => {
      await updateUserRoleInFirestore(uid, email, nextRole);
      await appendActivityToFirestore(
        firebaseUser.uid,
        currentUser.email,
        'status_change',
        `updated Firebase role for ${email} to ${nextRole}`
      );
      showToast(`Updated ${email} role to ${nextRole}`);
    });
  };

  const handleDownloadPDF = async (record: DesignerRecord) => {
    if (!currentUser) return;
    await runAsync(async () => {
      downloadDesignerPDF(record);
      if (firebaseUser && currentUser.authMode === 'firebase') {
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'export',
          `downloaded PDF report for "${record.input.brandName}"`
        );
      } else {
        const nextLog = appendActivity(
          currentUser.email,
          'export',
          `downloaded PDF report for "${record.input.brandName}"`
        );
        setLocalActivity(nextLog);
      }
      showToast(`PDF dossier downloaded for ${record.input.brandName}`);
    });
  };

  const userScopedRecords = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === 'Admin') return records;
    return records.filter((r) => r.email.toLowerCase() === currentUser.email.toLowerCase());
  }, [currentUser, records]);

  const handleExportCSV = async (allRecords = false) => {
    if (!currentUser) return;
    await runAsync(async () => {
      const dataset = allRecords && currentUser.role === 'Admin' ? records : userScopedRecords;
      const filename = allRecords
        ? 'vibe_and_vogue_all_designers_validation.csv'
        : 'vibe_and_vogue_my_assessments.csv';
      exportRecordsToCSV(dataset, filename);
      if (firebaseUser && currentUser.authMode === 'firebase') {
        await appendActivityToFirestore(
          firebaseUser.uid,
          currentUser.email,
          'export',
          `exported ${dataset.length} assessment records to CSV`
        );
      } else {
        const nextLog = appendActivity(
          currentUser.email,
          'export',
          `exported ${dataset.length} assessment records to CSV`
        );
        setLocalActivity(nextLog);
      }
      showToast(`Exported ${dataset.length} records to CSV`);
    });
  };

  const handleResetDemoData = async () => {
    if (!currentUser || currentUser.role !== 'Admin') return;
    await runAsync(() => {
      const result = resetDemoRecords(currentUser.email);
      setLocalRecords(result.records);
      setLocalActivity(result.activity);
      setStallFee(85000);
      setActiveRecordId(null);
      showToast('Restored 8 sample designer records & ₹85,000 stall fee');
    });
  };

  const handleOpenRecordInStudio = (record: DesignerRecord) => {
    setDesignerInput(record.input);
    setActiveRecordId(record.id);
    setActiveView('studio');
    setStudioStep(3);
  };

  const activeRecord = useMemo(() => {
    if (!activeRecordId) return null;
    return records.find((r) => r.id === activeRecordId) ?? null;
  }, [activeRecordId, records]);

  const currentMetrics = useMemo(() => {
    if (activeRecord) return activeRecord.metrics;
    return calculateAssessment(designerInput, stallFee);
  }, [activeRecord, designerInput, stallFee]);

  if (!initialized || !authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF7F2] text-[#4A102A]">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthScreen
        onGoogleSignIn={handleGoogleSignIn}
        onLogin={handleLogin}
        onSignUp={handleSignUp}
        isLoading={isLoading}
      />
    );
  }

  const effectiveView: AppView =
    activeView === 'admin' && currentUser.role !== 'Admin' ? 'studio' : activeView;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2] text-[#1F171A]">
      <Header
        user={currentUser}
        activeView={effectiveView}
        onNavigate={setActiveView}
        onLogout={handleLogout}
        isLoading={isLoading}
      />

      {/* Persistent Async Loading & Toast Feedback */}
      {(isLoading || toastMessage) && (
        <div className="fixed bottom-5 right-5 z-40 max-w-sm no-print">
          {isLoading ? (
            <div className="px-4 py-2.5 rounded-xl bg-[#4A102A] text-[#FAF7F2] shadow-lg flex items-center gap-2.5 text-xs font-medium">
              <Loader2 className="w-4 h-4 animate-spin text-[#E8D9B8]" />
              <span>Syncing studio workspace...</span>
            </div>
          ) : (
            toastMessage && (
              <div
                role="status"
                className="px-4 py-2.5 rounded-xl bg-[#1F171A] text-[#FAF7F2] shadow-lg flex items-center gap-2.5 text-xs font-medium border border-[#C59B48]/40"
              >
                <CheckCircle2 className="w-4 h-4 text-[#E8D9B8] shrink-0" />
                <span>{toastMessage}</span>
              </div>
            )
          )}
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {effectiveView === 'studio' && (
          <div className="space-y-6">
            {/* Stepper Bar */}
            <div className="p-2 rounded-xl bg-[#F3EDE3] border border-[#E2D9CE] flex flex-wrap items-center gap-2">
              {STUDIO_STEPS.map((item) => {
                const canClick =
                  item.step <= 2 || (item.step >= 3 && activeRecord !== null);
                const isActive = studioStep === item.step;
                return (
                  <button
                    key={item.step}
                    type="button"
                    disabled={!canClick}
                    onClick={() => canClick && setStudioStep(item.step)}
                    className={`flex-1 min-w-[140px] px-4 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap text-center ${
                      isActive
                        ? 'bg-[#4A102A] text-white'
                        : canClick
                          ? 'text-[#1F171A] hover:bg-white/70'
                          : 'text-[#9A8D91] cursor-not-allowed'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {studioStep === 1 && (
              <StepOnboarding
                user={currentUser}
                stallFee={stallFee}
                onStartAssessment={() => setStudioStep(2)}
              />
            )}

            {studioStep === 2 && (
              <StepInputs
                user={currentUser}
                input={designerInput}
                stallFee={stallFee}
                isLoading={isLoading}
                onChangeInput={handleInputChange}
                onUpdateStallFee={handleUpdateStallFee}
                onBack={() => setStudioStep(1)}
                onRunAssessment={handleRunAssessment}
              />
            )}

            {studioStep === 3 && (
              <StepResults
                input={activeRecord ? activeRecord.input : designerInput}
                metrics={currentMetrics}
                onEditInputs={() => setStudioStep(2)}
                onProceedToReserve={() => {
                  if (activeRecord) {
                    setStudioStep(4);
                  } else {
                    handleRunAssessment().then(() => setStudioStep(4));
                  }
                }}
              />
            )}

            {studioStep === 4 && activeRecord && (
              <StepReserveExport
                user={currentUser}
                record={activeRecord}
                isLoading={isLoading}
                onUpdateStatus={handleUpdateRecordStatus}
                onDownloadPDF={handleDownloadPDF}
                onDownloadCSV={() => handleExportCSV(false)}
                onBackToResults={() => setStudioStep(3)}
                onViewRecords={() => setActiveView('records')}
              />
            )}
          </div>
        )}

        {effectiveView === 'records' && (
          <RecordsView
            user={currentUser}
            records={userScopedRecords}
            isLoading={isLoading}
            onLoadRecord={handleOpenRecordInStudio}
            onDownloadPDF={handleDownloadPDF}
            onExportCSV={() => handleExportCSV(currentUser.role === 'Admin')}
            onStartNew={() => {
              setActiveRecordId(null);
              setActiveView('studio');
              setStudioStep(2);
            }}
          />
        )}

        {effectiveView === 'admin' && currentUser.role === 'Admin' && (
          <AdminDashboard
            currentUser={currentUser}
            isFirebaseConnected={Boolean(firebaseUser && currentUser.authMode === 'firebase')}
            users={users}
            authorizedUsers={authorizedUsers}
            loginEvents={loginEvents}
            records={records}
            stallFee={stallFee}
            isLoading={isLoading}
            onConnectGoogleFirebase={handleGoogleSignIn}
            onUpdateUserRole={handleUpdateUserRole}
            onUpdateStatus={handleUpdateRecordStatus}
            onUpdateStallFee={handleUpdateStallFee}
            onExportAllCSV={() => handleExportCSV(true)}
            onResetDemoData={handleResetDemoData}
            onOpenRecordInStudio={handleOpenRecordInStudio}
          />
        )}

        {effectiveView === 'activity' && (
          <ActivityLogPanel user={currentUser} entries={activityLog} />
        )}

        {effectiveView === 'profile' && (
          <ProfileView
            user={currentUser}
            userRecords={records.filter(
              (r) => r.email.toLowerCase() === currentUser.email.toLowerCase()
            )}
            onLogout={handleLogout}
            onGoToStudio={() => setActiveView('studio')}
          />
        )}
      </main>

      <footer className="border-t border-[#E2D9CE] bg-[#F3EDE3] px-6 py-5 text-center text-xs text-[#6B5D62] no-print">
        Venture by Nishita Singh | nishita.0251mba514@dgu.ac.in | DBS Global University, Venture Quest
      </footer>
    </div>
  );
}
