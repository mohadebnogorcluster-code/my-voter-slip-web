import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { get, onValue, ref, set } from 'firebase/database';
import { Loader2, LogOut, Printer } from 'lucide-react';
import {
  auth,
  handleDatabaseError,
  isSuperAdminEmail,
  OperationType,
  rtdb,
  SUPER_ADMIN_EMAIL,
} from './firebase';
import type {
  PollingCenter,
  SeatPlanRecord,
  SlipPrintConfig,
  UserRequest,
  VoterRecord,
} from './types/schema';
import { buildDefaultPrintConfig, formatBnNumber } from './utils/slipHelpers';
import {
  buildCentersList,
  encodeEmailKey,
  enrichVotersWithCenters,
  extractSettingsFromRtdb,
  filterCentersByUserScope,
  filterVotersByUserScope,
  findExistingAccountByEmail,
  mergeUserRecordPair,
  normalizeUserRequestRecord,
  parseRtdbVotersSnapshot,
  readCachedCenters,
  readCachedSeatPlans,
  readCachedVoters,
  syncAccountAcrossNodes,
  writeCachedCenters,
  writeCachedSeatPlans,
  writeCachedVoters,
} from './utils/rtdbHelpers';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { ActivationView } from './components/ActivationView';
import { VoterSearchWorkspace } from './components/VoterSearchWorkspace';
import { A4PrintStudio } from './components/A4PrintStudio';
import { SlipSettingsView } from './components/SlipSettingsView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { SeatPlanManager } from './components/SeatPlanManager';
import { DeveloperFooter, SITE_LOGO_SRC } from './components/DeveloperFooter';
import { ShareColorSlipModal } from './components/ShareColorSlipModal';
import { PdfVoterUploadView } from './components/PdfVoterUploadView';

type ActiveView = 'search' | 'print' | 'seat-plan' | 'pdf-upload' | 'settings' | 'admin';

function PortalShell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);

  const [userRequest, setUserRequest] = useState<UserRequest | null>(null);
  const [requestChecked, setRequestChecked] = useState(false);

  const [activeView, setActiveView] = useState<ActiveView>('search');
  const [printQueue, setPrintQueue] = useState<VoterRecord[]>([]);
  const [printConfig, setPrintConfig] = useState<SlipPrintConfig>(() =>
    buildDefaultPrintConfig(null)
  );

  const [allVoters, setAllVoters] = useState<VoterRecord[]>(() => readCachedVoters());
  const [centersList, setCentersList] = useState<PollingCenter[]>(() => readCachedCenters());
  const [seatPlans, setSeatPlans] = useState<SeatPlanRecord[]>(() => readCachedSeatPlans());
  const [voterRefreshKey, setVoterRefreshKey] = useState(0);
  const [seatPlanModalOpen, setSeatPlanModalOpen] = useState(false);
  const [seatPlanDefaultCenterId, setSeatPlanDefaultCenterId] = useState<string | undefined>(
    undefined
  );
  const [shareVoter, setShareVoter] = useState<VoterRecord | null>(null);

  const userRequestRef = useRef<UserRequest | null>(null);
  const rawSettingsRef = useRef<unknown>(null);
  const votersRef = useRef<VoterRecord[]>(allVoters);
  const explicitCentersRef = useRef<unknown>(null);
  const configHydratedRef = useRef(false);
  const printConfigRef = useRef<SlipPrintConfig>(printConfig);
  printConfigRef.current = printConfig;

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setIsAdmin(false);
        setAdminChecked(false);
        setUserRequest(null);
        setRequestChecked(false);
        setPrintQueue([]);
        configHydratedRef.current = false;
        userRequestRef.current = null;
      }
    });
    return () => unsub();
  }, []);

  // Recognize Super Admin & subscribe to BOTH RTDB `users/${uid}` and `user_requests/${uid}`
  // plus cross-browser email detection/synchronization
  useEffect(() => {
    if (!user) return;
    let active = true;
    const isBootstrappedSuperAdmin = isSuperAdminEmail(user.email);

    if (isBootstrappedSuperAdmin) {
      setIsAdmin(true);
      setAdminChecked(true);
    } else {
      setIsAdmin(false);
      setAdminChecked(false);
    }
    setRequestChecked(false);

    async function checkAdminRecord() {
      try {
        const adminRef = ref(rtdb, `settings/admins/${user!.uid}`);
        const snap = await get(adminRef);
        if (!active) return;
        if (snap.exists()) {
          setIsAdmin(true);
        } else if (isBootstrappedSuperAdmin) {
          try {
            await set(adminRef, {
              uid: user!.uid,
              email: user!.email ?? SUPER_ADMIN_EMAIL,
              createdAt: Date.now(),
            });
          } catch {
            // Rules may restrict writes; Super Admin email remains active
          }
        }
        if (isBootstrappedSuperAdmin) {
          try {
            const uRef = ref(rtdb, `users/${user!.uid}`);
            const uSnap = await get(uRef);
            const uVal = uSnap.val() as Record<string, unknown> | null;
            if (!uVal || uVal.role !== 'admin' || uVal.status !== 'approved') {
              await set(uRef, {
                ...(uVal ?? {}),
                userId: user!.uid,
                uid: user!.uid,
                email: user!.email ?? SUPER_ADMIN_EMAIL,
                emailLower: (user!.email ?? SUPER_ADMIN_EMAIL).trim().toLowerCase(),
                role: 'admin',
                status: 'approved',
                updatedAt: Date.now(),
                createdAt: (uVal && uVal.createdAt) || Date.now(),
              });
            }
          } catch {
            // Rules may restrict direct role writes; ignore safely
          }
        }
      } catch {
        // Ignore if settings/admins is unreadable before approval; users/{uid}.role still checked
      } finally {
        if (active) setAdminChecked(true);
      }
    }

    checkAdminRecord();

    let latestUserNode: UserRequest | null = null;
    let latestRequestNode: UserRequest | null = null;
    let latestEmailSynced: UserRequest | null = null;
    let usersLoaded = false;
    let reqsLoaded = false;
    let emailChecked = !user.email;
    let emailIndexSyncedOnce = false;

    const applyHydratedAccount = (data: UserRequest | null) => {
      if (!active) return;
      userRequestRef.current = data;
      setUserRequest(data);
      if (data) {
        if (data.role === 'admin') {
          setIsAdmin(true);
        }
        setPrintConfig((prev) => {
          const base = configHydratedRef.current ? prev : buildDefaultPrintConfig(data);
          configHydratedRef.current = true;
          const { slipConfigPatch } = extractSettingsFromRtdb(
            rawSettingsRef.current,
            base,
            data
          );
          return { ...base, ...slipConfigPatch };
        });

        // Ensure approved email index is synced so any other browser detects it instantly
        if (data.status === 'approved' && user.email && !emailIndexSyncedOnce) {
          emailIndexSyncedOnce = true;
          set(ref(rtdb, `approved_emails/${encodeEmailKey(user.email)}`), {
            ...data,
            userId: user.uid,
            email: user.email,
            emailLower: user.email.trim().toLowerCase(),
            updatedAt: data.updatedAt ?? Date.now(),
          }).catch(() => {});
        }
      }
      if (usersLoaded || reqsLoaded || emailChecked) {
        setRequestChecked(true);
      }
    };

    const recomputeAccount = () => {
      const mergedDirect = mergeUserRecordPair(latestUserNode, latestRequestNode);
      const best = mergeUserRecordPair(mergedDirect, latestEmailSynced);
      applyHydratedAccount(best);
    };

    const unsubUser = onValue(
      ref(rtdb, `users/${user.uid}`),
      (snap) => {
        if (!active) return;
        usersLoaded = true;
        latestUserNode = snap.exists()
          ? normalizeUserRequestRecord(user.uid, snap.val(), 'users')
          : null;
        recomputeAccount();
      },
      () => {
        if (!active) return;
        usersLoaded = true;
        recomputeAccount();
      }
    );

    const unsubReq = onValue(
      ref(rtdb, `user_requests/${user.uid}`),
      (snap) => {
        if (!active) return;
        reqsLoaded = true;
        latestRequestNode = snap.exists()
          ? normalizeUserRequestRecord(user.uid, snap.val(), 'user_requests')
          : null;
        recomputeAccount();
      },
      () => {
        if (!active) return;
        reqsLoaded = true;
        recomputeAccount();
      }
    );

    // Detect any existing active/approved account by email across browsers & mobile app
    if (user.email) {
      findExistingAccountByEmail(rtdb, user.email, user.uid)
        .then(async (found) => {
          if (!active) return;
          emailChecked = true;
          if (found) {
            const normalizedForCurrentUid: UserRequest = {
              ...found,
              userId: user.uid,
              email: user.email ?? found.email,
            };
            latestEmailSynced = normalizedForCurrentUid;
            recomputeAccount();

            // Synchronize to current UID's nodes if missing or status upgraded
            const mergedDirect = mergeUserRecordPair(latestUserNode, latestRequestNode);
            if (
              !mergedDirect ||
              (normalizedForCurrentUid.status === 'approved' &&
                mergedDirect.status !== 'approved')
            ) {
              await syncAccountAcrossNodes(
                rtdb,
                user.uid,
                user.email,
                normalizedForCurrentUid
              );
            }
          } else {
            recomputeAccount();
          }
        })
        .catch(() => {
          if (!active) return;
          emailChecked = true;
          recomputeAccount();
        });
    }

    return () => {
      active = false;
      unsubUser();
      unsubReq();
    };
  }, [user?.uid, user?.email]);

  const handleSyncVotersIntoQueue = (latestVoters: VoterRecord[]) => {
    if (latestVoters.length === 0) return;
    const byId = new Map(latestVoters.map((v) => [v.id, v]));
    setPrintQueue((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((item) => {
        const updated = byId.get(item.id);
        if (
          updated &&
          (updated.buildingName !== item.buildingName ||
            updated.roomNumber !== item.roomNumber ||
            updated.ward !== item.ward ||
            (updated.voterAreaCode ?? '') !== (item.voterAreaCode ?? '') ||
            updated.union !== item.union)
        ) {
          changed = true;
          return updated;
        }
        return item;
      });
      return changed ? next : prev;
    });
  };

  const hasWorkspaceAccess = isAdmin || userRequest?.status === 'approved';

  // Attach single top-level RTDB `settings` & `voters` listeners once workspace access is granted
  useEffect(() => {
    if (!user?.uid || !hasWorkspaceAccess) return;

    const unsubSettings = onValue(
      ref(rtdb, 'settings'),
      (snap) => {
        const rawVal = snap.val();
        rawSettingsRef.current = rawVal;
        const { slipConfigPatch, seatPlans: nextPlans, explicitCenters } =
          extractSettingsFromRtdb(rawVal, printConfigRef.current, userRequestRef.current);

        explicitCentersRef.current = explicitCenters;
        setSeatPlans(nextPlans);
        writeCachedSeatPlans(nextPlans);

        if (Object.keys(slipConfigPatch).length > 0) {
          setPrintConfig((prev) => ({ ...prev, ...slipConfigPatch }));
        }

        const mergedCenters = buildCentersList(votersRef.current, explicitCenters);
        setCentersList(mergedCenters);
        writeCachedCenters(mergedCenters);
      },
      (err) => {
        handleDatabaseError(err, OperationType.LIST, 'settings');
      }
    );

    const unsubVoters = onValue(
      ref(rtdb, 'voters'),
      (snap) => {
        const parsed = parseRtdbVotersSnapshot(snap.val());
        votersRef.current = parsed;
        setAllVoters(parsed);
        writeCachedVoters(parsed);
        handleSyncVotersIntoQueue(parsed);

        const mergedCenters = buildCentersList(parsed, explicitCentersRef.current);
        setCentersList(mergedCenters);
        writeCachedCenters(mergedCenters);
      },
      (err) => {
        handleDatabaseError(err, OperationType.LIST, 'voters');
      }
    );

    return () => {
      unsubSettings();
      unsubVoters();
    };
  }, [user?.uid, hasWorkspaceAccess]);

  const enrichedVoters = useMemo(
    () => enrichVotersWithCenters(allVoters, centersList),
    [allVoters, centersList]
  );

  useEffect(() => {
    handleSyncVotersIntoQueue(enrichedVoters);
  }, [enrichedVoters]);

  const scopedCenters = useMemo(
    () => filterCentersByUserScope(centersList, userRequest, isAdmin),
    [centersList, userRequest, isAdmin]
  );

  const scopedVoters = useMemo(
    () => filterVotersByUserScope(enrichedVoters, scopedCenters, userRequest, isAdmin),
    [enrichedVoters, scopedCenters, userRequest, isAdmin]
  );

  const scopedSeatPlans = useMemo(() => {
    if (isAdmin) return seatPlans;
    const allowedIds = new Set(scopedCenters.map((c) => c.id));
    return seatPlans.filter((p) => allowedIds.has(p.centerId));
  }, [seatPlans, scopedCenters, isAdmin]);

  const queuedIds = useMemo(() => new Set(printQueue.map((v) => v.id)), [printQueue]);

  const handleToggleQueue = (voter: VoterRecord) => {
    setPrintQueue((prev) =>
      prev.some((v) => v.id === voter.id)
        ? prev.filter((v) => v.id !== voter.id)
        : [...prev, voter]
    );
  };

  const handleAddManyToQueue = (voters: VoterRecord[]) => {
    setPrintQueue((prev) => {
      const existing = new Set(prev.map((v) => v.id));
      const additions = voters.filter((v) => !existing.has(v.id));
      return [...prev, ...additions];
    });
  };

  const handleQuickPrintSingle = (voter: VoterRecord) => {
    setPrintQueue((prev) => {
      if (prev.length === 0) return [voter];
      if (prev.some((v) => v.id === voter.id)) return prev;
      return [...prev, voter];
    });
    setActiveView('print');
  };

  const handleRemoveFromQueue = (voterId: string) => {
    setPrintQueue((prev) => prev.filter((v) => v.id !== voterId));
  };

  const handleSeatPlanUpdated = () => {
    setVoterRefreshKey((k) => k + 1);
  };

  const handleOpenSeatPlanModal = (centerId?: string) => {
    setSeatPlanDefaultCenterId(centerId);
    setSeatPlanModalOpen(true);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
          ভোটার স্লিপ পোর্টাল চালু হচ্ছে...
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (!adminChecked || !requestChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
          অ্যাকাউন্টের অনুমতি যাচাই করা হচ্ছে...
        </div>
      </div>
    );
  }

  const handleSyncAccountByEmail = async (emailOverride?: string): Promise<boolean> => {
    if (!user) return false;
    const lookupEmail = (emailOverride || user.email || '').trim();
    if (!lookupEmail) return false;
    const found = await findExistingAccountByEmail(rtdb, lookupEmail, user.uid);
    if (!found) return false;
    const synced: UserRequest = {
      ...found,
      userId: user.uid,
      email: user.email || found.email || lookupEmail,
    };
    await syncAccountAcrossNodes(rtdb, user.uid, user.email || lookupEmail, synced);
    userRequestRef.current = synced;
    setUserRequest(synced);
    return synced.status === 'approved';
  };

  if (!hasWorkspaceAccess) {
    return (
      <ActivationView
        user={user}
        existingRequest={userRequest}
        onSignOut={handleSignOut}
        onSyncAccountByEmail={handleSyncAccountByEmail}
      />
    );
  }

  const navItems: { id: ActiveView; label: string }[] = [
    { id: 'search', label: 'ভোটার অনুসন্ধান' },
    {
      id: 'print',
      label: `এ৪ প্রিন্ট স্টুডিও${
        printQueue.length > 0 ? ` (${formatBnNumber(printQueue.length)})` : ''
      }`,
    },
    { id: 'seat-plan', label: 'আসন বিন্যাস' },
    { id: 'pdf-upload', label: 'PDF আপলোড' },
    { id: 'settings', label: 'স্লিপ প্রোফাইল' },
  ];
  if (isAdmin) {
    navItems.push({ id: 'admin', label: 'অ্যাডমিন কনসোল' });
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — Nav links — Primary action */}
      <header className="no-print sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="h-1 bg-emerald-700 w-full" aria-hidden="true" />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveView('search')}
            className="flex items-center gap-3 text-left whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src={SITE_LOGO_SRC}
              alt="ভোটার স্লিপ লোগো"
              className="w-9 h-9 rounded-lg object-cover border border-slate-200 shadow-xs shrink-0"
            />
            <span className="leading-tight">
              <span className="block text-base sm:text-lg font-bold tracking-tight text-slate-900">
                ভোটার স্লিপ পোর্টাল
              </span>
              <span className="block text-[11px] font-medium text-emerald-700">
                শিক্ষক ডায়েরি
              </span>
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-emerald-700 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveView('print')}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              প্রিন্ট তালিকা ({formatBnNumber(printQueue.length)})
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="সাইন আউট"
              title={`সাইন আউট (${user.email ?? 'ব্যবহারকারী'})`}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">সাইন আউট</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav className="md:hidden border-t border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 print:max-w-none print:p-0 print:m-0">
        {activeView === 'search' && (
          <>
            <VoterSearchWorkspace
              userRequest={userRequest}
              isAdmin={isAdmin}
              allVoters={scopedVoters}
              centersList={scopedCenters}
              queuedIds={queuedIds}
              onToggleQueue={handleToggleQueue}
              onAddManyToQueue={handleAddManyToQueue}
              onQuickPrintSingle={handleQuickPrintSingle}
              onShareSingle={setShareVoter}
              onOpenPrintStudio={() => setActiveView('print')}
              refreshKey={voterRefreshKey}
              onCentersLoaded={isAdmin ? setCentersList : undefined}
              onVotersUpdated={handleSyncVotersIntoQueue}
              onOpenSeatPlanModal={handleOpenSeatPlanModal}
              canManageSeatPlan={true}
            />
            <SeatPlanManager
              centers={scopedCenters}
              allVoters={scopedVoters}
              seatPlans={scopedSeatPlans}
              currentUserId={user.uid}
              defaultCenterId={seatPlanDefaultCenterId}
              isModalOpen={seatPlanModalOpen}
              onOpenModal={() => setSeatPlanModalOpen(true)}
              onCloseModal={() => setSeatPlanModalOpen(false)}
              onSeatPlanUpdated={handleSeatPlanUpdated}
              showTable={false}
            />
          </>
        )}

        {activeView === 'print' && (
          <A4PrintStudio
            voters={printQueue}
            config={printConfig}
            userRequest={userRequest}
            userId={user.uid}
            onChangeConfig={setPrintConfig}
            onRemoveVoter={handleRemoveFromQueue}
            onClearQueue={() => setPrintQueue([])}
            onBackToSearch={() => setActiveView('search')}
            onShareVoter={setShareVoter}
          />
        )}

        {activeView === 'seat-plan' && (
          <SeatPlanManager
            centers={scopedCenters}
            allVoters={scopedVoters}
            seatPlans={scopedSeatPlans}
            currentUserId={user.uid}
            defaultCenterId={seatPlanDefaultCenterId}
            isModalOpen={seatPlanModalOpen}
            onOpenModal={() => setSeatPlanModalOpen(true)}
            onCloseModal={() => setSeatPlanModalOpen(false)}
            onSeatPlanUpdated={handleSeatPlanUpdated}
          />
        )}

        {activeView === 'pdf-upload' && (
          <PdfVoterUploadView
            user={user}
            userRequest={userRequest}
            isAdmin={isAdmin}
            centersList={centersList}
          />
        )}

        {activeView === 'settings' && (
          <SlipSettingsView
            userId={user.uid}
            userEmail={user.email ?? ''}
            isAdmin={isAdmin}
            userRequest={userRequest}
            printConfig={printConfig}
            onUpdatePrintConfig={setPrintConfig}
          />
        )}

        {activeView === 'admin' && isAdmin && (
          <AdminConsoleView
            adminUid={user.uid}
            allVoters={enrichedVoters}
            centersList={centersList}
            seatPlans={seatPlans}
            printConfig={printConfig}
            onUpdatePrintConfig={setPrintConfig}
            onCentersLoaded={setCentersList}
            onSeatPlanUpdated={handleSeatPlanUpdated}
          />
        )}
      </main>
      <ShareColorSlipModal
        voter={shareVoter}
        config={printConfig}
        onClose={() => setShareVoter(null)}
      />
      <DeveloperFooter />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalShell />
    </ErrorBoundary>
  );
}
