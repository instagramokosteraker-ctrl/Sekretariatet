/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  Binary,
  CloudOff,
  Compass,
  Database,
  Eye,
  FolderPlus,
  GitBranch,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Mic,
  Moon,
  Plus,
  Radio,
  Shuffle,
  SlidersHorizontal,
  Sun,
  Timer,
  Trophy,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CardPunch,
  CloudSeasonSnapshot,
  ClubSettings,
  CompClass,
  CompetitionMeta,
  CompetitionSummary,
  Competitor,
  Course,
  EmergencySettings,
  EventLifecycleStatus,
  EventorIntegrationStatus,
  FullCardReadoutPayload,
  LiveEventItem,
  MeosAppState,
  OfficialRoleMode,
  PublicCompetitorResult,
  RawSIFrameLog,
  RocIntegrationStatus,
  RunnerDbEntry,
  RunnerDbSource,
  RunnerStatus,
  SeriesStandingsBundle,
  SICardSeries,
  SIStation,
} from './types/sportident';
import type {
  ReadoutReassignmentAuditEntry,
  ResultReassignmentResponse,
} from './types/readoutReassignment';
import {
  buildSi5ReadoutFrame,
  buildSi6ReadoutBlockFrames,
  buildSi10ReadoutBlockFrames,
  buildTransRecFrame,
  decodeSingleFrame,
  hexToBytes,
  inferCardSeries,
  parseSi5SheetToReadout,
  parseSi6BlocksToReadout,
  parseSi9BlocksToReadout,
} from './services/sportidentProtocol';
import {
  playMeosFeedbackTone,
  sportidentSerial,
  type SerialConnectionStatus,
  type UsbStationMode,
} from './services/sportidentWebSerial';
import {
  sportidentReaderBt,
  type ReaderBtConnectionStatus,
} from './services/sportidentReaderBt';
import {
  offlineReadoutQueue,
  type OfflineQueueSnapshot,
  type ReadoutDeliveryResult,
} from './services/offlineReadoutQueue';
import {
  getLatestReadoutId,
  createDuplicateReadoutHistoryUpdate,
  getWrongCompetitorIssueUpdateForFailure,
  isEligibleProcessedMpReadoutDeletion,
  isEligibleUnknownReadoutDeletion,
  isEligibleWrongCompetitorReadout,
  readoutHistoryStore,
  sortReadoutHistory,
  type ReadoutHistoryRecord,
} from './services/readoutHistoryStore';
import {
  apiFetch,
  ensureApiResponseOk,
  getStoredAuthSession,
  readApiResponseJson,
  setStoredAuthSession,
  logoutSecretariatSession,
  subscribeAuthSession,
  verifyStoredSessionOnline,
  completeGoogleRedirectLogin,
  createGoogleAuthSession,
  hasPendingGoogleRedirect,
  type StoredAuthSession,
  type GoogleRedirectError,
} from './services/authClient';
import {
  getStockholmTodayIso,
  loadFullSeasonFromFirestore,
  subscribeFirebaseAuth,
  syncFullSeasonToFirestore,
  createCompetitionInFirestore,
  saveCompetitionImportToFirestore,
  saveDirectCompetitionEntryToFirestore,
  saveClassStartDrawToFirestore,
  activateCompetitionInFirestore,
  updateCompetitionMetadataInFirestore,
  saveCourseToFirestore,
  deleteCourseFromFirestore,
  subscribeCoursesFromFirestore,
  saveClassToFirestore,
  deleteClassFromFirestore,
  subscribeClassesFromFirestore,
  saveStationToFirestore,
  deleteStationFromFirestore,
  updateCompetitorInFirestore,
  updateCompetitorRentalReturnedInFirestore,
  deleteCompetitorFromFirestore,
  getCompetitorDeletionImpactFromFirestore,
  deleteRunnerDbEntryFromFirestore,
  saveRunnerDbEntriesToFirestore,
  updateRunnerDbEntryInFirestore,
  recalculateCompetitionFromFirestore,
  auth,
  subscribePublicCompetitionSummaries,
  subscribeCompetitionMetadataFromFirestore,
  loadClubSettingsFromFirestore,
  subscribeClubSettingsFromFirestore,
  subscribeActiveEventIdFromFirestore,
  subscribeRunnerDbFromFirestore,
  subscribeCompetitorsFromFirestore,
  subscribeStationPunchesFromFirestore,
  subscribePublicResultsFromFirestore,
  publishPublicCompetitionMetadataToFirestore,
  seedPublicResultProjectionsFromFirestore,
  loadRunnerDbEntriesFromFirestore,
  saveLearnedRunnerDbEntryToFirestore,
} from './firebase';
import {
  applyFirestoreRadioPunches,
  type FirestoreLiveRadioPunch,
} from './utils/firestoreLiveResults';
import { onAuthStateChanged } from 'firebase/auth';
import { ReadoutDashboard } from './components/ReadoutDashboard';
import { ForestSafetyView } from './components/ForestSafetyView';
import { SpeakerResultsView } from './components/SpeakerResultsView';
import { EntriesRegistrationView } from './components/EntriesRegistrationView';
import { RunnerDatabaseView } from './components/RunnerDatabaseView';
import { DrawView } from './components/DrawView';
import { CompetitionSettingsView } from './components/CompetitionSettingsView';
import { CoursesClassesView } from './components/CoursesClassesView';
import { HardwareStationsView } from './components/HardwareStationsView';
import { ProtocolInspectorView } from './components/ProtocolInspectorView';
import { PublicPortalView } from './components/PublicPortalView';
import { StartCorralView } from './components/StartCorralView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { AuthGateView } from './components/AuthGateView';
import { AccessControlView } from './components/AccessControlView';
import { applyClubThemeToDocument } from './utils/clubTheme';
import { getEffectiveCompetitionStatus } from './utils/competitionLifecycle';
import { getReadoutFeedbackTone } from './utils/readoutAudioFeedback';
import { useCompetitionLifecycleClock } from './hooks/useCompetitionLifecycleClock';
import {
  buildPublicCompetitionUrl,
  buildSecretariatUrl,
  parsePathnameToRoute,
  type AppRouteState,
  type PublicCompetitionTab,
} from './utils/competitionNavigation';
import { readEventorLocalConfig } from './utils/eventorLocalConfig';
import { EventorNetworkError, fetchEventorXml } from './utils/eventorClient';
import {
  buildEventorClassMapping,
  parseEventorImportApiResponse,
} from './utils/eventorImport';
import { shouldUseFirestoreClassDrawFallback } from './utils/classDrawFallback';
import {
  parseEventorXml,
  type ParsedEventorRunner,
  type ParsedEventorXml,
} from './utils/eventorXml';
import {
  buildEffectiveCourseImportBatch,
  parseIofXmlDocument,
  type ParsedIofDocument,
} from './utils/iofXml';

type MeosTab =
  | 'competition_settings'
  | 'courses'
  | 'entries'
  | 'readout'
  | 'start_corral'
  | 'forest'
  | 'results'
  | 'draw'
  | 'hardware'
  | 'season'
  | 'runner_db'
  | 'access'
  | 'protocol';

interface PublicPortalContext {
  competitionId: string | null;
  classFilter: string | null;
  publicTab: PublicCompetitionTab;
}

const NAV_ITEMS: {
  id: MeosTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'competition_settings', label: 'Tävlingsinställningar', icon: SlidersHorizontal },
  { id: 'courses', label: 'Banor & Klasser', icon: GitBranch },
  { id: 'hardware', label: 'SportIdent, ROC & USB', icon: Radio },
  { id: 'entries', label: 'Direktanmälan', icon: UserPlus },
  { id: 'draw', label: 'Lottning', icon: Shuffle },
  { id: 'start_corral', label: 'Startfålla och startlista', icon: Timer },
  { id: 'readout', label: 'Avläsning & Översikt', icon: Activity },
  { id: 'results', label: 'Speaker & Resultat', icon: Mic },
  { id: 'forest', label: 'Kvar i skogen', icon: Compass },
  { id: 'season', label: 'Tävlingar och Serier', icon: Trophy },
  { id: 'runner_db', label: 'Löpardatabas', icon: Database },
  { id: 'access', label: 'Klubbadmin och behörighet', icon: KeyRound },
];

const ROLE_MODE_LABELS: Record<OfficialRoleMode, string> = {
  ALL: 'Tävlingsledare (Alla vyer)',
  READOUT: 'Mål & Avläsning',
  START: 'Startpersonal & Startfålla',
  FOREST: 'Skogssäkerhet & Sök',
  SPEAKER: 'Speaker & Resultat',
};

const ROLE_ALLOWED_TABS: Record<OfficialRoleMode, MeosTab[]> = {
  ALL: [
    'competition_settings',
    'courses',
    'entries',
    'readout',
    'start_corral',
    'forest',
    'results',
    'draw',
    'hardware',
    'season',
    'runner_db',
    'access',
    'protocol',
  ],
  READOUT: ['readout', 'entries', 'forest', 'results', 'hardware'],
  START: ['start_corral', 'draw', 'entries', 'forest', 'hardware'],
  FOREST: ['forest', 'start_corral', 'readout', 'hardware'],
  SPEAKER: ['results', 'readout', 'forest', 'start_corral'],
};

function formatLifecycleLabel(status?: EventLifecycleStatus): string {
  if (status === 'LIVE') return 'Pågår';
  if (status === 'UPCOMING') return 'Kommande';
  return 'Avslutad';
}

async function apiRequestUnavailable(
  input: RequestInfo | URL,
  init: RequestInit,
  fallbackMessage: string
): Promise<boolean> {
  let response: Response;
  try {
    response = await apiFetch(input, init);
  } catch (error) {
    if (error instanceof TypeError) return true;
    throw error;
  }
  if (response.ok) return false;
  if (response.status === 404 || response.status === 405) return true;
  await ensureApiResponseOk(response, fallbackMessage);
  return false;
}

async function mirrorCompetitionMetadataToExpress(
  competitionId: string,
  patch: Partial<CompetitionMeta>
): Promise<void> {
  try {
    const response = await apiFetch(
      `/api/competitions/${encodeURIComponent(competitionId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    );
    if (response.status === 404 || response.status === 405) return;
    await ensureApiResponseOk(response, 'Tävlingsändringen sparades i Firestore men kunde inte speglas till servern.');
  } catch (error) {
    console.warn('Tävlingsmetadata sparades i Firestore men Express-spegeln kunde inte uppdateras:', error);
  }
}

async function mirrorNewCompetitionToExpress(params: {
  competition: CompetitionMeta;
  courses: Course[];
  classes: CompClass[];
}): Promise<void> {
  const competitionId = params.competition.id;
  if (!competitionId) return;
  try {
    const response = await apiFetch(
      `/api/competitions/${encodeURIComponent(competitionId)}/mirror`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      }
    );
    if (response.status === 404 || response.status === 405) return;
    await ensureApiResponseOk(response, 'Tävlingen skapades i Firestore men kunde inte speglas till servern.');
  } catch (error) {
    console.warn('Tävlingen skapades i Firestore men Express-spegeln kunde inte uppdateras:', error);
  }
}

export default function App() {
  const [route, setRoute] = useState<AppRouteState>(() =>
    typeof window !== 'undefined'
      ? parsePathnameToRoute(window.location.pathname, window.location.search)
      : {
          mode: 'SECRETARIAT',
          shortCode: null,
          competitionId: null,
          classFilter: null,
          publicTab: 'RESULTS',
        }
  );
  const [lastPublicShortCode, setLastPublicShortCode] = useState<
    string | null | undefined
  >(() => {
    if (typeof window === 'undefined') return undefined;
    const initial = parsePathnameToRoute(
      window.location.pathname,
      window.location.search
    );
    return initial.mode === 'PUBLIC' ? initial.shortCode : undefined;
  });

  const [authSession, setAuthSession] = useState<StoredAuthSession | null>(() =>
    getStoredAuthSession()
  );
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [googleRedirectError, setGoogleRedirectError] =
    useState<GoogleRedirectError | null>(null);

  const [roleMode, setRoleMode] = useState<OfficialRoleMode>(() => {
    if (typeof window === 'undefined') return 'ALL';
    const storedSess = getStoredAuthSession();
    if (storedSess && storedSess.user.sessionKind !== 'ADMIN') {
      return storedSess.user.officialRole as OfficialRoleMode;
    }
    const saved = localStorage.getItem('passersi_role_mode') as OfficialRoleMode | null;
    if (saved && saved in ROLE_ALLOWED_TABS) return saved;
    return 'ALL';
  });

  const [activeTab, setActiveTab] = useState<MeosTab>(() => {
    if (typeof window === 'undefined') return 'readout';
    const storedSess = getStoredAuthSession();
    if (storedSess && storedSess.user.sessionKind !== 'ADMIN') {
      const lockedRole = storedSess.user.officialRole as OfficialRoleMode;
      return ROLE_ALLOWED_TABS[lockedRole]?.[0] ?? 'readout';
    }
    const saved = localStorage.getItem('passersi_role_mode') as OfficialRoleMode | null;
    if (saved && saved in ROLE_ALLOWED_TABS) {
      return ROLE_ALLOWED_TABS[saved][0];
    }
    return 'readout';
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [createEventModalOpen, setCreateEventModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    let redirectWasPending = false;
    try {
      redirectWasPending = hasPendingGoogleRedirect();
    } catch {
      setGoogleRedirectError({
        code: 'auth/web-storage-unsupported',
        error: 'Webbläsaren kunde inte läsa redirectstatusen. Öppna PasserSI i en vanlig webbläsare.',
      });
    }

    void completeGoogleRedirectLogin().then((result) => {
      if (!active) return;
      if (result.status === 'error') {
        setGoogleRedirectError(result);
      } else if (result.status !== 'authenticated-user') {
        setGoogleRedirectError(null);
      }
    });

    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      if (u) {
        if (redirectWasPending) {
          console.info('[Google redirect diagnostic]', {
            stage: 'firebase-auth-state',
            firebaseUserPresent: true,
          });
        }
        setFirebaseUserPresent(true);
        try {
          const session = await createGoogleAuthSession(u);
          if (!session) {
            if (redirectWasPending) {
              console.info('[Google redirect diagnostic]', {
                stage: 'session-role-resolution',
                outcome: 'role-unassigned',
              });
              setGoogleRedirectError({
                code: 'auth/role-unassigned',
                error: 'Firebase autentiserade kontot, men det saknar en tilldelad roll i PasserSI. Be en administratör kontrollera inbjudan och behörighet.',
              });
            }
            setStoredAuthSession(null);
            setAuthSession(null);
          } else {
            if (redirectWasPending) {
              console.info('[Google redirect diagnostic]', {
                stage: 'session-role-resolution',
                outcome: 'resolved',
              });
            }
            setStoredAuthSession(session);
            setAuthSession(session);
            setGoogleRedirectError(null);
          }
        } catch (error: unknown) {
          if (redirectWasPending) {
            const errorCode =
              error &&
              typeof error === 'object' &&
              'code' in error &&
              typeof error.code === 'string'
                ? error.code
                : 'unknown';
            console.warn('[Google redirect diagnostic]', {
              stage: 'session-role-resolution',
              outcome: 'failed',
              errorCode,
            });
            if (!getStoredAuthSession()) {
              setGoogleRedirectError({
                code: 'auth/role-resolution-failed',
                error: 'Firebase autentiserade kontot, men PasserSI kunde inte verifiera dess roll. Kontrollera nätverksanslutningen och försök igen.',
              });
            }
          }
          // If token fetch fails, preserve existing session
        }
      } else {
        if (redirectWasPending) {
          console.info('[Google redirect diagnostic]', {
            stage: 'firebase-auth-state',
            firebaseUserPresent: false,
          });
        }
        setFirebaseUserPresent(false);
        setStoredAuthSession(null);
        setAuthSession(null);
      }
      setAuthReady(true);
    });

    const unsubSession = subscribeAuthSession((next) => {
      setAuthSession(next);
    });

    return () => {
      active = false;
      unsubAuth();
      unsubSession();
    };
  }, []);

  const handleChangeRoleMode = useCallback(
    (nextRole: OfficialRoleMode, persistPreference = true) => {
      setRoleMode(nextRole);
      if (persistPreference) {
        localStorage.setItem('passersi_role_mode', nextRole);
      }
      const allowed = ROLE_ALLOWED_TABS[nextRole];
      setActiveTab((prev) => (allowed.includes(prev) ? prev : allowed[0]));
      if (nextRole === 'START') {
        sportidentSerial.setUsbMode('START_CORRAL');
      } else if (nextRole === 'READOUT') {
        sportidentSerial.setUsbMode('READOUT');
      }
    },
    []
  );

  // Keep non-admin users within their assigned role.
  useEffect(() => {
    if (!authSession) return;
    if (authSession.user.sessionKind !== 'ADMIN') {
      const lockedRole = authSession.user.officialRole as OfficialRoleMode;
      handleChangeRoleMode(lockedRole, false);
      setCreateEventModalOpen(false);
    }
  }, [authSession, handleChangeRoleMode]);

  const handleLogout = useCallback(async () => {
    setMobileNavOpen(false);
    setCreateEventModalOpen(false);
    await logoutSecretariatSession();
  }, []);

  // New competition modal form state
  const [newEvtName, setNewEvtName] = useState('');
  const [newEvtDate, setNewEvtDate] = useState(() => getStockholmTodayIso());
  const [newEvtZeroTime, setNewEvtZeroTime] = useState('18:00:00');
  const [newEvtArena, setNewEvtArena] = useState('');
  const [newEvtSeriesName, setNewEvtSeriesName] = useState('');
  const [newEvtCopyCourses, setNewEvtCopyCourses] = useState(true);
  const [newEvtCourseParsed, setNewEvtCourseParsed] = useState<ParsedIofDocument | null>(null);
  const [newEvtCourseFileName, setNewEvtCourseFileName] = useState('');
  const [newEvtAutoClasses, setNewEvtAutoClasses] = useState(true);
  const [newEvtFreeStart, setNewEvtFreeStart] = useState(true);
  const [createEvtBusy, setCreateEvtBusy] = useState(false);
  const [createEvtError, setCreateEvtError] = useState<string | null>(null);

  const handleNewEvtCourseFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCreateEvtError(null);
    try {
      const rawText = await file.text();
      const parsed = parseIofXmlDocument(rawText);
      if (parsed.type !== 'CourseData' || parsed.courses.length === 0) {
        setCreateEvtError(
          'Filen innehöll inga banor (<CourseData>). Välj en IOF XML-banfil från Purple Pen, Condes eller OCAD.'
        );
        return;
      }
      setNewEvtCourseParsed(parsed);
      setNewEvtCourseFileName(file.name);
      if (!newEvtName.trim() && parsed.eventName) {
        setNewEvtName(parsed.eventName);
      }
    } catch (err: unknown) {
      setCreateEvtError(
        err instanceof Error ? err.message : 'Kunde inte läsa XML-banfilen.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const [firebaseUserPresent, setFirebaseUserPresent] = useState<boolean>(false);
  const [firebaseUserUid, setFirebaseUserUid] = useState<string | null>(null);
  const firestoreCompetitionsRef = useRef<CompetitionSummary[] | null>(null);
  const hydratingCompetitionListRef = useRef(false);
  useEffect(() => {
    const unsub = subscribeFirebaseAuth((u) => {
      const verifiedUid = u?.emailVerified ? u.uid : null;
      setFirebaseUserPresent(Boolean(verifiedUid));
      setFirebaseUserUid(verifiedUid);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    firestoreCompetitionsRef.current = null;
    if (!firebaseUserUid) return;

    return subscribePublicCompetitionSummaries(
      (competitions) => {
        firestoreCompetitionsRef.current = competitions;
        setCompetitionsList(competitions);
      },
      (error) => {
        console.error('Kunde inte prenumerera på tävlingar från Firestore:', error);
      }
    );
  }, [firebaseUserUid]);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('passersi_theme') === 'dark';
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('passersi_sound') !== 'off';
  });
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    localStorage.setItem('passersi_sound', soundEnabled ? 'on' : 'off');
  }, [soundEnabled]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('passersi_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('passersi_theme', 'light');
    }
  }, [darkMode]);

  // Browser URL history synchronization for public and Secretariat routes.
  useEffect(() => {
    const onPopState = () => {
      const next = parsePathnameToRoute(
        window.location.pathname,
        window.location.search
      );
      if (next.mode === 'PUBLIC') {
        setLastPublicShortCode(next.shortCode);
      }
      setRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigatePublicPortal = useCallback((shortCode: string | null) => {
    const targetPath = shortCode
      ? `/t/${encodeURIComponent(shortCode)}`
      : '/';
    const targetUrl = new URL(targetPath, window.location.origin);
    if (
      window.location.pathname !== targetUrl.pathname ||
      window.location.search !== targetUrl.search
    ) {
      window.history.pushState({}, '', targetUrl);
    }
    setLastPublicShortCode(shortCode);
    setRoute({
      mode: 'PUBLIC',
      shortCode,
      competitionId: null,
      classFilter: null,
      publicTab: 'RESULTS',
    });
  }, []);

  const navigatePublicCompetition = useCallback(
    (
      competitionId: string | null,
      classFilter: string | null = null,
      publicTab: PublicCompetitionTab = 'RESULTS'
    ) => {
      const targetUrl = buildPublicCompetitionUrl(
        competitionId,
        classFilter,
        publicTab
      );
      window.history.pushState({}, '', targetUrl);
      setLastPublicShortCode(null);
      setRoute({
        mode: 'PUBLIC',
        shortCode: null,
        competitionId,
        classFilter: competitionId ? classFilter : null,
        publicTab,
      });
    },
    []
  );

  const handlePublicTabChange = useCallback((publicTab: PublicCompetitionTab) => {
    const params = new URLSearchParams(window.location.search);
    if (publicTab === 'STARTLIST') params.set('tab', publicTab);
    else params.delete('tab');
    const search = params.toString();
    const targetUrl = `${window.location.pathname}${search ? `?${search}` : ''}`;
    window.history.replaceState({}, '', targetUrl);
    setRoute((current) =>
      current.mode === 'PUBLIC' ? { ...current, publicTab } : current
    );
  }, []);

  // Authoritative MeOS state synced via WebSockets
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [connectedMonitors, setConnectedMonitors] = useState(1);

  const [activeEventId, setActiveEventId] = useState<string>('');
  const activeEventIdRef = useRef<string>('');
  const routeCompetitionActivationRef = useRef<string | null>(null);
  const activeEventIdFromFirestoreRef = useRef(false);
  const competitorsStateEventIdRef = useRef<string>('');
  const firestoreCompetitorsLoadedEventIdRef = useRef<string>('');
  const liveRadioPunchesRef = useRef<{
    competitionId: string;
    punches: FirestoreLiveRadioPunch[];
  } | null>(null);
  const livePublicResultsRef = useRef<{
    competitionId: string;
    results: PublicCompetitorResult[];
  } | null>(null);
  const mirroredActiveEventIdRef = useRef<string | null>(null);
  const mirroredSeriesScoringSettingsRef = useRef<string | null>(null);
  const [competitionsList, setCompetitionsList] = useState<CompetitionSummary[]>([]);
  const [competitionSwitchError, setCompetitionSwitchError] = useState<string | null>(null);
  const navigateToSelectedPublicCompetition = useCallback(() => {
    const selectedCompetitionId =
      route.mode === 'SECRETARIAT'
        ? route.competitionId || activeEventId || null
        : route.competitionId;
    if (!selectedCompetitionId) {
      navigatePublicPortal(null);
      return;
    }
    navigatePublicCompetition(
      selectedCompetitionId,
      route.classFilter,
      route.publicTab
    );
  }, [
    activeEventId,
    navigatePublicCompetition,
    navigatePublicPortal,
    route,
  ]);
  const [isEmptySeason, setIsEmptySeason] = useState<boolean>(true);
  const [isFreshColdStart, setIsFreshColdStart] = useState<boolean>(false);
  const [demoCleared, setDemoCleared] = useState<boolean>(false);
  const [clubSettings, setClubSettings] = useState<ClubSettings>({
    clubName: 'OK Österåker',
    eventorOrgId: '',
  });
  const [logoBroken, setLogoBroken] = useState<boolean>(false);
  const availableSeriesNames = useMemo(
    () =>
      Array.from(
        new Set([
          ...competitionsList
            .map((item) => item.seriesName?.trim() ?? '')
            .filter(Boolean),
          ...Object.keys(clubSettings.seriesScoringSettings ?? {}),
        ])
      ).sort((a, b) => a.localeCompare(b, 'sv')),
    [clubSettings.seriesScoringSettings, competitionsList]
  );

  useEffect(() => {
    const unsubscribe = subscribeClubSettingsFromFirestore((settings) => {
      setClubSettings(settings);
    });
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!firebaseUserUid) {
      activeEventIdFromFirestoreRef.current = false;
      mirroredActiveEventIdRef.current = null;
      mirroredSeriesScoringSettingsRef.current = null;
      return;
    }
    return subscribeActiveEventIdFromFirestore((firestoreActiveEventId) => {
      activeEventIdFromFirestoreRef.current = firestoreActiveEventId !== null;
      if (firestoreActiveEventId !== null) {
        setActiveEventId(firestoreActiveEventId);
      }
    });
  }, [firebaseUserUid]);

  const seriesScoringSettingsJson = JSON.stringify(
    clubSettings.seriesScoringSettings ?? {}
  );
  useEffect(() => {
    if (!firebaseUserUid || authSession?.user.sessionKind !== 'ADMIN') return;
    const mirrorKey = `${firebaseUserUid}:${seriesScoringSettingsJson}`;
    if (mirroredSeriesScoringSettingsRef.current === mirrorKey) return;
    mirroredSeriesScoringSettingsRef.current = mirrorKey;
    void apiFetch('/api/club-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seriesScoringSettings: clubSettings.seriesScoringSettings ?? {},
      }),
    })
      .then((response) => {
        if (!response.ok && response.status !== 404 && response.status !== 405) {
          console.warn(
            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för serieinställningar (HTTP ${response.status}).`
          );
        }
      })
      .catch((error: unknown) => {
        console.warn(
          'Kunde inte nå Express-kompatibilitetsspeglingen för serieinställningar:',
          error
        );
      });
  }, [authSession, clubSettings.seriesScoringSettings, firebaseUserUid, seriesScoringSettingsJson]);

  useEffect(() => {
    if (
      !firebaseUserUid ||
      authSession?.user.sessionKind !== 'ADMIN' ||
      !activeEventIdFromFirestoreRef.current ||
      !activeEventId
    ) {
      return;
    }
    if (mirroredActiveEventIdRef.current === activeEventId) return;
    mirroredActiveEventIdRef.current = activeEventId;
    void apiFetch(`/api/competitions/${encodeURIComponent(activeEventId)}/activate`, {
      method: 'POST',
    })
      .then((response) => {
        if (!response.ok && response.status !== 404 && response.status !== 405) {
          console.warn(
            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för aktiv tävling (HTTP ${response.status}).`
          );
        }
      })
      .catch((error: unknown) => {
        console.warn('Kunde inte nå Express-kompatibilitetsspeglingen för aktiv tävling:', error);
      });
  }, [activeEventId, authSession, firebaseUserUid]);

  useEffect(() => {
    document.title = clubSettings.portalTitle?.trim() || 'LIVE-Appen';
  }, [clubSettings.portalTitle]);

  useEffect(() => {
    setLogoBroken(false);
  }, [clubSettings.logoDataUrl]);

  useEffect(() => {
    applyClubThemeToDocument(clubSettings, darkMode);
  }, [clubSettings, darkMode]);
  const [seriesStandings, setSeriesStandings] = useState<SeriesStandingsBundle[]>([]);

  useEffect(() => {
    if (!firebaseUserUid) return;
    let active = true;
    void loadFullSeasonFromFirestore({ includeRunnerDb: false })
      .then((cloudSnapshot) => {
        if (active && cloudSnapshot) {
          setSeriesStandings(cloudSnapshot.seriesStandings ?? []);
        }
      })
      .catch((error: unknown) => {
        console.error('Kunde inte läsa serieställning från Firestore:', error);
      });
    return () => {
      active = false;
    };
  }, [firebaseUserUid, seriesScoringSettingsJson]);

  const [competition, setCompetition] = useState<CompetitionMeta>({
    id: '',
    shortCode: '',
    status: 'UPCOMING',
    name: 'Ingen aktiv tävling',
    organizer: 'OK Österåker',
    date: getStockholmTodayIso(),
    zeroTimeStr: '18:00:00',
    zeroTimeSec: 18 * 3600,
    format: 'ORIENTEERING',
  });
  const lifecycleInputs = useMemo(
    () => [competition, ...competitionsList],
    [competition, competitionsList]
  );
  const lifecycleNowMs = useCompetitionLifecycleClock(lifecycleInputs);
  const displayCompetition = useMemo(
    () => ({
      ...competition,
      status: getEffectiveCompetitionStatus(competition, lifecycleNowMs),
    }),
    [competition, lifecycleNowMs]
  );
  const displayCompetitionsList = useMemo(
    () =>
      competitionsList.map((item) => ({
        ...item,
        status: getEffectiveCompetitionStatus(item, lifecycleNowMs),
      })),
    [competitionsList, lifecycleNowMs]
  );
  const [courses, setCourses] = useState<Course[]>([]);
  const [classes, setClasses] = useState<CompClass[]>([]);
  const [stations, setStations] = useState<SIStation[]>([]);
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [runnerDb, setRunnerDb] = useState<RunnerDbEntry[]>([]);
  const [emergency, setEmergency] = useState<EmergencySettings>({
    brokenControls: [],
    controlTimeOffsets: {},
  });
  useEffect(() => {
    if (!firebaseUserUid) return;
    return subscribeRunnerDbFromFirestore(setRunnerDb, (error) => {
      console.error('Kunde inte prenumerera på löpardatabasen från Firestore:', error);
    });
  }, [firebaseUserUid]);
  useEffect(() => {
    if (!firebaseUserUid || !activeEventId) {
      firestoreCompetitorsLoadedEventIdRef.current = '';
      return;
    }
    const activeCompetitionId = activeEventId;
    return subscribeCompetitorsFromFirestore(
      activeCompetitionId,
      {
        classes,
        courses,
        competitionZeroTimeSec: competition.zeroTimeSec,
        competition,
        emergency,
      },
      (firestoreCompetitors) => {
        if (activeEventIdRef.current !== activeCompetitionId) return;
        const preserveCurrentCompetition =
          competitorsStateEventIdRef.current === activeCompetitionId;
        setCompetitors((current) => {
          const currentById = new Map(
            (preserveCurrentCompetition ? current : []).map((competitor) => [
              competitor.id,
              competitor,
            ])
          );
          const currentRadioPunches =
            liveRadioPunchesRef.current?.competitionId === activeCompetitionId
              ? liveRadioPunchesRef.current.punches
              : null;
          const currentPublicResults =
            livePublicResultsRef.current?.competitionId === activeCompetitionId
              ? new Map(
                  livePublicResultsRef.current.results.map((result) => [
                    result.id,
                    result,
                  ])
                )
              : null;
          const merged = firestoreCompetitors.map((competitor) => {
            const existing = currentById.get(competitor.id);
            const publicResult = currentPublicResults?.get(competitor.id);
            return {
              ...competitor,
              ...(competitor.isBorrowedCard === undefined &&
              existing?.isBorrowedCard !== undefined
                ? { isBorrowedCard: existing.isBorrowedCard }
                : {}),
              radioSplits:
                currentRadioPunches !== null
                  ? competitor.radioSplits
                  : publicResult?.radioSplits ??
                    (existing?.siNumber === competitor.siNumber
                      ? existing.radioSplits
                      : competitor.radioSplits),
            };
          });
          return currentRadioPunches === null
            ? merged
            : applyFirestoreRadioPunches(merged, currentRadioPunches);
        });
        competitorsStateEventIdRef.current = activeCompetitionId;
        firestoreCompetitorsLoadedEventIdRef.current = activeCompetitionId;
      },
      (error) => {
        console.error('Kunde inte prenumerera på deltagarresultat från Firestore:', error);
      }
    );
  }, [
    activeEventId,
    classes,
    competition.zeroTimeSec,
    courses,
    emergency,
    firebaseUserUid,
  ]);
  useEffect(() => {
    if (
      !firebaseUserUid ||
      !activeEventId ||
      (authSession?.user.sessionKind !== 'ADMIN' &&
        !['READOUT', 'FOREST'].includes(
          authSession?.user.officialRole || ''
        ))
    ) {
      liveRadioPunchesRef.current = null;
      return;
    }
    const activeCompetitionId = activeEventId;
    return subscribeStationPunchesFromFirestore(
      activeCompetitionId,
      (punches) => {
        if (activeEventIdRef.current !== activeCompetitionId) return;
        liveRadioPunchesRef.current = {
          competitionId: activeCompetitionId,
          punches,
        };
        setCompetitors((current) =>
          applyFirestoreRadioPunches(current, punches)
        );
      },
      (error) => {
        console.error(
          `Kunde inte prenumerera på radiostämplingar i tävling ${activeCompetitionId}:`,
          error
        );
      }
    );
  }, [activeEventId, authSession?.user.sessionKind, firebaseUserUid]);
  useEffect(() => {
    if (
      !firebaseUserUid ||
      !activeEventId ||
      authSession?.user.sessionKind !== 'OFFICIAL' ||
      authSession.user.officialRole !== 'SPEAKER'
    ) {
      livePublicResultsRef.current = null;
      return;
    }
    const activeCompetitionId = activeEventId;
    return subscribePublicResultsFromFirestore(
      activeCompetitionId,
      null,
      (results) => {
        if (activeEventIdRef.current !== activeCompetitionId) return;
        livePublicResultsRef.current = {
          competitionId: activeCompetitionId,
          results,
        };
        const resultsById = new Map(results.map((result) => [result.id, result]));
        setCompetitors((current) =>
          current.map((competitor) => {
            const result = resultsById.get(competitor.id);
            return result
              ? { ...competitor, radioSplits: result.radioSplits }
              : competitor;
          })
        );
      },
      (error) => {
        console.error(
          `Kunde inte prenumerera på publika resultat för Speaker i tävling ${activeCompetitionId}:`,
          error
        );
      }
    );
  }, [
    activeEventId,
    authSession?.user.officialRole,
    authSession?.user.sessionKind,
    firebaseUserUid,
  ]);
  useEffect(() => {
    if (!activeEventId || authSession?.user.sessionKind !== 'ADMIN') return;
    void seedPublicResultProjectionsFromFirestore(activeEventId).catch((error: unknown) => {
      console.error(
        `Kunde inte skapa publika resultatprojektioner i tävling ${activeEventId}:`,
        error
      );
    });
  }, [activeEventId, authSession?.user.sessionKind]);
  useEffect(() => {
    if (!activeEventId || authSession?.user.sessionKind !== 'ADMIN') return;
    void publishPublicCompetitionMetadataToFirestore(
      activeEventId,
      competition,
      stations,
      emergency
    ).catch((error: unknown) => {
      console.error(
        `Kunde inte publicera tävlingsmetadata för tävling ${activeEventId}:`,
        error
      );
    });
  }, [
    activeEventId,
    authSession?.user.sessionKind,
    competition,
    emergency,
    stations,
  ]);
  useEffect(() => {
    if (!firebaseUserUid || !activeEventId) return;
    return subscribeCoursesFromFirestore(
      activeEventId,
      setCourses,
      (error) => {
        console.error('Kunde inte prenumerera på banor från Firestore:', error);
      },
      () => {
        if (authSession?.user.sessionKind !== 'ADMIN') return;
        void recalculateCompetitionFromFirestore(activeEventId)
          .then((recalculated) => {
            setCompetitors(recalculated.competitors);
            setEmergency(recalculated.emergency);
          })
          .catch((error: unknown) => {
            console.error('Kunde inte räkna om resultat efter banändring:', error);
          });
      }
    );
  }, [activeEventId, authSession?.user.sessionKind, firebaseUserUid]);
  useEffect(() => {
    if (!firebaseUserUid || !activeEventId) return;
    return subscribeCompetitionMetadataFromFirestore(
      activeEventId,
      (metadata, emergencySettings) => {
        if (metadata) {
          setCompetition(metadata);
          if (metadata.rocUnitId !== undefined) {
            const unitId = metadata.rocUnitId;
            setRoc((current) =>
              current.unitId === unitId ? current : { ...current, unitId }
            );
          }
        }
        if (emergencySettings) {
          setEmergency((current) => {
            const sameBrokenControls =
              current.brokenControls.length === emergencySettings.brokenControls.length &&
              current.brokenControls.every(
                (controlCode, index) =>
                  controlCode === emergencySettings.brokenControls[index]
              );
            const currentOffsets = current.controlTimeOffsets;
            const nextOffsets = emergencySettings.controlTimeOffsets;
            const sameOffsets =
              Object.keys(currentOffsets).length === Object.keys(nextOffsets).length &&
              Object.entries(currentOffsets).every(
                ([controlCode, offset]) => nextOffsets[controlCode] === offset
              );
            return sameBrokenControls && sameOffsets ? current : emergencySettings;
          });
        }
      },
      (error) => {
        console.error('Kunde inte prenumerera på tävlingsmetadata från Firestore:', error);
      }
    );
  }, [activeEventId, firebaseUserUid]);
  useEffect(() => {
    if (!firebaseUserUid || !activeEventId) return;
    return subscribeClassesFromFirestore(
      activeEventId,
      setClasses,
      (error) => {
        console.error('Kunde inte prenumerera på klasser från Firestore:', error);
      },
      () => {
        if (authSession?.user.sessionKind !== 'ADMIN') return;
        void recalculateCompetitionFromFirestore(activeEventId)
          .then((recalculated) => {
            setCompetitors(recalculated.competitors);
            setEmergency(recalculated.emergency);
          })
          .catch((error: unknown) => {
            console.error('Kunde inte räkna om resultat efter klassändring:', error);
          });
      }
    );
  }, [activeEventId, authSession?.user.sessionKind, firebaseUserUid]);
  useEffect(() => {
    if (
      !firebaseUserUid ||
      !activeEventId ||
      competition.id === activeEventId ||
      hydratingCompetitionListRef.current
    ) {
      return;
    }

    hydratingCompetitionListRef.current = true;
    void loadFullSeasonFromFirestore({
      competitionId: activeEventId,
      includeRunnerDb: false,
    })
      .then((cloudSnap) => {
        if (!cloudSnap) return;
        const selectedEvent = cloudSnap.events.find(
          (event) => event.competition.id === activeEventId
        );
        if (!selectedEvent) return;

        setCompetition(selectedEvent.competition);
        setCourses(selectedEvent.courses);
        setClasses(selectedEvent.classes);
        competitorsStateEventIdRef.current = activeEventId;
        setCompetitors(selectedEvent.competitors);
        setStations(selectedEvent.stations ?? []);
        setEmergency(
          selectedEvent.emergency ?? {
            brokenControls: selectedEvent.brokenControls,
            controlTimeOffsets: {},
          }
        );
        setIsEmptySeason(false);
      })
      .catch((error: unknown) => {
        console.error('Kunde inte läsa vald tävling från Firestore:', error);
      })
      .finally(() => {
        hydratingCompetitionListRef.current = false;
      });
  }, [activeEventId, competition.id, firebaseUserUid]);

  const [eventor, setEventor] = useState<EventorIntegrationStatus>({
    apiKeyConfigured: false,
    baseUrl: 'https://eventor.orientering.se/api',
    connectedOrgId: null,
    connectedOrgName: null,
    connectedEventId: null,
    lastSyncedAt: null,
    autoCreateFromRunnerDbOnReadout: true,
  });
  const [roc, setRoc] = useState<RocIntegrationStatus>({
    enabled: false,
    unitId: '1042',
    baseUrl: 'https://roc.olresultat.se/getpunches.asp',
    pollIntervalSec: 5,
    lastPunchId: 0,
    lastPolledAt: null,
    totalReceived: 0,
    lastError: null,
  });
  const [events, setEvents] = useState<LiveEventItem[]>([]);

  const [offlineSnap, setOfflineSnap] = useState<OfflineQueueSnapshot>(() =>
    offlineReadoutQueue.getSnapshot()
  );

  const [selectedRunnerId, setSelectedRunnerId] = useState<string | null>(null);
  const [serialStatus, setSerialStatus] = useState<SerialConnectionStatus>(() =>
    sportidentSerial.getStatus()
  );
  const [readerBtStatus, setReaderBtStatus] =
    useState<ReaderBtConnectionStatus>(() => sportidentReaderBt.getStatus());
  const [frameLogs, setFrameLogs] = useState<RawSIFrameLog[]>([]);
  const [inspectHexTarget, setInspectHexTarget] = useState<string | null>(null);

  // Registration & Start Corral Card Capture State (scoped by timestamp + USB mode)
  const [capturedCard, setCapturedCard] = useState<{
    siNumber: number;
    cardSeries: SICardSeries;
    capturedAt: number;
    mode: UsbStationMode;
  } | null>(null);
  const simDbCursorRef = useRef(0);

  // Automatically switch USB station role when the official changes view on the same computer!
  useEffect(() => {
    if (activeTab === 'entries') {
      sportidentSerial.setUsbMode('REGISTRATION');
      sportidentReaderBt.setReaderMode('REGISTRATION');
    } else if (activeTab === 'start_corral') {
      sportidentSerial.setUsbMode('START_CORRAL');
      sportidentReaderBt.setReaderMode('START_CORRAL');
    } else if (
      activeTab === 'readout' ||
      activeTab === 'results' ||
      activeTab === 'forest' ||
      activeTab === 'draw' ||
      activeTab === 'hardware' ||
      activeTab === 'courses'
    ) {
      sportidentSerial.setUsbMode('READOUT');
      sportidentReaderBt.setReaderMode('READOUT');
    }
  }, [activeTab]);

  const [readoutHistory, setReadoutHistory] = useState<ReadoutHistoryRecord[]>(() =>
    readoutHistoryStore.getSnapshot()
  );
  const [readoutHistoryError, setReadoutHistoryError] = useState<string | null>(null);

  const activeReadoutHistory = useMemo(
    () => sortReadoutHistory(readoutHistory, activeEventId),
    [readoutHistory, activeEventId]
  );
  const latestReadoutId = useMemo(
    () => getLatestReadoutId(readoutHistory, activeEventId),
    [readoutHistory, activeEventId]
  );
  const createMpReviewIssue = useCallback(async (clientReadoutId: string) => {
    const record = readoutHistoryStore.getRecord(clientReadoutId);
    if (!record) throw new Error('Avläsningen hittades inte i historiken.');
    if (record.resultStatus !== 'MP') {
      throw new Error('Endast en MP-avläsning kan få ett MP-granskningsärende.');
    }
    if (record.issueState !== 'NONE') {
      throw new Error('Avläsningen har redan ett ärendetillstånd.');
    }

    try {
      await readoutHistoryStore.update(clientReadoutId, {
        issueType: 'MP_REVIEW',
        issueState: 'OPEN',
      });
    } catch (error) {
      await readoutHistoryStore.update(
        clientReadoutId,
        { issueType: record.issueType, issueState: record.issueState },
        false
      );
      throw error;
    }
  }, []);

  const deleteProcessedMpReadout = useCallback(
    async (record: ReadoutHistoryRecord) => {
      const currentRecord = readoutHistoryStore.getRecord(record.clientReadoutId);
      if (
        !currentRecord ||
        currentRecord.eventId !== activeEventId ||
        !isEligibleProcessedMpReadoutDeletion(currentRecord)
      ) {
        throw new Error('Endast en synkroniserad och okorrigerad MP-avläsning kan raderas.');
      }

      const storageKey = [
        'readout-deletion',
        activeEventId,
        record.clientReadoutId,
      ].join(':');
      const storedOperationId = localStorage.getItem(storageKey);
      const operationId =
        storedOperationId && /^readout-delete-[a-zA-Z0-9_-]+$/.test(storedOperationId)
          ? storedOperationId
          : `readout-delete-${crypto.randomUUID()}`;
      if (operationId !== storedOperationId) {
        localStorage.setItem(storageKey, operationId);
      }

      const response = await apiFetch(
        `/api/firestore/competitions/${encodeURIComponent(activeEventId)}/readouts/${encodeURIComponent(record.clientReadoutId)}/delete`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operationId }),
        }
      );
      await readApiResponseJson<{
        status: 'DELETED' | 'REPLAYED';
        competitorRemoved: boolean;
      }>(response, 'MP-avläsningen kunde inte raderas.');

      const cloudSnapshot = await loadFullSeasonFromFirestore({
        competitionId: activeEventId,
        includeRunnerDb: false,
      });
      const event = cloudSnapshot?.events.find(
        (candidate) => candidate.competition.id === activeEventId
      );
      if (!event) {
        throw new Error('Avläsningen raderades, men tävlingen kunde inte läsas in igen.');
      }

      setCompetitors(event.competitors);
      const finishedCount = event.competitors.filter((competitor) =>
        ['OK', 'MP', 'PRELIMINARY_FIN'].includes(competitor.status)
      ).length;
      setCompetitionsList((current) =>
        current.map((competition) =>
          competition.id === activeEventId
            ? {
                ...competition,
                competitorCount: event.competitors.length,
                finishedCount,
              }
            : competition
        )
      );
      await readoutHistoryStore.removeReadoutFromHistory(record.clientReadoutId);
      localStorage.removeItem(storageKey);
    },
    [activeEventId]
  );

  const discardUnknownReadout = useCallback(
    async (record: ReadoutHistoryRecord) => {
      const currentRecord = readoutHistoryStore.getRecord(record.clientReadoutId);
      if (
        !currentRecord ||
        currentRecord.eventId !== activeEventId ||
        !isEligibleUnknownReadoutDeletion(currentRecord)
      ) {
        throw new Error('Endast en synkroniserad okänd avläsning kan kastas bort.');
      }

      const operationId = `readout-delete-${record.clientReadoutId}`;
      const response = await apiFetch(
        `/api/firestore/competitions/${encodeURIComponent(activeEventId)}/readouts/${encodeURIComponent(record.clientReadoutId)}/discard`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operationId }),
        }
      );
      await readApiResponseJson<{
        status: 'DISCARDED' | 'REPLAYED';
        readoutId: string;
      }>(response, 'Den okända avläsningen kunde inte kastas bort.');
    },
    [activeEventId]
  );

  const loadResultReassignmentAudits = useCallback(
    async (readoutId: string): Promise<ReadoutReassignmentAuditEntry[]> => {
      const response = await apiFetch(
        `/api/firestore/competitions/${encodeURIComponent(activeEventId)}/readouts/${encodeURIComponent(readoutId)}/corrections`
      );
      const body = await readApiResponseJson<{
        audits: ReadoutReassignmentAuditEntry[];
      }>(response, 'Korrigeringshistoriken kunde inte hämtas.');
      return body.audits;
    },
    [activeEventId]
  );

  const applyReadoutResultReassignment = useCallback(
    async (
      record: ReadoutHistoryRecord,
      targetCompetitorId: string,
      reason: string
    ): Promise<ReadoutReassignmentAuditEntry> => {
      const currentRecord =
        readoutHistoryStore.getRecord(record.clientReadoutId) ?? record;
      if (!isEligibleWrongCompetitorReadout(currentRecord)) {
        throw new Error(
          'Endast en matchad OK-, MP- eller preliminär avläsning kan korrigeras.'
        );
      }
      const storageKey = [
        'readout-reassignment',
        activeEventId,
        record.clientReadoutId,
        targetCompetitorId,
        reason.trim(),
      ].join(':');
      const storedOperationId = localStorage.getItem(storageKey);
      const operationId =
        storedOperationId && /^readout-correction-[a-zA-Z0-9_-]+$/.test(storedOperationId)
          ? storedOperationId
          : `readout-correction-${crypto.randomUUID()}`;
      if (!storedOperationId) localStorage.setItem(storageKey, operationId);

      let result: ResultReassignmentResponse;
      try {
        const response = await apiFetch(
          `/api/firestore/competitions/${encodeURIComponent(activeEventId)}/readouts/${encodeURIComponent(record.clientReadoutId)}/reassignment`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              operationId,
              targetCompetitorId,
              reason: reason.trim(),
            }),
          }
        );
        result = await readApiResponseJson<ResultReassignmentResponse>(
          response,
          'Resultatet kunde inte korrigeras.'
        );
      } catch (error) {
        const failedRecord =
          readoutHistoryStore.getRecord(record.clientReadoutId) ?? currentRecord;
        const rollback = getWrongCompetitorIssueUpdateForFailure(failedRecord);
        if (rollback) await readoutHistoryStore.update(record.clientReadoutId, rollback);
        throw error;
      }
      const cloudSnapshot = await loadFullSeasonFromFirestore({
        competitionId: activeEventId,
        includeRunnerDb: false,
      });
      const event = cloudSnapshot?.events.find(
        (candidate) => candidate.competition.id === activeEventId
      );
      if (!event) {
        throw new Error('Korrigeringen sparades, men tävlingen kunde inte läsas in.');
      }
      const correctedCompetitor = event.competitors.find(
        (competitor) => competitor.id === result.correctedCompetitorId
      );
      if (!correctedCompetitor) {
        throw new Error('Korrigeringen sparades, men den nya löparen kunde inte läsas in.');
      }
      setCompetitors(event.competitors);
      const updatedRecord =
        readoutHistoryStore.getRecord(record.clientReadoutId) ?? record;
      const correctionAudit = [
        ...updatedRecord.correctionAudit.filter(
          (entry) => entry.operationId !== result.operationId
        ),
        result.audit,
      ].sort(
        (left, right) =>
          (left.sequence ?? 0) - (right.sequence ?? 0) ||
          left.timestamp.localeCompare(right.timestamp)
      );
      await readoutHistoryStore.update(record.clientReadoutId, {
        competitorId: correctedCompetitor.id,
        competitorName: correctedCompetitor.fullName,
        className:
          classes.find((candidate) => candidate.id === correctedCompetitor.classId)
            ?.name ?? null,
        resultStatus: correctedCompetitor.status,
        competitorSnapshot: correctedCompetitor,
        correctionOperationId: result.operationId,
        correctionAudit,
        issueType: 'WRONG_COMPETITOR',
        issueState: 'RESOLVED',
        syncError: null,
      });
      localStorage.removeItem(storageKey);
      return result.audit;
    },
    [activeEventId, classes]
  );

  useEffect(() => {
    activeEventIdRef.current = activeEventId;
  }, [activeEventId]);

  const handleReadoutResultFeedback = useCallback(async (res: ReadoutDeliveryResult) => {
    const clientReadoutId = res.clientReadoutId;
    if (!clientReadoutId || !readoutHistoryStore.getRecord(clientReadoutId)) {
      console.error(
        'Readout response did not match a captured history record:',
        clientReadoutId ?? '(missing clientReadoutId)'
      );
      return;
    }
    if (readoutHistoryStore.getRecord(clientReadoutId)?.correctionOperationId) {
      return;
    }

    const syncedCompetitor = res.competitor;
    const feedbackTone = getReadoutFeedbackTone({
      queuedOffline: res.queuedOffline,
      duplicateReadout: Boolean(res.duplicateReadout),
      unknownCardReadout: Boolean(res.unknownCardReadout),
      resultStatus: syncedCompetitor?.status ?? null,
    });
    if (res.queuedOffline) {
      await readoutHistoryStore.update(clientReadoutId, {
        deliveryState: 'QUEUED',
        syncError: null,
      });
      if (soundEnabledRef.current && feedbackTone) {
        playMeosFeedbackTone(feedbackTone);
      }
      return;
    }
    if (res.duplicateReadout) {
      if (
        !syncedCompetitor ||
        syncedCompetitor.id !== res.duplicateReadout.competitorId
      ) {
        throw new Error('Duplicate readout response did not include its existing competitor.');
      }
      const currentRecord = readoutHistoryStore.getRecord(clientReadoutId);
      if (!currentRecord) {
        throw new Error('Duplicate readout history record was not found.');
      }
      const className =
        classes.find((candidate) => candidate.id === syncedCompetitor.classId)?.name ??
        null;
      await readoutHistoryStore.update(
        clientReadoutId,
        createDuplicateReadoutHistoryUpdate(currentRecord, syncedCompetitor, className)
      );
      return;
    }
    if (res.unknownCardReadout) {
      const currentRecord = readoutHistoryStore.getRecord(clientReadoutId);
      const currentUnknownIssue =
        currentRecord?.issueType === 'UNKNOWN_CARD' ? currentRecord : null;
      await readoutHistoryStore.update(clientReadoutId, {
        deliveryState: 'SYNCED',
        readoutState:
          currentRecord?.readoutState === 'PROCESSED' ? 'PROCESSED' : 'UNKNOWN',
        receiptStatus: 'UNKNOWN',
        issueType: 'UNKNOWN_CARD',
        issueState:
          currentUnknownIssue && currentUnknownIssue.issueState !== 'NONE'
            ? currentUnknownIssue.issueState
            : 'OPEN',
        suggestedRunner: res.suggestedRunner ?? null,
        syncError: null,
      });
      if (soundEnabledRef.current && feedbackTone) {
        playMeosFeedbackTone(feedbackTone);
      }
    } else if (syncedCompetitor) {
      const currentRecord = readoutHistoryStore.getRecord(clientReadoutId);
      const className =
        classes.find((candidate) => candidate.id === syncedCompetitor.classId)?.name ??
        null;
      const wasOriginallyUnknown =
        currentRecord?.issueType === 'UNKNOWN_CARD' ||
        currentRecord?.readoutState === 'UNKNOWN';
      await readoutHistoryStore.update(clientReadoutId, {
        deliveryState: 'SYNCED',
        readoutState: 'PROCESSED',
        receiptStatus: 'PROCESSED',
        competitorId: syncedCompetitor.id,
        competitorName: syncedCompetitor.fullName,
        className,
        resultStatus: syncedCompetitor.status,
        competitorSnapshot: syncedCompetitor,
        originalCompetitorId:
          currentRecord?.originalCompetitorId ??
          (wasOriginallyUnknown ? null : syncedCompetitor.id),
        originalCompetitorName:
          currentRecord?.originalCompetitorName ??
          (wasOriginallyUnknown ? null : syncedCompetitor.fullName),
        originalClassName:
          currentRecord?.originalClassName ?? (wasOriginallyUnknown ? null : className),
        originalResultStatus:
          currentRecord?.originalResultStatus ??
          (wasOriginallyUnknown ? null : syncedCompetitor.status),
        originalCompetitorSnapshot:
          currentRecord?.originalCompetitorSnapshot ??
          (wasOriginallyUnknown ? null : syncedCompetitor),
        syncError: null,
      });
      setCompetitors((current) =>
        current.map((competitor) =>
          competitor.id === syncedCompetitor.id ? syncedCompetitor : competitor
        )
      );
      if (soundEnabledRef.current && feedbackTone) {
        playMeosFeedbackTone(feedbackTone);
      }
    } else {
      await readoutHistoryStore.update(clientReadoutId, {
        deliveryState: 'SYNCED',
        syncError: null,
      });
    }
  }, [classes]);

  useEffect(() => {
    const unsubscribe = readoutHistoryStore.subscribe(setReadoutHistory);
    void readoutHistoryStore
      .initialize()
      .then(() => setReadoutHistoryError(null))
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'Readout history could not be loaded.';
        setReadoutHistoryError(message);
        console.error('Readout history initialization failed:', error);
      });
    return unsubscribe;
  }, []);

  // Subscribe to durable offline readout queue
  useEffect(() => {
    const unsubSnap = offlineReadoutQueue.subscribe(setOfflineSnap);
    const unsubSynced = offlineReadoutQueue.onItemSynced((res) => {
      void handleReadoutResultFeedback(res).catch((error: unknown) => {
        console.error('Could not update the matching readout history item:', error);
      });
    });
    return () => {
      unsubSnap();
      unsubSynced();
    };
  }, [handleReadoutResultFeedback]);

  const appendFrameLog = useCallback((frame: RawSIFrameLog) => {
    setFrameLogs((prev) => [frame, ...prev.slice(0, 149)]);
  }, []);

  const submitFullReadoutToServer = useCallback(
    async (readout: FullCardReadoutPayload) => {
      if (!readoutHistoryStore.isInitialized) {
        throw new Error('Readout history is not ready to capture a card.');
      }

      const eventId = activeEventIdRef.current;
      const record = readoutHistoryStore.capture(
        {
          ...readout,
          autoCreateFromRunnerDb: eventor.autoCreateFromRunnerDbOnReadout,
        },
        eventId
      );

      try {
        await readoutHistoryStore.persist(record);
        await readoutHistoryStore.update(record.clientReadoutId, {
          deliveryState: 'LOCAL_SAVED',
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Readout history could not be saved.';
        await readoutHistoryStore.update(
          record.clientReadoutId,
          {
            deliveryState: 'SAVE_FAILED',
            issueType: 'LOCAL_PERSISTENCE_FAILURE',
            issueState: 'OPEN',
            syncError: message,
          },
          false
        );
        setReadoutHistoryError(message);
        throw error;
      }

      try {
        const res = await offlineReadoutQueue.submitReadoutGuaranteed(
          record.readout,
          eventId ?? undefined
        );
        await handleReadoutResultFeedback(res);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Readout delivery could not be started.';
        await readoutHistoryStore.update(
          record.clientReadoutId,
          { deliveryState: 'SAVE_FAILED', syncError: message },
          false
        );
        throw error;
      }
    },
    [eventor.autoCreateFromRunnerDbOnReadout, handleReadoutResultFeedback]
  );

  const submitOnlinePunchToServer = useCallback(
    async (params: {
      siNumber: number;
      stationCode: number;
      punchTimeSec?: number;
      rawHex?: string;
    }) => {
      const station = stations.find(
        (candidate) => candidate.stationCode === params.stationCode
      );
      const res = await offlineReadoutQueue.submitOnlinePunchGuaranteed(
        {
          ...params,
          stationName: station?.name,
          stationFunction: station?.stationFunction,
          timeOffsetSec:
            emergency.controlTimeOffsets[String(params.stationCode)] ?? 0,
        },
        activeEventIdRef.current
      );
      if (!res.queuedOffline) {
        const cloudSnap = await loadFullSeasonFromFirestore({
          competitionId: activeEventIdRef.current,
          includeRunnerDb: false,
        });
        const event = cloudSnap?.events.find(
          (candidate) => candidate.competition.id === activeEventIdRef.current
        );
        if (event) {
          competitorsStateEventIdRef.current = event.competition.id;
          setCompetitors(event.competitors);
        }
      }
      if (soundEnabledRef.current) {
        playMeosFeedbackTone(res.queuedOffline ? 'registration' : 'radio');
      }
    },
    [emergency.controlTimeOffsets, stations]
  );

  // Wire physical Web Serial & WebUSB hardware callbacks
  useEffect(() => {
    const unsubStatus = sportidentSerial.onStatusChange(setSerialStatus);
    const unsubFrame = sportidentSerial.onFrame((frame) => {
      appendFrameLog(frame);
      if (
        sportidentSerial.getStatus().usbMode === 'READOUT' &&
        frame.direction === 'RX' &&
        frame.commandHex === '0xD3' &&
        frame.crcValid &&
        frame.siNumber
      ) {
        void submitOnlinePunchToServer({
          siNumber: frame.siNumber,
          stationCode: frame.stationCode ?? 42,
          punchTimeSec: frame.punchTimeSec,
          rawHex: frame.rawHex,
        });
      }
    });
    const unsubReadout = sportidentSerial.onFullCardReadout((readout) => {
      void submitFullReadoutToServer(readout).catch((error: unknown) => {
        console.error('SI-card readout could not be stored or delivered:', error);
      });
    });
    const unsubRegCard = sportidentSerial.onRegistrationCard((siNumber, cardSeries) => {
      const currentMode = sportidentSerial.getStatus().usbMode;
      setCapturedCard({
        siNumber,
        cardSeries,
        capturedAt: Date.now(),
        mode: currentMode,
      });
      if (currentMode === 'START_CORRAL') {
        setActiveTab((prev) => (prev === 'start_corral' ? prev : 'start_corral'));
      } else {
        setActiveTab((prev) => (prev === 'entries' ? prev : 'entries'));
        if (soundEnabledRef.current) playMeosFeedbackTone('registration');
      }
    });

    // Silently reconnect previously authorized USB / WebUSB SI-stations without browser popup
    void readoutHistoryStore
      .initialize()
      .then(() => sportidentSerial.tryAutoReconnect())
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : 'Readout history could not be loaded.';
        setReadoutHistoryError(message);
        console.error('Could not initialize readout history before station reconnect:', error);
      });

    return () => {
      unsubStatus();
      unsubFrame();
      unsubReadout();
      unsubRegCard();
    };
  }, [appendFrameLog, submitFullReadoutToServer, submitOnlinePunchToServer]);

  useEffect(() => {
    const unsubStatus = sportidentReaderBt.onStatusChange(setReaderBtStatus);
    const unsubReadout = sportidentReaderBt.onFullCardReadout((readout) => {
      void submitFullReadoutToServer(readout).catch((error: unknown) => {
        console.error(
          'Reader BT-card readout could not be stored or delivered:',
          error
        );
      });
    });
    const unsubRegCard = sportidentReaderBt.onRegistrationCard(
      (siNumber, cardSeries, readerMode) => {
        setCapturedCard({
          siNumber,
          cardSeries,
          capturedAt: Date.now(),
          mode: readerMode,
        });
        setActiveTab(readerMode === 'START_CORRAL' ? 'start_corral' : 'entries');
        if (soundEnabledRef.current) {
          playMeosFeedbackTone('registration');
        }
      }
    );

    return () => {
      unsubStatus();
      unsubReadout();
      unsubRegCard();
    };
  }, [submitFullReadoutToServer]);

  const applySnapshot = useCallback((snap: MeosAppState) => {
    const hasFirestoreIdentity = Boolean(firebaseUserUid || auth.currentUser);
    if (
      hasFirestoreIdentity &&
      activeEventIdFromFirestoreRef.current &&
      snap.activeEventId !== activeEventIdRef.current
    ) {
      setLoading(false);
      return;
    }
    if (!hasFirestoreIdentity && snap.activeEventId !== undefined) {
      setActiveEventId(snap.activeEventId);
    }
    if (snap.competitionsList && !hasFirestoreIdentity) {
      setCompetitionsList(snap.competitionsList);
    }
    if (!hasFirestoreIdentity) setIsEmptySeason(Boolean(snap.isEmptySeason));
    if (!hasFirestoreIdentity && snap.isFreshColdStart !== undefined) {
      setIsFreshColdStart(Boolean(snap.isFreshColdStart));
    }
    if (!hasFirestoreIdentity) setDemoCleared(Boolean(snap.demoCleared));
    if (snap.clubSettings) {
      setClubSettings((prev) => ({
        ...prev,
        ...snap.clubSettings,
        ...(hasFirestoreIdentity
          ? {
              portalTitle: prev.portalTitle,
              logoDataUrl: prev.logoDataUrl,
              customBgColor: prev.customBgColor,
              customTextColor: prev.customTextColor,
              customAccentColor: prev.customAccentColor,
              clubName: prev.clubName,
              eventorOrgId: prev.eventorOrgId,
              seriesScoringSettings: prev.seriesScoringSettings,
            }
          : {}),
      }));
    }
    if (snap.seriesStandings && !hasFirestoreIdentity) {
      setSeriesStandings(snap.seriesStandings);
    }
    if (!hasFirestoreIdentity) setCompetition(snap.competition);
    if (!hasFirestoreIdentity) {
      setCourses(snap.courses);
    }
    if (!hasFirestoreIdentity) {
      setClasses(snap.classes);
    }
    if (!hasFirestoreIdentity) setStations(snap.stations);
    const keepFirestoreCompetitors =
      hasFirestoreIdentity &&
      firestoreCompetitorsLoadedEventIdRef.current === snap.activeEventId;
    if (!keepFirestoreCompetitors) {
      competitorsStateEventIdRef.current = snap.activeEventId;
    }
    setCompetitors((current) => {
      if (!keepFirestoreCompetitors) return snap.competitors;
      if (
        liveRadioPunchesRef.current?.competitionId === snap.activeEventId ||
        livePublicResultsRef.current?.competitionId === snap.activeEventId
      ) {
        return current;
      }
      const snapshotById = new Map(
        snap.competitors.map((competitor) => [competitor.id, competitor])
      );
      return current.map((competitor) => {
        const snapshotCompetitor = snapshotById.get(competitor.id);
        return snapshotCompetitor
          ? { ...competitor, radioSplits: snapshotCompetitor.radioSplits }
          : competitor;
      });
    });
    if (!hasFirestoreIdentity) {
      setRunnerDb(snap.runnerDb ?? []);
    }
    if (snap.eventor) setEventor(snap.eventor);
    if (snap.emergency) setEmergency(snap.emergency);
    if (snap.roc) setRoc(snap.roc);
    setEvents(snap.events);
    setConnectedMonitors(snap.connectedMonitors);
    setLoading(false);
  }, [firebaseUserUid]);

  // Initial state + authenticated WebSocket synchronization for Secretariat
  const authToken = authSession?.token ?? null;
  useEffect(() => {
    if (!authToken) {
      setWsConnected(false);
      return;
    }

    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const loadInitial = async () => {
      try {
        const res = await apiFetch('/api/state');
        if (res.ok && active) {
          const snap = (await res.json()) as MeosAppState;
          applySnapshot(snap);
          return;
        }
      } catch {
        // Express backend not running (e.g. static host on Vercel)
      }

      // Direct client-side Firestore hydration fallback
      try {
        const cloudSnap = await loadFullSeasonFromFirestore();
        if (!active) return;
        if (cloudSnap && cloudSnap.events.length > 0) {
          setSeriesStandings(cloudSnap.seriesStandings ?? []);
          const activeEvt =
            cloudSnap.events.find((e) => e.competition.id === cloudSnap.activeEventId) ||
            cloudSnap.events[0];
          applySnapshot({
            activeEventId: activeEvt.competition.id,
            competitionsList: cloudSnap.events.map((e) => ({
              id: e.competition.id,
              shortCode: e.competition.shortCode,
              status: e.competition.status,
              statusOverride: e.competition.statusOverride,
              name: e.competition.name,
              organizer: e.competition.organizer,
              date: e.competition.date,
              zeroTimeStr: e.competition.zeroTimeStr || '18:00:00',
              arenaInfo: e.competition.arenaInfo || '',
              seriesName: e.competition.seriesName,
              competitorCount: e.competitors.length,
              finishedCount: e.competitors.filter((c) => c.status === 'OK' || c.status === 'MP').length,
              classCount: e.classes.length,
            })),
            isEmptySeason: false,
            isFreshColdStart: false,
            demoCleared: cloudSnap.demoCleared,
            clubSettings: cloudSnap.clubSettings,
            seriesStandings: cloudSnap.seriesStandings ?? [],
            competition: activeEvt.competition,
            courses: activeEvt.courses,
            classes: activeEvt.classes,
            stations: activeEvt.stations ?? [],
            competitors: activeEvt.competitors,
            runnerDb: cloudSnap.runnerDb ?? [],
            eventor: {
              apiKeyConfigured: false,
              baseUrl: '',
              connectedOrgId: null,
              connectedOrgName: null,
              connectedEventId: null,
              lastSyncedAt: null,
              autoCreateFromRunnerDbOnReadout: true,
            },
            emergency:
              activeEvt.emergency ?? {
                brokenControls: activeEvt.brokenControls,
                controlTimeOffsets: {},
              },
            roc: {
              enabled: false,
              unitId: '1042',
              baseUrl: '',
              pollIntervalSec: 5,
              lastPunchId: 0,
              lastPolledAt: null,
              totalReceived: 0,
              lastError: null,
            },
            events: [],
            connectedMonitors: 1,
          });
        } else {
          setActiveEventId('');
          setCompetitionsList([]);
          setIsEmptySeason(true);
          setCompetition({
            id: '',
            shortCode: '',
            status: 'UPCOMING',
            name: 'Ingen aktiv tävling',
            organizer: cloudSnap?.clubSettings?.clubName || 'OK Österåker',
            date: getStockholmTodayIso(),
            zeroTimeStr: '18:00:00',
            zeroTimeSec: 18 * 3600,
          });
          setCourses([]);
          setClasses([]);
          setCompetitors([]);
          if (cloudSnap?.clubSettings) {
            setClubSettings(cloudSnap.clubSettings);
          }
        }
      } catch (err) {
        console.warn('Kunde inte läsa in tävlingar från Firestore på klienten:', err);
      } finally {
        if (active) setLoading(false);
      }
    };

    const connectWs = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(
        `${proto}//${window.location.host}/api/ws?token=${encodeURIComponent(authToken)}`
      );

      ws.onopen = () => {
        if (active) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            payload?: MeosAppState;
          };
          if (msg.type === 'state:sync' && msg.payload) {
            applySnapshot(msg.payload);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        reconnectTimer = setTimeout(connectWs, 2500);
      };
    };

    setLoading(true);
    void loadInitial();
    connectWs();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [applySnapshot, authToken]);

  // 1. Cold-Start Firestore Hydration: if the server booted without local disk state,
  // restore full club season from Firestore BEFORE enabling upward cloud auto-sync.
  const coldHydrationDoneRef = useRef<boolean>(false);
  const hydratingCloudRef = useRef<boolean>(false);

  useEffect(() => {
    if (
      authSession?.user.sessionKind !== 'ADMIN' ||
      !firebaseUserPresent ||
      loading ||
      !isFreshColdStart ||
      coldHydrationDoneRef.current
    ) {
      return;
    }
    coldHydrationDoneRef.current = true;
    hydratingCloudRef.current = true;

    void (async () => {
      try {
        const cloudSnap = await loadFullSeasonFromFirestore();
        if (cloudSnap && Array.isArray(cloudSnap.events) && cloudSnap.events.length > 0) {
          const res = await apiFetch('/api/system/cloud-hydrate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cloudSnap),
          });
          const hydrated = await readApiResponseJson<MeosAppState>(
            res,
            'Kunde inte läsa in klubbens molndata i servern.'
          );
          applySnapshot(hydrated);
          return;
        } else {
          // If Firestore is empty, export local season and populate Firestore immediately
          const expRes = await apiFetch('/api/system/cloud-export');
          const currentSnap = await readApiResponseJson<CloudSeasonSnapshot>(
            expRes,
            'Kunde inte hämta säsongsdata från servern för Firestore-synkronisering.'
          );
          await syncFullSeasonToFirestore(
            currentSnap,
            authSession.user.adminTier === 'SUPER_ADMIN'
          );
        }
        setIsFreshColdStart(false);
      } catch (error) {
        console.warn(
          'Kunde inte synka molnsäsongen vid kallstart. Försök igen från Klubbadmin & Behörighet.',
          error
        );
        setIsFreshColdStart(false);
      } finally {
        hydratingCloudRef.current = false;
      }
    })();
  }, [applySnapshot, authSession, firebaseUserPresent, isFreshColdStart, loading]);

  // 2. Debounced Full-Season Firestore Auto-Sync when a Google Admin is signed in
  const lastCloudSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (
      authSession?.user.sessionKind !== 'ADMIN' ||
      !firebaseUserPresent ||
      loading ||
      isFreshColdStart ||
      hydratingCloudRef.current
    ) {
      return;
    }

    const sig = [
      activeEventId,
      String(demoCleared),
      String(isEmptySeason),
      clubSettings.clubName,
      competitionsList
        .map(
          (c) =>
            `${c.id}:${c.name}:${c.status}:${c.date}:${c.seriesName || ''}:${c.competitorCount}:${c.finishedCount}`
        )
        .join('|'),
      `${competition.id}:${competition.zeroTimeStr}:${competition.arenaInfo || ''}`,
      courses
        .map((cr) => `${cr.id}:${cr.name}:${cr.lengthMeters}:${cr.climbMeters}:${cr.controls.join(',')}`)
        .join('|'),
      classes
        .map(
          (cl) =>
            `${cl.id}:${cl.name}:${cl.courseId || ''}:${cl.classFormat || 'STANDARD'}:${(cl.forkCourseIds || []).join(',')}:${String(cl.freeStart)}:${String(cl.autoMatchCourse)}`
        )
        .join('|'),
      competitors
        .map(
          (cp) =>
            `${cp.id}:${cp.siNumber}:${cp.classId}:${cp.status}:${cp.checkTimeSec ?? -1}:${cp.startTimeSec ?? -1}:${cp.runningTimeSec ?? -1}`
        )
        .join('|'),
    ].join('::');

    if (sig === lastCloudSyncSigRef.current) return;

    const timer = setTimeout(() => {
      if (hydratingCloudRef.current) return;
      lastCloudSyncSigRef.current = sig;
      void (async () => {
        try {
          const expRes = await apiFetch('/api/system/cloud-export');
          const snapshot = await readApiResponseJson<CloudSeasonSnapshot>(
            expRes,
            'Kunde inte hämta säsongsdata från servern för Firestore-synkronisering.'
          );
          await syncFullSeasonToFirestore(
            snapshot,
            authSession.user.adminTier === 'SUPER_ADMIN'
          );
        } catch (error) {
          console.warn(
            'Kunde inte synka ändringar till Firestore. Kontrollera anslutningen och försök igen.',
            error
          );
          // Offline or Firestore unavailable — never disrupt local Secretariat work
        }
      })();
    }, 1200);

    return () => clearTimeout(timer);
  }, [
    activeEventId,
    authSession,
    classes,
    clubSettings,
    competition,
    competitionsList,
    competitors,
    courses,
    demoCleared,
    firebaseUserPresent,
    isEmptySeason,
    isFreshColdStart,
    loading,
  ]);

  function parseTimeToSec(str?: string): number {
    if (!str) return 18 * 3600;
    const parts = str.split(':').map((p) => parseInt(p, 10));
    if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
    }
    return 18 * 3600;
  }

  const handleActivateCompetition = useCallback(
    async (eventId: string) => {
      setCompetitionSwitchError(null);
      setSelectedRunnerId(null);
      if (eventId === activeEventId) return true;

      try {
        const cloudSnap = await loadFullSeasonFromFirestore({
          competitionId: eventId,
          includeRunnerDb: false,
        });
        if (!cloudSnap) {
          throw new Error('Tävlingarna kunde inte hämtas från Firestore.');
        }
        const targetEvt = cloudSnap.events.find((e) => e.competition.id === eventId);
        if (!targetEvt) {
          throw new Error('Den valda tävlingen kunde inte hämtas från Firestore.');
        }

        await activateCompetitionInFirestore(eventId);
        setActiveEventId(eventId);
        setCompetition(targetEvt.competition);
        setCourses(targetEvt.courses);
        setClasses(targetEvt.classes);
        setStations(targetEvt.stations ?? []);
        competitorsStateEventIdRef.current = targetEvt.competition.id;
        setCompetitors(targetEvt.competitors);
        setEmergency(
          targetEvt.emergency ?? {
            brokenControls: targetEvt.brokenControls,
            controlTimeOffsets: {},
          }
        );
        setIsEmptySeason(false);

        if (route.mode === 'SECRETARIAT') {
          const classFilter =
            route.competitionId === eventId ? route.classFilter : null;
          window.history.replaceState(
            {},
            '',
            buildSecretariatUrl(eventId, classFilter, route.publicTab)
          );
          setRoute((current) =>
            current.mode === 'SECRETARIAT'
              ? { ...current, competitionId: eventId, classFilter }
              : current
          );
        }
        return true;
      } catch (err) {
        console.error('Kunde inte aktivera vald tävling:', err);
        setCompetitionSwitchError(
          err instanceof Error
            ? err.message
            : 'Tävlingen kunde inte aktiveras. Kontrollera anslutningen och försök igen.'
        );
        return false;
      }
    },
    [
      activeEventId,
      route.classFilter,
      route.competitionId,
      route.mode,
      route.publicTab,
    ]
  );

  const navigateSecretariat = useCallback(
    (context: PublicPortalContext) => {
      const selectedPublicCompetitionId = context.competitionId?.trim() || null;
      const competitionId = selectedPublicCompetitionId || activeEventId || null;
      const classFilter = selectedPublicCompetitionId
        ? context.classFilter
        : null;
      const targetUrl = buildSecretariatUrl(
        competitionId,
        classFilter,
        context.publicTab
      );
      if (
        `${window.location.pathname}${window.location.search}` !== targetUrl
      ) {
        window.history.pushState({}, '', targetUrl);
      }
      setRoute({
        mode: 'SECRETARIAT',
        shortCode: null,
        competitionId,
        classFilter,
        publicTab: context.publicTab,
      });
    },
    [activeEventId]
  );

  useEffect(() => {
    if (
      route.mode !== 'SECRETARIAT' ||
      !route.competitionId ||
      authSession?.user.sessionKind !== 'ADMIN' ||
      routeCompetitionActivationRef.current === route.competitionId
    ) {
      return;
    }

    routeCompetitionActivationRef.current = route.competitionId;
    if (route.competitionId !== activeEventId) {
      void handleActivateCompetition(route.competitionId);
    }
  }, [
    activeEventId,
    authSession,
    handleActivateCompetition,
    route.competitionId,
    route.mode,
  ]);

  const handleDeleteCompetition = async (
    eventId: string
  ): Promise<{ warning?: string }> => {
    const response = await apiFetch(
      `/api/firestore/competitions/${encodeURIComponent(eventId)}/delete`,
      { method: 'POST' }
    );
    let result: { warning?: string };
    try {
      result = await readApiResponseJson<{ warning?: string }>(
        response,
        'Kunde inte radera tävlingen.'
      );
    } catch (error) {
      if (!response.ok) {
        const detail =
          error instanceof Error ? error.message : 'Kunde inte radera tävlingen.';
        throw new Error(`HTTP ${response.status}: ${detail}`);
      }
      throw error;
    }

    const remainingCompetitions = competitionsList.filter(
      (item) => item.id !== eventId
    );
    firestoreCompetitionsRef.current = remainingCompetitions;
    setCompetitionsList(remainingCompetitions);

    let warning = result.warning;
    if (activeEventId === eventId) {
      const nextCompetition = remainingCompetitions[0];
      if (nextCompetition) {
        const activated = await handleActivateCompetition(nextCompetition.id);
        if (!activated) {
          warning = [
            warning,
            'En annan tävling kunde inte aktiveras automatiskt.',
          ]
            .filter(Boolean)
            .join(' ');
        }
      } else {
        setActiveEventId('');
        setCompetition({
          id: '',
          shortCode: '',
          status: 'UPCOMING',
          name: 'Ingen aktiv tävling',
          organizer: 'OK Österåker',
          date: getStockholmTodayIso(),
          zeroTimeStr: '18:00:00',
          zeroTimeSec: 18 * 3600,
        });
        setCourses([]);
        setClasses([]);
        setStations([]);
        setCompetitors([]);
        setEvents([]);
        setEmergency({ brokenControls: [], controlTimeOffsets: {} });
        setIsEmptySeason(true);
        setIsFreshColdStart(false);
      }
    }

    return warning ? { warning } : {};
  };

  const handleUpdateCompetitionMetadata = async (
    eventId: string,
    patch: {
      status?: EventLifecycleStatus;
      date?: string;
      zeroTimeStr?: string;
      seriesName?: string;
    }
  ) => {
    await updateCompetitionMetadataInFirestore(eventId, patch);
    await mirrorCompetitionMetadataToExpress(eventId, patch);
    const savedPatch = {
      ...patch,
      ...(patch.status ? { statusOverride: true } : {}),
    };
    setCompetitionsList((current) =>
      current.map((item) =>
        item.id === eventId ? { ...item, ...savedPatch } : item
      )
    );
    if (activeEventId === eventId) {
      setCompetition((current) => ({ ...current, ...savedPatch }));
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'seriesName')) {
      try {
        const cloudSnapshot = await loadFullSeasonFromFirestore({
          includeRunnerDb: false,
        });
        if (!cloudSnapshot) {
          throw new Error('Serietabellen kunde inte läsas in efter ändringen.');
        }
        setSeriesStandings(cloudSnapshot.seriesStandings ?? []);
      } catch (error) {
        const details =
          error instanceof Error ? error.message : 'Okänt fel vid inläsning.';
        throw new Error(
          `Tävlingen sparades, men serietabellen kunde inte uppdateras: ${details}`
        );
      }
    }
  };

  const updateActiveCompetitorRentalFields = async (
    competitorId: string,
    patch: Pick<Competitor, 'rentalReturned'>
  ) => {
    await updateCompetitorRentalReturnedInFirestore(
      activeEventId,
      competitorId,
      patch.rentalReturned
    );
    setCompetitors((current) =>
      current.map((competitor) =>
        competitor.id === competitorId ? { ...competitor, ...patch } : competitor
        )
    );
  };

  const updateActiveCompetitor = async (
    competitorId: string,
    patch: Partial<Competitor>
  ) => {
    const patchFields = Object.keys(patch);
    if (
      patchFields.length > 0 &&
      patchFields.every((field) => field === 'rentalReturned')
    ) {
      await updateActiveCompetitorRentalFields(competitorId, {
        rentalReturned: Boolean(patch.rentalReturned),
      });
      return;
    }

    const classChangeNeedsRecalculation =
      typeof patch.classId === 'string' &&
      competitors.some(
        (competitor) =>
          competitor.id === competitorId &&
          competitor.classId !== patch.classId &&
          Boolean(
            competitor.rawReadout ||
              competitor.readoutAt ||
              competitor.cardPunches.length > 0
          )
      );
    await updateCompetitorInFirestore(activeEventId, competitorId, patch);
    if (classChangeNeedsRecalculation) {
      const result = await recalculateCompetitionFromFirestore(activeEventId);
      setCompetitors(result.competitors);
      return;
    }
    setCompetitors((current) =>
      current.map((competitor) =>
        competitor.id === competitorId ? { ...competitor, ...patch } : competitor
      )
    );
  };

  const updateRentalReturnedFromOverview = async (
    eventId: string,
    competitorId: string,
    rentalReturned: boolean
  ) => {
    await updateCompetitorRentalReturnedInFirestore(eventId, competitorId, rentalReturned);
    if (eventId === activeEventId) {
      setCompetitors((current) =>
        current.map((competitor) =>
          competitor.id === competitorId ? { ...competitor, rentalReturned } : competitor
        )
      );
    }
    try {
      const response = await apiFetch(
        `/api/club/rentals/${encodeURIComponent(eventId)}/${encodeURIComponent(competitorId)}/return`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rentalReturned }),
        }
      );
      if (!response.ok && response.status !== 404 && response.status !== 405) {
        console.warn(
          `Hyrstatus sparades i Firestore men Express-spegeln svarade HTTP ${response.status}.`
        );
      }
    } catch (error) {
      console.warn('Hyrstatus sparades i Firestore men Express-spegeln kunde inte uppdateras:', error);
    }
  };

  const saveDirectEntryToFirestore = async (
    payload: Parameters<typeof saveDirectCompetitionEntryToFirestore>[0]['payload']
  ) => {
    return saveDirectCompetitionEntryToFirestore({
      competitionId: activeEventId,
      payload,
      competitors,
      classes,
      courses,
      emergency,
    });
  };

  const handleCreateDirectEntry = async (
    payload: Parameters<typeof saveDirectCompetitionEntryToFirestore>[0]['payload']
  ): Promise<string | null> => {
    try {
      const saved = await saveDirectEntryToFirestore(payload);
      const readoutId = payload.pendingReadout?.clientReadoutId;
      if (readoutId) {
        try {
          const currentReadout = readoutHistoryStore.getRecord(readoutId);
          await readoutHistoryStore.update(readoutId, {
            readoutState: 'PROCESSED',
            receiptStatus: currentReadout?.issueType === 'UNKNOWN_CARD'
              ? 'PROCESSED'
              : currentReadout?.receiptStatus ?? null,
            deliveryState: 'SYNCED',
            competitorId: saved.competitor.id,
            competitorName: saved.competitor.fullName,
            className:
              classes.find((candidate) => candidate.id === saved.competitor.classId)?.name ??
              null,
            resultStatus: saved.competitor.status,
            competitorSnapshot: saved.competitor,
            originalCompetitorId:
              currentReadout?.originalCompetitorId ?? saved.competitor.id,
            originalCompetitorName:
              currentReadout?.originalCompetitorName ?? saved.competitor.fullName,
            originalClassName:
              currentReadout?.originalClassName ??
              (classes.find((candidate) => candidate.id === saved.competitor.classId)
                ?.name ?? null),
            originalResultStatus:
              currentReadout?.originalResultStatus ?? saved.competitor.status,
            originalCompetitorSnapshot:
              currentReadout?.originalCompetitorSnapshot ?? saved.competitor,
            ...(currentReadout?.issueType === 'UNKNOWN_CARD'
              ? { issueState: 'RESOLVED' as const }
              : {}),
            suggestedRunner: null,
            syncError: null,
          });
        } catch (error) {
          console.error(
            `Direct entry saved, but readout history ${readoutId} could not be updated:`,
            error
          );
        }
      }
      setCompetitors((current) => [saved.competitor, ...current]);
      const savedIsFinished =
        saved.competitor.status === 'OK' || saved.competitor.status === 'MP';
      setCompetitionsList((current) =>
        current.map((item) =>
          item.id === activeEventId
            ? {
                ...item,
                competitorCount: item.competitorCount + 1,
                finishedCount: Math.min(
                  item.competitorCount + 1,
                  item.finishedCount + (savedIsFinished ? 1 : 0)
                ),
              }
            : item
        )
      );
      const savedRunner = saved.runnerDbEntry;
      if (savedRunner || saved.previousRunnerSiNumber !== null) {
        setRunnerDb((current) => {
          const retained =
            saved.previousRunnerSiNumber === null
              ? current
              : current.filter(
                  (runner) => runner.siNumber !== saved.previousRunnerSiNumber
                );
          if (!savedRunner) return retained;
          const existingIndex = retained.findIndex(
            (runner) => runner.siNumber === savedRunner.siNumber
          );
          if (existingIndex < 0) return [savedRunner, ...retained];
          return retained.map((runner, index) =>
            index === existingIndex ? savedRunner : runner
          );
        });
      }
      const now = new Date();
      const className =
        classes.find((candidate) => candidate.id === saved.competitor.classId)?.name ?? null;
      setEvents((current) => [
        {
          id: `ev_${Date.now()}`,
          timestamp: now.toISOString(),
          clock24h: new Intl.DateTimeFormat('sv-SE', {
            timeZone: 'Europe/Stockholm',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          }).format(now),
          eventType: 'DIRECT_ENTRY',
          siNumber: saved.competitor.siNumber,
          competitorId: saved.competitor.id,
          competitorName: saved.competitor.fullName,
          club: saved.competitor.club,
          className,
          stationCode: 1,
          stationName: 'Sekretariat — Direktanmälan',
          runningTimeSec: saved.competitor.runningTimeSec,
          message: `Direktanmäld i ${className ?? '-'}${
            saved.competitor.isRentalCard ? ' (Hyrbricka utlämnad)' : ''
          }`,
        },
        ...current,
      ]);
      return null;
    } catch (error) {
      console.error('Kunde inte spara direktanmälan till Firestore:', error);
      return error instanceof Error ? error.message : 'Kunde inte spara anmälan i Firestore.';
    }
  };

  const handleBulkRunnerRegistration = async (runners: RunnerDbEntry[]) => {
    const registeredSiNumbers: number[] = [];
    const errors: string[] = [];
    for (const runner of runners) {
      const classId =
        classes.find(
          (candidate) =>
            candidate.name.toLocaleLowerCase() ===
            runner.defaultClassName?.toLocaleLowerCase()
        )?.id ??
        classes[3]?.id ??
        classes[0]?.id;
      const error = await handleCreateDirectEntry({
        siNumber: runner.siNumber,
        cardSeries: runner.cardSeries,
        fullName: runner.fullName,
        club: runner.club,
        classId,
        isRentalCard: false,
        isBorrowedCard: false,
        allocatedStartSec: null,
      });
      if (error) errors.push(`${runner.fullName}: ${error}`);
      else registeredSiNumbers.push(runner.siNumber);
    }
    return { registeredSiNumbers, errors };
  };

  const handleCreateCompetition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEvtName.trim()) {
      setCreateEvtError('Ange ett namn på tävlingen eller träningen.');
      return;
    }
    setCreateEvtBusy(true);
    setCreateEvtError(null);
    try {
      const effectiveCourseImport = newEvtCourseParsed
        ? buildEffectiveCourseImportBatch(newEvtCourseParsed, {
            autoCreateClassesIfMissing: newEvtAutoClasses,
            freeStart: newEvtFreeStart,
          })
        : null;

      if (!auth.currentUser) {
        throw new Error('Du måste vara inloggad med Google för att skapa tävling i Firestore.');
      }

      const createdAt = Date.now();
      const compId = `evt-${createdAt}`;
      const usedShortCodes = new Set(competitionsList.map((item) => item.shortCode.toLowerCase()));
      let suffix = createdAt.toString().slice(-6);
      let sc = `oko${suffix}`;
      while (usedShortCodes.has(sc.toLowerCase())) {
        suffix = `${Number(suffix) + 1}`.slice(-6);
        sc = `oko${suffix}`;
      }

      const importedCourses: Course[] =
        effectiveCourseImport?.courses.length
          ? effectiveCourseImport.courses.map((course, index) => ({
              id: `crs-${createdAt}-${index + 1}`,
              name: course.name,
              lengthMeters: course.lengthMeters,
              climbMeters: course.climbMeters,
              controls: [...course.controls],
            }))
          : [];
      const shouldCopyCourses =
        !effectiveCourseImport &&
        !isEmptySeason &&
        newEvtCopyCourses &&
        courses.length > 0;
      const newCourses: Course[] = importedCourses.length
        ? importedCourses
        : shouldCopyCourses
          ? courses.map((course) => ({ ...course, controls: [...course.controls] }))
          : [
              {
                id: `crs-${createdAt}-1`,
                name: 'Bana A — Lång (5,0 km)',
                lengthMeters: 5000,
                climbMeters: 120,
                controls: [31, 42, 55, 100],
              },
              {
                id: `crs-${createdAt}-2`,
                name: 'Bana B — Kort / Öppen (2,8 km)',
                lengthMeters: 2800,
                climbMeters: 60,
                controls: [32, 42, 100],
              },
            ];
      const importedClasses: CompClass[] =
        importedCourses.length && effectiveCourseImport?.classes.length
          ? effectiveCourseImport.classes.map((cls, index) => {
              const linkedCourse = newCourses.find(
                (course) => course.name.toLowerCase() === cls.courseName?.toLowerCase()
              );
              return {
                id: `cls-${createdAt}-${index + 1}`,
                name: cls.name,
                courseId: linkedCourse?.id ?? null,
                classFormat: cls.classFormat || 'STANDARD',
                allowDirectEntry: true,
                freeStart: cls.freeStart ?? true,
                autoMatchCourse: cls.autoMatchCourse ?? true,
              };
            })
          : [];
      const newClasses: CompClass[] = importedClasses.length
        ? importedClasses
        : shouldCopyCourses && classes.length > 0
          ? classes.map((compClass) => ({ ...compClass }))
          : newCourses.map((course, index) => ({
              id: `cls-${createdAt}-${index + 1}`,
              name: course.name.slice(0, 80),
              courseId: course.id,
              classFormat: 'STANDARD',
              forkCourseIds: [],
              allowDirectEntry: true,
              freeStart: true,
              autoMatchCourse: true,
            }));
      const newComp: CompetitionMeta = {
        id: compId,
        shortCode: sc,
        name: newEvtName.trim(),
        organizer: clubSettings.clubName || 'OK Österåker',
        date: newEvtDate,
        status: 'UPCOMING',
        zeroTimeStr: newEvtZeroTime.trim() || '18:00:00',
        zeroTimeSec: parseTimeToSec(newEvtZeroTime),
        arenaInfo: newEvtArena.trim(),
        seriesName: newEvtSeriesName.trim(),
      };

      await createCompetitionInFirestore({
        competitionId: compId,
        shortCode: sc,
        name: newComp.name,
        organizer: newComp.organizer,
        date: newComp.date,
        status: newComp.status,
        zeroTimeStr: newComp.zeroTimeStr,
        zeroTimeSec: newComp.zeroTimeSec,
        arenaInfo: newComp.arenaInfo,
        seriesName: newComp.seriesName,
        courses: newCourses,
        classes: newClasses,
      });
      setCompetition(newComp);
      setActiveEventId(compId);
      setCourses(newCourses);
      setClasses(newClasses);
      setCompetitors([]);
      setIsEmptySeason(false);
      setCompetitionsList((previous) => [
        {
          ...newComp,
          id: compId,
          shortCode: sc,
          status: 'UPCOMING',
          organizer: newComp.organizer,
          date: newComp.date,
          zeroTimeStr: newComp.zeroTimeStr,
          arenaInfo: newComp.arenaInfo || '',
          seriesName: newComp.seriesName,
          competitorCount: 0,
          finishedCount: 0,
          classCount: newClasses.length,
        },
        ...previous.filter((item) => item.id !== compId),
      ]);
      await mirrorNewCompetitionToExpress({
        competition: newComp,
        courses: newCourses,
        classes: newClasses,
      });

      setSelectedRunnerId(null);
      setNewEvtName('');
      setNewEvtSeriesName('');
      setNewEvtCourseParsed(null);
      setNewEvtCourseFileName('');
      setNewEvtAutoClasses(true);
      setNewEvtFreeStart(true);
      setCreateEventModalOpen(false);

      // Trigger full season sync if server is alive
      void (async () => {
        try {
          const expRes = await apiFetch('/api/system/cloud-export');
          const currentSnap = await readApiResponseJson<CloudSeasonSnapshot>(
            expRes,
            'Kunde inte hämta säsongsdata från servern för Firestore-synkronisering.'
          );
          await syncFullSeasonToFirestore(
            currentSnap,
            authSession?.user.adminTier === 'SUPER_ADMIN'
          );
        } catch (error) {
          console.warn(
            'Kunde inte synka tävlingen till Firestore. Synkronisera igen från Klubbadmin & Behörighet.',
            error
          );
        }
      })();
    } catch (err: unknown) {
      console.error('Kunde inte skapa tävling:', err);
      const technicalMsg = err instanceof Error ? err.message : String(err || 'Ett tekniskt fel inträffade.');
      setCreateEvtError(technicalMsg);
    } finally {
      setCreateEvtBusy(false);
    }
  };

  const handleCreateEventorCompetition = async (
    parsed: ParsedEventorXml,
    source: Extract<RunnerDbSource, 'EVENTOR_API' | 'EVENTOR_XML'>,
    fallbackName: string
  ): Promise<{ name: string; addedClasses: number; addedEntries: number }> => {
    const now = Date.now();
    const competitionId = `evt-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const shortCode = `ev${now.toString(36).slice(-4)}${Math.random().toString(36).slice(2, 5)}`;
    const name = parsed.event?.name?.trim() || fallbackName.replace(/\.xml$/i, '').trim();
    const date =
      parsed.event?.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.event.date)
        ? parsed.event.date
        : getStockholmTodayIso();
    const zeroTimeStr = '18:00:00';
    const zeroTimeSec = parseTimeToSec(zeroTimeStr);
    const classMapping = buildEventorClassMapping(parsed, source, now);
    const classes = classMapping.classes;
    const seenSiNumbers = new Set<number>();
    for (const entry of parsed.entries) {
      if (entry.siNumber > 0) {
        if (seenSiNumbers.has(entry.siNumber)) {
          throw new Error(`Eventor-importen innehåller SI-bricka ${entry.siNumber} flera gånger.`);
        }
        seenSiNumbers.add(entry.siNumber);
      }
    }

    const competitors: Competitor[] = parsed.entries.map((entry, index) => {
      const bib = index + 1;
      const siNumber =
        Number.isSafeInteger(entry.siNumber) && entry.siNumber > 0
          ? entry.siNumber
          : 8_900_000 + bib;
      return {
        id: `evtcmp-${now}-${bib}`,
        bib,
        fullName: entry.fullName.trim(),
        club: entry.club.trim(),
        classId: classMapping.resolveEntryClassId(entry),
        ...(entry.personId ? { eventorPersonId: entry.personId } : {}),
        ...(entry.eventorOrgId ? { eventorOrgId: entry.eventorOrgId } : {}),
        siNumber,
        cardSeries: entry.siNumber > 0 ? inferCardSeries(siNumber) : 'SI-Card 10',
        isRentalCard: !(entry.siNumber > 0),
        rentalReturned: false,
        status: 'REGISTERED',
        allocatedStartSec: null,
        checkTimeSec: null,
        startTimeSec: null,
        finishTimeSec: null,
        runningTimeSec: null,
        lastSeenControl: null,
        lastSeenTimeSec: null,
        readoutAt: null,
        radioSplits: [],
        cardPunches: [],
        validation: null,
      };
    });
    const runnerEntriesBySi = new Map<number, RunnerDbEntry>();
    for (const runner of parsed.runnerDbEntries) {
      if (!Number.isSafeInteger(runner.siNumber) || runner.siNumber <= 0) continue;
      runnerEntriesBySi.set(runner.siNumber, {
        id: `si-${runner.siNumber}`,
        siNumber: runner.siNumber,
        cardSeries: inferCardSeries(runner.siNumber),
        fullName: runner.fullName,
        club: runner.club,
        birthYear: runner.birthYear,
        defaultClassName: runner.defaultClassName,
        eventorPersonId: runner.eventorPersonId,
        eventorOrgId:
          runner.eventorOrgId ||
          parsed.organization?.orgId ||
          readEventorLocalConfig().orgId ||
          clubSettings.eventorOrgId ||
          null,
        source,
        updatedAt: new Date().toISOString(),
      });
    }
    const competition: CompetitionMeta = {
      id: competitionId,
      ...(parsed.event?.eventId
        ? { eventorEventId: parsed.event.eventId }
        : {}),
      shortCode,
      name: name || `Eventor ${parsed.event?.eventId || fallbackName}`,
      organizer: parsed.event?.organizer || clubSettings.clubName || 'OK Österåker',
      date,
      status: 'UPCOMING',
      zeroTimeStr,
      zeroTimeSec,
      arenaInfo: '',
      seriesName: '',
    };

    await createCompetitionInFirestore({
      competitionId,
      preserveEventorIdentities: true,
      eventorEventId: competition.eventorEventId,
      shortCode,
      name: competition.name,
      organizer: competition.organizer,
      date: competition.date,
      status: competition.status,
      zeroTimeStr,
      zeroTimeSec,
      activateOnCreate: false,
      courses: [],
      classes,
    });
    try {
      await saveCompetitionImportToFirestore({
        competitionId,
        preserveEventorIdentities: true,
        courses: [],
        classes,
        competitors,
        runnerDbEntries: Array.from(runnerEntriesBySi.values()),
        competitorCount: competitors.length,
      });
    } catch (error) {
      console.error('Firestore import commit failed:', error);
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Tävlingen "${competition.name}" skapades men importen misslyckades. Den tidigare aktiva tävlingen är oförändrad. ${detail}`
      );
    }
    try {
      await activateCompetitionInFirestore(competitionId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Tävlingen "${competition.name}" importerades men kunde inte aktiveras. Den tidigare aktiva tävlingen är oförändrad. ${detail}`
      );
    }

    setCompetition(competition);
    setActiveEventId(competitionId);
    setCourses([]);
    setClasses(classes);
    setCompetitors(competitors);
    setIsEmptySeason(false);
    setCompetitionsList((previous) => [
      {
        ...competition,
        id: competitionId,
        shortCode,
        status: 'UPCOMING',
        arenaInfo: '',
        competitorCount: competitors.length,
        finishedCount: 0,
        classCount: classes.length,
      },
      ...previous.filter((item) => item.id !== competitionId),
    ]);
    setSelectedRunnerId(null);
    return {
      name: competition.name,
      addedClasses: classes.length,
      addedEntries: competitors.length,
    };
  };

  const handleImportEventorRunnerDbFile = async (
    parsedRunners: ParsedEventorRunner[]
  ): Promise<number> => {
    const eventorConfig = readEventorLocalConfig();
    const updatedAt = new Date().toISOString();
    const runners: RunnerDbEntry[] = parsedRunners.map((runner) => ({
      id: String(runner.siNumber),
      siNumber: runner.siNumber,
      cardSeries: inferCardSeries(runner.siNumber),
      fullName: runner.fullName,
      club: runner.club,
      birthYear: runner.birthYear,
      defaultClassName: runner.defaultClassName,
      eventorPersonId: runner.eventorPersonId,
      eventorOrgId: runner.eventorOrgId || eventorConfig.orgId || '',
      source: 'EVENTOR_XML',
      updatedAt,
    }));
    const savedRunners = await saveRunnerDbEntriesToFirestore(runners);
    setRunnerDb((current) => {
      const byId = new Map(current.map((runner) => [runner.id, runner]));
      savedRunners.forEach((runner) => byId.set(runner.id, runner));
      return Array.from(byId.values());
    });
    return savedRunners.length;
  };

  const handleImportEventorXmlFallback = async (
    parsed: ParsedEventorXml,
    fileName: string
  ): Promise<string> => {
    if (parsed.rootTag === 'CompetitorList') {
      const importedCount = await handleImportEventorRunnerDbFile(
        parsed.runnerDbEntries
      );
      return `Importerade ${importedCount} löpare från "${fileName}" till Löpardatabasen.`;
    }
    if (
      !['Event', 'EventList', 'ClassList', 'EntryList', 'StartList'].includes(
        parsed.rootTag
      )
    ) {
      throw new Error(
        'Välj en Eventor IOF Event, ClassList, EntryList, StartList eller CompetitorList XML-fil.'
      );
    }
    const result = await handleCreateEventorCompetition(
      parsed,
      'EVENTOR_XML',
      fileName
    );
    return parsed.entries.length === 0
      ? 'Tävling och klasser importerade (inga anmälningar i filen).'
      : `Skapade tävlingen "${result.name}" från "${fileName}": +${result.addedClasses} klasser och +${result.addedEntries} deltagare.`;
  };

  // Testbench: build authentic 0xEF (SI10/SIAC), 0xE1 (SI6), or 0xB1 (SI5) binary frames, decode them, and send via offlineReadoutQueue!
  const handleSimulateFullReadout = async (params: {
    protocolKind?: 'SI10_EF' | 'SI6_E1' | 'SI5_B1';
    siNumber: number;
    checkTimeSec: number | null;
    startTimeSec: number | null;
    finishTimeSec: number | null;
    punches: CardPunch[];
  }) => {
    await readoutHistoryStore.initialize();

    if (params.protocolKind === 'SI5_B1') {
      const rawSi5 = buildSi5ReadoutFrame({
        stationCode: 1,
        siNumber: params.siNumber,
        checkTimeSec: params.checkTimeSec,
        startTimeSec: params.startTimeSec,
        finishTimeSec: params.finishTimeSec,
        punches: params.punches,
      });
      const decoded = decodeSingleFrame(rawSi5, 'RX', 'PROTOCOL_TESTBENCH');
      if (decoded && decoded.blockData) {
        appendFrameLog(decoded);
        const parsedReadout = parseSi5SheetToReadout(
          1,
          decoded.blockData,
          decoded.rawHex,
          'PROTOCOL_TESTBENCH'
        );
        if (parsedReadout) {
          await submitFullReadoutToServer(parsedReadout);
        }
      }
      return;
    }

    if (params.protocolKind === 'SI6_E1') {
      const rawFrames = buildSi6ReadoutBlockFrames({
        stationCode: 1,
        siNumber: params.siNumber,
        checkTimeSec: params.checkTimeSec,
        startTimeSec: params.startTimeSec,
        finishTimeSec: params.finishTimeSec,
        punches: params.punches,
      });
      const blockMap = new Map<number, number[]>();
      let firstHex = '';
      for (const raw of rawFrames) {
        const decoded = decodeSingleFrame(raw, 'RX', 'PROTOCOL_TESTBENCH');
        if (decoded) {
          if (!firstHex) firstHex = decoded.rawHex;
          appendFrameLog(decoded);
          if (decoded.blockNumber !== undefined && decoded.blockData) {
            blockMap.set(decoded.blockNumber, decoded.blockData);
          }
        }
      }
      const parsedReadout = parseSi6BlocksToReadout(
        1,
        blockMap,
        firstHex,
        'PROTOCOL_TESTBENCH'
      );
      if (parsedReadout) {
        await submitFullReadoutToServer(parsedReadout);
      }
      return;
    }

    const rawFrames = buildSi10ReadoutBlockFrames({
      stationCode: 1,
      siNumber: params.siNumber,
      checkTimeSec: params.checkTimeSec,
      startTimeSec: params.startTimeSec,
      finishTimeSec: params.finishTimeSec,
      punches: params.punches,
    });

    const blockMap = new Map<number, number[]>();
    let firstHex = '';

    for (const raw of rawFrames) {
      const decoded = decodeSingleFrame(raw, 'RX', 'PROTOCOL_TESTBENCH');
      if (decoded) {
        if (!firstHex) firstHex = decoded.rawHex;
        appendFrameLog(decoded);
        if (decoded.blockNumber !== undefined && decoded.blockData) {
          blockMap.set(decoded.blockNumber, decoded.blockData);
        }
      }
    }

    const parsedReadout = parseSi9BlocksToReadout(
      1,
      blockMap,
      firstHex,
      'PROTOCOL_TESTBENCH'
    );
    if (parsedReadout) {
      await submitFullReadoutToServer(parsedReadout);
    }
  };

  const handleSimulateOnlinePunch = async (params: {
    stationCode: number;
    siNumber: number;
    punchTimeSec?: number;
  }) => {
    const raw = buildTransRecFrame({
      stationCode: params.stationCode,
      siNumber: params.siNumber,
      timeSec: params.punchTimeSec,
    });
    const decoded = decodeSingleFrame(raw, 'RX', 'PROTOCOL_TESTBENCH');
    if (!decoded || !decoded.siNumber) return;
    appendFrameLog(decoded);

    if (serialStatus.usbMode === 'REGISTRATION' || serialStatus.usbMode === 'START_CORRAL') {
      setCapturedCard({
        siNumber: decoded.siNumber,
        cardSeries: decoded.cardSeries ?? inferCardSeries(decoded.siNumber),
        capturedAt: Date.now(),
        mode: serialStatus.usbMode,
      });
      setActiveTab(serialStatus.usbMode === 'START_CORRAL' ? 'start_corral' : 'entries');
      if (soundEnabledRef.current && serialStatus.usbMode === 'REGISTRATION') {
        playMeosFeedbackTone('registration');
      }
      return;
    }

    await submitOnlinePunchToServer({
      siNumber: decoded.siNumber,
      stationCode: decoded.stationCode ?? params.stationCode,
      punchTimeSec: decoded.punchTimeSec,
      rawHex: decoded.rawHex,
    });
  };

  const handleInjectOnlineHex = async (rawHex: string) => {
    const bytes = hexToBytes(rawHex);
    if (!bytes) return;
    const decoded = decodeSingleFrame(bytes, 'RX', 'PROTOCOL_TESTBENCH');
    if (!decoded || !decoded.crcValid || !decoded.siNumber) return;
    appendFrameLog(decoded);
    await submitOnlinePunchToServer({
      siNumber: decoded.siNumber,
      stationCode: decoded.stationCode ?? 42,
      punchTimeSec: decoded.punchTimeSec,
      rawHex: decoded.rawHex,
    });
  };

  // 1. Public spectator portal (/ and legacy /t/:shortCode, /publik) — zero login required
  if (route.mode === 'PUBLIC') {
    return (
      <PublicPortalView
        shortCode={route.shortCode}
        competitionId={route.competitionId}
        classFilter={route.classFilter}
        publicTab={route.publicTab}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onNavigatePublicUrl={navigatePublicCompetition}
        onSelectPublicTab={handlePublicTabChange}
        onSwitchToSecretariat={navigateSecretariat}
      />
    );
  }

  // 2. Quiet initial session verification state
  if (!authReady && !authSession) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950" aria-busy="true" />
    );
  }

  // 3. Google sign-in gate for assigned Secretariat roles
  if (!authSession) {
    return (
      <AuthGateView
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        preferredPublicShortCode={lastPublicShortCode}
        competitions={displayCompetitionsList.map((c) => ({
          id: c.id,
          shortCode: c.shortCode,
          name: c.name,
          organizer: c.organizer,
          date: c.date,
          status: c.status,
        }))}
        clubSettings={clubSettings}
        googleRedirectError={googleRedirectError}
        onDismissGoogleRedirectError={() => setGoogleRedirectError(null)}
        onAuthenticated={(sess) => {
          setAuthSession(sess);
          if (sess.user.sessionKind !== 'ADMIN') {
            handleChangeRoleMode(sess.user.officialRole as OfficialRoleMode, false);
          } else {
            handleChangeRoleMode('ALL', true);
          }
        }}
        onOpenPublicPortal={navigatePublicPortal}
      />
    );
  }

  const isOfficialSession = authSession.user.sessionKind !== 'ADMIN';
  const isAdminSession = authSession.user.sessionKind === 'ADMIN';
  const sidebarCompetition =
    displayCompetitionsList.find((item) => item.id === activeEventId) ??
    (isEmptySeason ? displayCompetitionsList[0] : undefined);
  const sidebarIsEmptySeason = isEmptySeason && !sidebarCompetition;
  const effectiveRoleMode: OfficialRoleMode = isOfficialSession
    ? (authSession.user.officialRole as OfficialRoleMode)
    : roleMode;

  // Count badge for "Kvar i skogen" in sidebar
  const forestCount = competitors.filter(
    (c) =>
      c.status === 'CHECKED' ||
      c.status === 'IN_FOREST' ||
      c.status === 'PRELIMINARY_FIN'
  ).length;

  const emergencyActiveCount =
    emergency.brokenControls.length + Object.keys(emergency.controlTimeOffsets).length;

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    ROLE_ALLOWED_TABS[effectiveRoleMode].includes(item.id)
  );
  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Översikt';

  return (
    <div className="min-h-screen flex club-canvas bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 club-surface bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="min-h-12 py-1.5 px-3.5 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab(visibleNavItems[0]?.id ?? 'readout')}
            className="inline-flex items-center gap-2 min-w-0 text-left"
          >
            {clubSettings.logoDataUrl && !logoBroken && (
              <img
                src={clubSettings.logoDataUrl}
                alt={`${clubSettings.clubName || 'Klubb'} logotyp`}
                referrerPolicy="no-referrer"
                onError={() => setLogoBroken(true)}
                className="h-6 w-auto max-w-[84px] object-contain shrink-0"
              />
            )}
            <span className="text-sm font-display font-bold tracking-tight truncate">
              {clubSettings.portalTitle?.trim() || 'LIVE-Appen'}
            </span>
          </button>
        </div>

        {/* Competition & Role Context (Admin Multi-Event Switcher vs Locked Official Station) */}
        <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 relative">
          {isOfficialSession ? (
            <div className="px-2.5 py-2 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Låst station</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="font-semibold club-accent-text hover:underline whitespace-nowrap shrink-0"
                >
                  Logga ut
                </button>
              </div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {authSession.user.lockedEventName || competition.name}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                {authSession.user.displayName}
              </div>
            </div>
          ) : (
            <>
              {competitionsList.length > 1 ? (
                <label className="block">
                  <span className="sr-only">Aktiv tävling</span>
                  <select
                    id="desktop-event-select"
                    value={
                      competitionsList.some((item) => item.id === activeEventId)
                        ? activeEventId
                        : competitionsList[0].id
                    }
                    onChange={(e) => void handleActivateCompetition(e.target.value)}
                    aria-describedby={
                      competitionSwitchError ? 'competition-switch-error' : undefined
                    }
                    className="w-full px-2.5 py-2 text-xs font-semibold bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {competitionsList.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name} ({ev.date})
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {sidebarIsEmptySeason
                      ? 'Ingen aktiv tävling'
                      : sidebarCompetition?.name || competition.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {sidebarIsEmptySeason
                      ? 'Tom säsong'
                      : `${formatLifecycleLabel(sidebarCompetition?.status ?? competition.status)} · ${sidebarCompetition?.date ?? competition.date} kl. ${(sidebarCompetition?.zeroTimeStr ?? competition.zeroTimeStr).slice(0, 5)}`}
                  </div>
                </div>
              )}
              {competitionsList.length > 1 && sidebarCompetition && (
                <div className="mt-1 px-2.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {formatLifecycleLabel(sidebarCompetition.status)} · {sidebarCompetition.date} kl.{' '}
                  {sidebarCompetition.zeroTimeStr.slice(0, 5)}
                </div>
              )}
              {competitionSwitchError && (
                <p
                  id="competition-switch-error"
                  role="alert"
                  className="mt-1 px-2.5 text-[11px] text-red-600 dark:text-red-400"
                >
                  {competitionSwitchError}
                </p>
              )}

              {/* Funktionärsläge (Admin Workspace Preview Filter) */}
              <div className="mt-2 flex items-center gap-2">
                <label
                  htmlFor="desktop-role-select"
                  className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0"
                >
                  Roll:
                </label>
                <select
                  id="desktop-role-select"
                  value={roleMode}
                  onChange={(e) => handleChangeRoleMode(e.target.value as OfficialRoleMode)}
                  className="w-0 max-w-full flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap px-2 py-1 text-xs font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-200"
                >
                  {(Object.keys(ROLE_MODE_LABELS) as OfficialRoleMode[]).map((rKey) => (
                    <option key={rKey} value={rKey}>
                      {ROLE_MODE_LABELS[rKey]}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto" aria-label="Tävlingsmeny">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                  item.id === 'season' ? 'mt-3' : ''
                } ${
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'forest' && forestCount > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      isActive
                        ? 'text-slate-200 dark:text-slate-700'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {forestCount}
                  </span>
                )}
                {item.id === 'hardware' && emergencyActiveCount > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      isActive
                        ? 'text-slate-200 dark:text-slate-700'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {emergencyActiveCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
            <span>Synk · USB</span>
            <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-200 truncate">
              {offlineSnap.simulatedOffline || !offlineSnap.browserOnline
                ? `Skog (${offlineSnap.pendingItems.length})`
                : wsConnected
                ? `Live (${connectedMonitors})`
                : 'Synkar'}{' '}
              ·{' '}
              {!serialStatus.connected
                ? 'USB ej ansl.'
                : serialStatus.usbMode === 'REGISTRATION'
                ? 'USB: Anm.'
                : serialStatus.usbMode === 'START_CORRAL'
                ? 'USB: Start'
                : 'USB: Mål'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors whitespace-nowrap shrink-0"
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>Ljud {soundEnabled ? 'på' : 'av'}</span>
            </button>
            <PWAInstallButton />
          </div>
          <div className="pt-1.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                {authSession.user.displayName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {authSession.user.email ||
                (isOfficialSession ? 'Funktionär' : 'Administratör')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors whitespace-nowrap shrink-0"
              title="Logga ut från sekretariatet"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logga ut</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-68 max-w-[85vw] club-surface bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="min-h-12 py-1.5 px-4 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                {clubSettings.logoDataUrl && !logoBroken && (
                  <img
                    src={clubSettings.logoDataUrl}
                    alt={`${clubSettings.clubName || 'Klubb'} logotyp`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoBroken(true)}
                    className="h-6 w-auto max-w-[96px] object-contain shrink-0"
                  />
                )}
                <span className="text-base font-display font-bold truncate">
                  {clubSettings.portalTitle?.trim() || 'LIVE-Appen'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 rounded-lg shrink-0"
                aria-label="Stäng meny"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
              {isOfficialSession ? (
                <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg space-y-0.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <span>Låst station · {competition.date}</span>
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="font-semibold club-accent-text hover:underline whitespace-nowrap shrink-0"
                    >
                      Logga ut
                    </button>
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {authSession.user.lockedEventName || competition.name}
                  </div>
                </div>
              ) : (
                <>
                  {competitionsList.length > 1 ? (
                    <label className="block">
                      <span className="block mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Aktiv tävling
                      </span>
                      <select
                        id="mobile-event-select"
                        value={
                          competitionsList.some((item) => item.id === activeEventId)
                            ? activeEventId
                            : competitionsList[0].id
                        }
                        onChange={(e) => {
                          void handleActivateCompetition(e.target.value);
                          setMobileNavOpen(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {competitionsList.map((ev) => (
                          <option key={ev.id} value={ev.id}>
                            {ev.name} ({ev.date})
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {competitionSwitchError && (
                    <p
                      id="mobile-competition-switch-error"
                      role="alert"
                      className="text-[11px] text-red-600 dark:text-red-400"
                    >
                      {competitionSwitchError}
                    </p>
                  )}
                  <div className="flex items-center gap-2 pt-0.5">
                    <label
                      htmlFor="mobile-role-select"
                      className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0"
                    >
                      Roll:
                    </label>
                    <select
                      id="mobile-role-select"
                      value={roleMode}
                      onChange={(e) => handleChangeRoleMode(e.target.value as OfficialRoleMode)}
                      className="w-0 max-w-full flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap px-2 py-1 text-xs font-medium bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      {(Object.keys(ROLE_MODE_LABELS) as OfficialRoleMode[]).map((rKey) => (
                        <option key={rKey} value={rKey}>
                          {ROLE_MODE_LABELS[rKey]}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </div>
            <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] font-medium rounded-lg ${
                      item.id === 'season' ? 'mt-3' : ''
                    } ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {authSession.user.displayName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {authSession.user.email ||
                      (isOfficialSession ? 'Funktionär' : 'Administratör')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Logga ut</span>
                </button>
              </div>
              <PWAInstallButton />
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Actions Right */}
        <header className="h-12 px-3 sm:px-5 lg:px-6 club-surface bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-slate-600 dark:text-slate-300 rounded-lg shrink-0"
              aria-label="Öppna meny"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
              <span className="club-muted text-slate-500 dark:text-slate-400 hidden md:inline truncate max-w-[240px]">
                {isEmptySeason ? clubSettings.clubName : competition.name}
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden md:inline">/</span>
              <span className="font-semibold truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(offlineSnap.simulatedOffline ||
              !offlineSnap.browserOnline ||
              offlineSnap.pendingItems.length > 0) && (
              <button
                type="button"
                onClick={() => setActiveTab('readout')}
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-lg whitespace-nowrap shrink-0"
              >
                <CloudOff className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono tabular-nums">
                  Kö ({offlineSnap.pendingItems.length})
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Logga ut från sekretariatet"
              aria-label="Logga ut"
              className="inline-flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent sm:border-slate-200/80 sm:dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                Logga ut
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
              aria-label="Växla tema"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={navigateToSelectedPublicCompetition}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span>Publik vy</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-1.5 sm:p-2.5 lg:p-3 w-full">
          {createEventModalOpen && isAdminSession && (
            <section className="mb-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderPlus className="w-4 h-4 text-slate-700 dark:text-slate-300 shrink-0" />
                  <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 truncate">
                    Skapa ny tävling eller klubbträning
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewEvtCourseParsed(null);
                    setNewEvtCourseFileName('');
                    setCreateEvtError(null);
                    setCreateEventModalOpen(false);
                  }}
                  className="p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg shrink-0"
                  aria-label="Stäng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateCompetition} className="p-4 space-y-3">
                {createEvtError && (
                  <div className="px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg">
                    {createEvtError}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tävlingens / träningens namn
                  </label>
                  <input
                    type="text"
                    required
                    value={newEvtName}
                    onChange={(e) => setNewEvtName(e.target.value)}
                    placeholder="t.ex. Torsdagsträning Lunsen — Medeldistans"
                    className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Datum
                    </label>
                    <input
                      type="date"
                      value={newEvtDate}
                      onChange={(e) => setNewEvtDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs sm:text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Nolltid (styr när den pågår)
                    </label>
                    <input
                      type="text"
                      value={newEvtZeroTime}
                      onChange={(e) => setNewEvtZeroTime(e.target.value)}
                      placeholder="18:00:00"
                      className="w-full px-2.5 py-1.5 text-xs sm:text-sm font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Serie (valfritt)
                    </label>
                    <select
                      value={newEvtSeriesName}
                      onChange={(e) => setNewEvtSeriesName(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Ingen serie</option>
                      {availableSeriesNames.map((seriesName) => (
                        <option key={seriesName} value={seriesName}>
                          {seriesName}
                        </option>
                      ))}
                    </select>
                    {availableSeriesNames.length === 0 && (
                      <p className="mt-1 text-[10px] text-slate-500">
                        Skapa serier under Tävlingar och Serier → Serier.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Arenainfo / PM
                    </label>
                    <input
                      type="text"
                      value={newEvtArena}
                      onChange={(e) => setNewEvtArena(e.target.value)}
                      placeholder="Samling vid klubbstugan"
                      className="w-full px-2.5 py-1.5 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Optional Direct Course File Upload (Purple Pen / Condes / OCAD) */}
                <div className="px-3 py-2 rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  {!newEvtCourseParsed ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-slate-700 dark:text-slate-300 min-w-0">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          Banfil från Purple Pen / Condes / OCAD
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {' '}
                          · valfritt (IOF XML 3.0 eller 2.0.3)
                        </span>
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0">
                        <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                        <span>Ladda upp banfil (.xml)</span>
                        <input
                          type="file"
                          accept=".xml,text/xml,application/xml"
                          onChange={(e) => void handleNewEvtCourseFileUpload(e)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  ) : (
                    (() => {
                      const eff = buildEffectiveCourseImportBatch(newEvtCourseParsed, {
                        autoCreateClassesIfMissing: newEvtAutoClasses,
                        freeStart: newEvtFreeStart,
                      });
                      return (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="font-medium text-emerald-800 dark:text-emerald-300 min-w-0 truncate">
                              {newEvtCourseFileName} · IOF XML{' '}
                              {newEvtCourseParsed.iofVersion ?? '3.0'} · {eff.courses.length} banor ·{' '}
                              {eff.classes.length} klasser
                              {eff.classesSynthesized
                                ? ' (skapas automatiskt)'
                                : newEvtCourseParsed.classes.length > 0
                                ? ' (från banfilen)'
                                : ''}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <label className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap">
                                <span>Byt fil</span>
                                <input
                                  type="file"
                                  accept=".xml,text/xml,application/xml"
                                  onChange={(e) => void handleNewEvtCourseFileUpload(e)}
                                  className="sr-only"
                                />
                              </label>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setNewEvtCourseParsed(null);
                                  setNewEvtCourseFileName('');
                                }}
                                className="text-xs font-medium text-red-600 dark:text-red-400 hover:underline whitespace-nowrap"
                              >
                                Ta bort fil
                              </button>
                            </div>
                          </div>

                          <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 truncate">
                            {eff.courses
                              .map(
                                (cr) =>
                                  `${cr.name} (${
                                    cr.lengthMeters > 0 ? `${cr.lengthMeters} m, ` : ''
                                  }${cr.controls.length} ktr)`
                              )
                              .join(' · ')}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
                            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={newEvtFreeStart}
                                onChange={(e) => setNewEvtFreeStart(e.target.checked)}
                                className="rounded border-slate-300 dark:border-slate-700"
                              />
                              <span>Fri starttid på importerade klasser</span>
                            </label>
                            {newEvtCourseParsed.classes.length === 0 && (
                              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newEvtAutoClasses}
                                  onChange={(e) => setNewEvtAutoClasses(e.target.checked)}
                                  className="rounded border-slate-300 dark:border-slate-700"
                                />
                                <span>Skapa klasser automatiskt (1 per bana)</span>
                              </label>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    {!isEmptySeason && !newEvtCourseParsed && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newEvtCopyCourses}
                          onChange={(e) => setNewEvtCopyCourses(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                        <span>Kopiera banor</span>
                      </label>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setNewEvtCourseParsed(null);
                        setNewEvtCourseFileName('');
                        setCreateEvtError(null);
                        setCreateEventModalOpen(false);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                    >
                      Avbryt
                    </button>
                    <button
                      type="submit"
                      disabled={createEvtBusy}
                      className="px-3.5 py-1.5 text-xs font-medium club-accent-btn disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {createEvtBusy ? 'Skapar...' : 'Skapa & öppna'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {loading ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-14 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
              <div className="h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
            </div>
          ) : isEmptySeason &&
            competitionsList.length === 0 &&
            activeTab !== 'access' &&
            activeTab !== 'season' &&
            activeTab !== 'runner_db' &&
            activeTab !== 'protocol' ? (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 max-w-2xl">
              <h1 className="text-lg font-display font-bold text-slate-900 dark:text-slate-100">
                Inga aktiva tävlingar i {clubSettings.clubName}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                Säsongen är tom och redo för klubbens egna tävlingar och träningar. Skapa en ny
                tävling direkt eller öppna Klubbadmin för att hämta data från molnet eller en
                säkerhetskopia (.json).
              </p>
              <div className="flex flex-wrap items-center gap-2.5 mt-4">
                {isAdminSession && (
                  <>
                    <button
                      type="button"
                      onClick={() => setCreateEventModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Skapa ny tävling / träning</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('season')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Klubbadmin & Molnsynk</span>
                    </button>
                  </>
                )}
              </div>
            </section>
          ) : (
            <>
              {activeTab === 'competition_settings' && (
                <CompetitionSettingsView
                  isAdmin={isAdminSession}
                  competition={displayCompetition}
                  availableSeriesNames={availableSeriesNames}
                  eventor={eventor}
                  runnerDbCount={runnerDb.length}
                  onUpdateCompetition={async (patch, options) => {
                    await updateCompetitionMetadataInFirestore(activeEventId, patch);
                    if (!options?.firestoreOnly) {
                      await mirrorCompetitionMetadataToExpress(activeEventId, patch);
                    }
                    const savedPatch = {
                      ...patch,
                      ...('status' in patch ? { statusOverride: true } : {}),
                    };
                    setCompetition((current) => ({ ...current, ...savedPatch }));
                    setCompetitionsList((current) =>
                      current.map((item) =>
                        item.id === activeEventId
                          ? {
                              ...item,
                              ...(patch.status
                                ? {
                                    status: patch.status,
                                    statusOverride: true,
                                  }
                                : {}),
                            }
                          : item
                      )
                    );
                  }}
                  onOpenPublicPortal={navigateToSelectedPublicCompetition}
                  onUpdateEventorSettings={async (patch) => {
                    const response = await apiFetch('/api/eventor/settings', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        ...readEventorLocalConfig(),
                        ...patch,
                      }),
                    });
                    await ensureApiResponseOk(
                      response,
                      'Kunde inte spara Eventor-inställningarna.'
                    );
                  }}
                  onSyncEventorClub={async () => {
                    try {
                      const config = readEventorLocalConfig();
                      if (!config.orgId.trim()) {
                        throw new Error('Spara ett Eventor Organisations-ID lokalt innan du synkar.');
                      }
                      const encodedOrgId = encodeURIComponent(config.orgId.trim());
                      const [organizationXml, competitorsXml] = await fetchEventorXml(
                        [
                          '/organisation/apiKey',
                          `/competitors?organisationId=${encodedOrgId}&includeContactDetails=false`,
                        ],
                        config
                      );
                      const parsed = parseEventorXml({
                        organizationXml,
                        competitorsXml,
                        fallbackOrgId: config.orgId.trim(),
                      });
                      const organization = parsed.organization;
                      if (!organization) {
                        throw new Error('Eventor returnerade inte läsbara organisationsuppgifter.');
                      }
                      if (organization.orgId !== config.orgId.trim()) {
                        throw new Error('Eventor API-nyckeln och organisations-ID:t matchar inte.');
                      }
                      const updatedAt = new Date().toISOString();
                      const runnerDbEntries: RunnerDbEntry[] = parsed.runnerDbEntries.map(
                        (runner) => ({
                          id: String(runner.siNumber),
                          siNumber: runner.siNumber,
                          cardSeries: inferCardSeries(runner.siNumber),
                          fullName: runner.fullName,
                          club: runner.club,
                          birthYear: runner.birthYear,
                          defaultClassName: runner.defaultClassName,
                          eventorPersonId: runner.eventorPersonId,
                          eventorOrgId: organization.orgId,
                          source: 'EVENTOR_API',
                          updatedAt,
                        })
                      );
                      const syncedRunnerDbEntries =
                        await saveRunnerDbEntriesToFirestore(runnerDbEntries);
                      setRunnerDb((current) => {
                        const byId = new Map(current.map((runner) => [runner.id, runner]));
                        syncedRunnerDbEntries.forEach((runner) =>
                          byId.set(runner.id, runner)
                        );
                        return Array.from(byId.values());
                      });
                      setEventor((current) => ({
                        ...current,
                        apiKeyConfigured: true,
                        connectedOrgId: organization.orgId,
                        connectedOrgName: organization.orgName,
                        lastSyncedAt: updatedAt,
                      }));
                      return {
                        ok: true,
                        message: `Synkade ${syncedRunnerDbEntries.length} klubbmedlemmar med SI-brickor från ${organization.orgName}.`,
                      };
                    } catch (error) {
                      return {
                        ok: false,
                        message: error instanceof Error ? error.message : 'Kunde inte synka mot Eventor API.',
                        fallbackAvailable: error instanceof EventorNetworkError,
                      };
                    }
                  }}
                  onImportEventorEvent={async (eventId) => {
                    try {
                      const eventorConfig = readEventorLocalConfig();
                      if (!eventorConfig.apiKey.trim()) {
                        throw new Error('Spara en Eventor API-nyckel lokalt innan du hämtar en tävling.');
                      }
                      const sanitizedEventId = String(eventId)
                        .trim()
                        .replace(/\D/g, '');
                      if (!/^\d{1,32}$/.test(sanitizedEventId)) {
                        throw new Error('Ange ett giltigt Eventor-tävlings-ID.');
                      }
                      const response = await apiFetch('/api/eventor/import-event', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          eventId: sanitizedEventId,
                          apiKey: eventorConfig.apiKey,
                          baseUrl: eventorConfig.baseUrl,
                        }),
                      });
                      const responseBody = await readApiResponseJson<unknown>(
                        response,
                        'Kunde inte hämta tävlingen från Eventor.'
                      );
                      const data = parseEventorImportApiResponse(responseBody);
                      if (!data.event) {
                        throw new Error('Eventor returnerade ofullständiga tävlingsuppgifter.');
                      }
                      return {
                        ok: true,
                        message: 'Tävlingen hämtades från Eventor.',
                        event: data.event,
                        parsed: data,
                      };
                    } catch (error) {
                      return {
                        ok: false,
                        message: error instanceof Error ? error.message : 'Kunde inte hämta tävling från Eventor.',
                        fallbackAvailable: error instanceof EventorNetworkError,
                      };
                    }
                  }}
                  onCreateEventorCompetition={handleCreateEventorCompetition}
                  onImportEventorRunnerDb={handleImportEventorRunnerDbFile}
                  onImportIofBatch={async (batch, options) => {
                    if (!auth.currentUser && !options?.firestoreOnly) {
                      const res = await apiFetch('/api/import/batch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(batch),
                      });
                      const contentType = res.headers.get('content-type') || '';
                      const responseBody = await res.text();
                      interface ImportBatchResult {
                        error?: string;
                        addedCourses?: number;
                        addedClasses?: number;
                        addedEntries?: number;
                        syncedRunnerDb?: number;
                      }
                      let responseData: ImportBatchResult | null = null;
                      try {
                        const parsedResponse: unknown = JSON.parse(responseBody);
                        if (
                          parsedResponse !== null &&
                          typeof parsedResponse === 'object' &&
                          !Array.isArray(parsedResponse)
                        ) {
                          responseData = parsedResponse as ImportBatchResult;
                        }
                      } catch {
                        responseData = null;
                      }
                      if (
                        contentType.includes('application/json') &&
                        res.status !== 404 &&
                        !responseData
                      ) {
                        throw new Error('Importservern returnerade ett ogiltigt JSON-svar.');
                      }
                      if (res.ok && responseData) {
                        if (
                          typeof responseData.addedCourses !== 'number' ||
                          !Number.isInteger(responseData.addedCourses) ||
                          responseData.addedCourses < 0 ||
                          typeof responseData.addedClasses !== 'number' ||
                          !Number.isInteger(responseData.addedClasses) ||
                          responseData.addedClasses < 0 ||
                          typeof responseData.addedEntries !== 'number' ||
                          !Number.isInteger(responseData.addedEntries) ||
                          responseData.addedEntries < 0 ||
                          (responseData.syncedRunnerDb !== undefined &&
                            (typeof responseData.syncedRunnerDb !== 'number' ||
                              !Number.isInteger(responseData.syncedRunnerDb) ||
                              responseData.syncedRunnerDb < 0))
                        ) {
                          throw new Error('Importservern returnerade ofullständig statistik.');
                        }
                        return {
                          addedCourses: responseData.addedCourses,
                          addedClasses: responseData.addedClasses,
                          addedEntries: responseData.addedEntries,
                          syncedRunnerDb: responseData.syncedRunnerDb,
                        };
                      }
                      if (!res.ok && responseData && res.status !== 404) {
                        throw new Error(responseData.error || 'Kunde inte importera XML-filen.');
                      }
                      if (!res.ok && res.status !== 404) {
                        throw new Error(
                          responseBody.trim().slice(0, 240) || 'Kunde inte importera XML-filen.'
                        );
                      }
                    }

                    const makeImportId = (prefix: string, index: number) =>
                      `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
                    const normalizedName = (value: string) => value.trim().toLocaleLowerCase();
                    const importedCourses: Course[] = batch.courses.map((parsed, index) => {
                      const previous = courses.find(
                        (course) => normalizedName(course.name) === normalizedName(parsed.name)
                      );
                      return {
                        id: previous?.id || makeImportId('crs', index),
                        name: parsed.name.trim(),
                        lengthMeters: parsed.lengthMeters,
                        climbMeters: parsed.climbMeters,
                        controls: parsed.controls,
                      };
                    });
                    const nextCourses = [...courses];
                    for (const course of importedCourses) {
                      const existingIndex = nextCourses.findIndex(
                        (existing) =>
                          existing.id === course.id ||
                          normalizedName(existing.name) === normalizedName(course.name)
                      );
                      if (existingIndex >= 0) nextCourses[existingIndex] = course;
                      else nextCourses.push(course);
                    }
                    const nextClasses = [...classes];
                    const importedClasses: CompClass[] = [];
                    for (const [index, parsed] of batch.classes.entries()) {
                      const previous = classes.find(
                        (cls) => normalizedName(cls.name) === normalizedName(parsed.name)
                      );
                      const forkCourseIds = (parsed.forkCourseNames || [])
                        .map(
                          (name) =>
                            nextCourses.find(
                              (course) =>
                                normalizedName(course.name) === normalizedName(name)
                            )?.id
                        )
                        .filter((id): id is string => Boolean(id))
                        .slice(0, 32);
                      const linkedCourse = parsed.courseName
                        ? nextCourses.find(
                            (course) =>
                              normalizedName(course.name) ===
                              normalizedName(parsed.courseName || '')
                          )
                        : undefined;
                      const isForked =
                        parsed.classFormat === 'FORKED' && forkCourseIds.length > 0;
                      const cls: CompClass = {
                        id: previous?.id || makeImportId('cls', index),
                        name: parsed.name.trim(),
                        courseId: isForked
                          ? forkCourseIds[0]
                          : linkedCourse?.id ||
                            previous?.courseId ||
                            (batch.courses.length > 0 ? nextCourses[0]?.id : null),
                        classFormat: isForked ? 'FORKED' : 'STANDARD',
                        forkCourseIds: isForked ? forkCourseIds : [],
                        allowDirectEntry: previous?.allowDirectEntry ?? true,
                        freeStart: parsed.freeStart ?? previous?.freeStart ?? false,
                        autoMatchCourse: isForked
                          ? true
                          : Boolean(
                              parsed.autoMatchCourse ??
                                previous?.autoMatchCourse ??
                                parsed.freeStart
                            ),
                      };
                      const existingIndex = nextClasses.findIndex(
                        (existing) => existing.id === cls.id
                      );
                      if (existingIndex >= 0) nextClasses[existingIndex] = cls;
                      else nextClasses.push(cls);
                      importedClasses.push(cls);
                    }

                    let nextBib =
                      competitors.reduce((max, competitor) => Math.max(max, competitor.bib), 500) +
                      1;
                    const nextCompetitors = [...competitors];
                    const importedCompetitors: Competitor[] = [];
                    for (const entry of batch.entries) {
                      let targetClass = nextClasses.find(
                        (cls) => normalizedName(cls.name) === normalizedName(entry.className)
                      );
                      if (!targetClass) {
                        targetClass = {
                          id: makeImportId('cls', nextClasses.length),
                          name: entry.className.trim(),
                          courseId: nextCourses[0]?.id || null,
                          classFormat: 'STANDARD',
                          forkCourseIds: [],
                          allowDirectEntry: true,
                          freeStart: false,
                          autoMatchCourse: false,
                        };
                        nextClasses.push(targetClass);
                        importedClasses.push(targetClass);
                      }
                      const siNumber =
                        entry.siNumber > 0 ? entry.siNumber : 8900000 + nextBib;
                      if (nextCompetitors.some((competitor) => competitor.siNumber === siNumber)) {
                        continue;
                      }
                      const bib = nextBib++;
                      const competitor: Competitor = {
                        id: makeImportId('cmp', importedCompetitors.length),
                        bib,
                        fullName: entry.fullName.trim(),
                        club: entry.club.trim(),
                        classId: targetClass.id,
                        siNumber,
                        cardSeries: inferCardSeries(siNumber),
                        isRentalCard: entry.siNumber <= 0,
                        rentalReturned: false,
                        status: 'REGISTERED',
                        allocatedStartSec: Math.min(86400, competition.zeroTimeSec + bib * 30),
                        checkTimeSec: null,
                        startTimeSec: null,
                        finishTimeSec: null,
                        runningTimeSec: null,
                        lastSeenControl: null,
                        lastSeenTimeSec: null,
                        readoutAt: null,
                        radioSplits: [],
                        cardPunches: [],
                        validation: null,
                      };
                      nextCompetitors.push(competitor);
                      importedCompetitors.push(competitor);
                    }

                    const runnerDbImports = new Map<number, RunnerDbEntry>();
                    for (const entry of batch.entries) {
                      if (entry.siNumber > 0) {
                        runnerDbImports.set(entry.siNumber, {
                          id: String(entry.siNumber),
                          siNumber: entry.siNumber,
                          cardSeries: inferCardSeries(entry.siNumber),
                          fullName: entry.fullName.trim(),
                          club: entry.club.trim(),
                          birthYear: null,
                          defaultClassName: entry.className || null,
                          eventorPersonId: null,
                          eventorOrgId: clubSettings.eventorOrgId || null,
                          source: 'EVENTOR_XML',
                          updatedAt: new Date().toISOString(),
                        });
                      }
                    }
                    for (const entry of batch.runnerDbEntries) {
                      if (entry.siNumber > 0) {
                        runnerDbImports.set(entry.siNumber, {
                          id: String(entry.siNumber),
                          siNumber: entry.siNumber,
                          cardSeries: inferCardSeries(entry.siNumber),
                          fullName: entry.fullName.trim(),
                          club: entry.club.trim(),
                          birthYear: entry.birthYear ?? null,
                          defaultClassName: entry.defaultClassName ?? null,
                          eventorPersonId: entry.eventorPersonId ?? null,
                          eventorOrgId: clubSettings.eventorOrgId || null,
                          source: 'EVENTOR_XML',
                          updatedAt: new Date().toISOString(),
                        });
                      }
                    }
                    const importedRunnerDbEntries = Array.from(runnerDbImports.values());
                    const nextRunnerDb = [...runnerDb];
                    for (const entry of importedRunnerDbEntries) {
                      const previousIndex = nextRunnerDb.findIndex(
                        (candidate) => candidate.siNumber === entry.siNumber
                      );
                      if (previousIndex >= 0) {
                        nextRunnerDb[previousIndex] = {
                          ...nextRunnerDb[previousIndex],
                          ...entry,
                          birthYear:
                            entry.birthYear ?? nextRunnerDb[previousIndex].birthYear,
                          defaultClassName:
                            entry.defaultClassName ??
                            nextRunnerDb[previousIndex].defaultClassName,
                          eventorPersonId:
                            entry.eventorPersonId ??
                            nextRunnerDb[previousIndex].eventorPersonId,
                        };
                      } else {
                        nextRunnerDb.push(entry);
                      }
                    }

                    await saveCompetitionImportToFirestore({
                      competitionId: activeEventId,
                      courses: nextCourses,
                      classes: nextClasses,
                      competitors: importedCompetitors,
                      runnerDbEntries: importedRunnerDbEntries,
                      competitorCount: nextCompetitors.length,
                    });
                    if (!options?.firestoreOnly) {
                      try {
                        const mirrorResponse = await apiFetch('/api/import/batch', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            courses: nextCourses,
                            classes: nextClasses,
                            entries: [],
                            runnerDbEntries: importedRunnerDbEntries,
                          }),
                        });
                        if (!mirrorResponse.ok) {
                          console.warn(
                            `Firestore-importen sparades, men Express-spegeln svarade HTTP ${mirrorResponse.status}: ${(await mirrorResponse.text()).slice(0, 240)}`
                          );
                        }
                      } catch (error) {
                        console.warn(
                          'Firestore-importen sparades, men Express-spegeln kunde inte uppdateras:',
                          error
                        );
                      }
                    }
                    setCourses(nextCourses);
                    setClasses(nextClasses);
                    setCompetitors(nextCompetitors);
                    if (!firebaseUserUid) setRunnerDb(nextRunnerDb);
                    setCompetitionsList((current) =>
                      current.map((item) =>
                        item.id === activeEventId
                          ? { ...item, competitorCount: nextCompetitors.length }
                          : item
                      )
                    );
                    return {
                      addedCourses: importedCourses.filter(
                        (course) => !courses.some((existing) => existing.id === course.id)
                      ).length,
                      addedClasses: importedClasses.filter(
                        (cls) => !classes.some((existing) => existing.id === cls.id)
                      ).length,
                      addedEntries: importedCompetitors.length,
                      syncedRunnerDb: importedRunnerDbEntries.length,
                    };
                  }}
                />
              )}

              {activeTab === 'readout' && (
                <ReadoutDashboard
                  courses={courses}
                  classes={classes}
                  competition={competition}
                  emergency={emergency}
                  zeroTimeSec={competition.zeroTimeSec}
                  stations={stations}
                  competitors={competitors}
                  runnerDb={runnerDb}
                  defaultClubName={clubSettings.clubName}
                  runnerDbCount={runnerDb.length}
                  readoutHistory={activeReadoutHistory}
                  latestReadoutId={latestReadoutId}
                  readoutHistoryError={readoutHistoryError}
                  onCreateMpReviewIssue={createMpReviewIssue}
                  onApplyResultReassignment={applyReadoutResultReassignment}
                  onUpdateCompetitor={updateActiveCompetitor}
                  onLoadResultReassignmentAudits={loadResultReassignmentAudits}
                  onApproveManualResult={async (competitorId, reason) => {
                    try {
                      const operationKey =
                        `manual-result-approval:${activeEventId}:${competitorId}`;
                      const existingOperationId =
                        localStorage.getItem(operationKey);
                      const operationId =
                        existingOperationId && /^manual-approval-[a-zA-Z0-9_-]+$/.test(existingOperationId)
                          ? existingOperationId
                          : `manual-approval-${crypto.randomUUID()}`;
                      localStorage.setItem(operationKey, operationId);
                      const res = await apiFetch(
                        `/api/firestore/competitions/${encodeURIComponent(activeEventId)}/competitors/${encodeURIComponent(competitorId)}/manual-result-approval`,
                        {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            operationId,
                            reason,
                          }),
                        }
                      );
                      if (!res.ok) {
                        const body = (await res.json().catch(() => ({}))) as { error?: string };
                        return body.error ?? 'Resultatet kunde inte godkännas manuellt.';
                      }
                      localStorage.removeItem(operationKey);
                      const result = await recalculateCompetitionFromFirestore(activeEventId);
                      setCompetitors(result.competitors);
                      return null;
                    } catch (error) {
                      return error instanceof Error
                        ? error.message
                        : 'Resultatet kunde inte godkännas manuellt.';
                    }
                  }}
                  onDeleteProcessedMpReadout={deleteProcessedMpReadout}
                  onDiscardUnknownReadout={discardUnknownReadout}
                  onResolveUnknownCard={(record, siNumber, details) =>
                    handleCreateDirectEntry({
                      siNumber,
                      cardSeries: record?.readout.cardSeries ?? inferCardSeries(siNumber),
                      fullName: details.fullName,
                      club: details.club,
                      classId: details.classId,
                      runnerProfileId: details.runnerProfileId,
                      isRentalCard: details.isRentalCard,
                      isBorrowedCard: details.isBorrowedCard,
                      allocatedStartSec: details.allocatedStartSec,
                      pendingReadout: record
                        ? {
                            clientReadoutId: record.clientReadoutId,
                            captureSequence: record.captureSequence,
                            capturedAt: record.capturedAt,
                            stationCode: record.readout.stationCode,
                            checkTimeSec: record.readout.checkTimeSec,
                            startTimeSec: record.readout.startTimeSec,
                            finishTimeSec: record.readout.finishTimeSec,
                            punches: record.readout.punches,
                            rawHex: record.readout.rawHex,
                          }
                        : undefined,
                    })
                  }
                  offlineSnap={offlineSnap}
                  serialStatus={serialStatus}
                  readerBtStatus={readerBtStatus}
                  onConnectUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connect();
                  }}
                  onConnectWebUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connectWebUsb();
                  }}
                  onDisconnectUsb={async () => {
                    await sportidentSerial.disconnect();
                  }}
                  onConnectReaderBt={async () => {
                    sportidentReaderBt.setReaderMode('READOUT');
                    await sportidentReaderBt.connect();
                  }}
                  onDisconnectReaderBt={async () => {
                    await sportidentReaderBt.disconnect();
                  }}
                  onClearReaderBtError={() => sportidentReaderBt.clearError()}
                  onSetUsbMode={(mode) => sportidentSerial.setUsbMode(mode)}
                  onTriggerStationBeep={async () => {
                    await sportidentSerial.triggerStationBeep(1);
                  }}
                  onClearUsbError={() => sportidentSerial.clearError()}
                  onOpenHardwareSettings={
                    ROLE_ALLOWED_TABS[effectiveRoleMode].includes('hardware')
                      ? () => setActiveTab('hardware')
                      : undefined
                  }
                  onSetSimulatedOffline={(offline) =>
                    offlineReadoutQueue.setSimulatedOffline(offline)
                  }
                  onFlushOfflineQueue={async () => {
                    await offlineReadoutQueue.flushQueue();
                  }}
                  onRetryOfflineQueueItem={async (itemId) => {
                    await offlineReadoutQueue.retryItem(itemId);
                  }}
                  onRemoveOfflineQueueItem={(itemId) => {
                    offlineReadoutQueue.removeItem(itemId);
                  }}
                  onClearOfflineQueue={() => {
                    offlineReadoutQueue.clearQueue();
                  }}
                  selectedRunnerId={selectedRunnerId}
                  onMarkRentalReturned={async (id) => {
                    await updateActiveCompetitorRentalFields(id, { rentalReturned: true });
                  }}
                  onSimulateOnlinePunch={handleSimulateOnlinePunch}
                  onNavigateForest={() => setActiveTab('forest')}
                />
              )}

              {activeTab === 'start_corral' && (
                <StartCorralView
                  competition={displayCompetition}
                  classes={classes}
                  competitors={competitors}
                  runnerDb={runnerDb}
                  serialStatus={serialStatus}
                  readerBtStatus={readerBtStatus}
                  onConnectReaderBt={async () => {
                    sportidentReaderBt.setReaderMode('START_CORRAL');
                    await sportidentReaderBt.connect();
                  }}
                  onDisconnectReaderBt={async () => {
                    await sportidentReaderBt.disconnect();
                  }}
                  onClearReaderBtError={() => sportidentReaderBt.clearError()}
                  capturedCard={capturedCard}
                  soundEnabled={soundEnabled}
                  onConnectUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connect();
                  }}
                  onConnectWebUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connectWebUsb();
                  }}
                  onDisconnectUsb={async () => {
                    await sportidentSerial.disconnect();
                  }}
                  onSetUsbMode={(mode) => sportidentSerial.setUsbMode(mode)}
                  onTriggerStationBeep={async () => {
                    await sportidentSerial.triggerStationBeep(1);
                  }}
                  onClearUsbError={() => sportidentSerial.clearError()}
                  onOpenHardwareSettings={
                    ROLE_ALLOWED_TABS[effectiveRoleMode].includes('hardware')
                      ? () => setActiveTab('hardware')
                      : undefined
                  }
                  onOpenEntriesWithSi={(siNumber, cardSeries) => {
                    setActiveTab('entries');
                    setCapturedCard({
                      siNumber,
                      cardSeries,
                      capturedAt: Date.now(),
                      mode: 'REGISTRATION',
                    });
                  }}
                  onCreateCompetitor={async (payload) => {
                    try {
                      const saved = await saveDirectEntryToFirestore(payload);
                      setCompetitors((current) => [saved.competitor, ...current]);
                      const savedIsFinished =
                        saved.competitor.status === 'OK' || saved.competitor.status === 'MP';
                      setCompetitionsList((current) =>
                        current.map((item) =>
                          item.id === activeEventId
                            ? {
                                ...item,
                                competitorCount: item.competitorCount + 1,
                                finishedCount: Math.min(
                                  item.competitorCount + 1,
                                  item.finishedCount + (savedIsFinished ? 1 : 0)
                                ),
                              }
                            : item
                        )
                      );
                      const savedRunner = saved.runnerDbEntry;
                      if (savedRunner || saved.previousRunnerSiNumber !== null) {
                        setRunnerDb((current) => {
                          const retained =
                            saved.previousRunnerSiNumber === null
                              ? current
                              : current.filter(
                                  (runner) =>
                                    runner.siNumber !== saved.previousRunnerSiNumber
                                );
                          if (!savedRunner) return retained;
                          const existingIndex = retained.findIndex(
                            (runner) => runner.siNumber === savedRunner.siNumber
                          );
                          if (existingIndex < 0) return [savedRunner, ...retained];
                          return retained.map((runner, index) =>
                            index === existingIndex ? savedRunner : runner
                          );
                        });
                      }
                      return null;
                    } catch (error) {
                      console.error('Kunde inte spara deltagare i Firestore:', error);
                      return error instanceof Error ? error.message : 'Kunde inte spara deltagare.';
                    }
                  }}
                  onUpdateCompetitor={updateActiveCompetitor}
                />
              )}

              {activeTab === 'forest' && (
                <ForestSafetyView
                  competition={displayCompetition}
                  competitors={competitors}
                  classes={classes}
                  zeroTimeSec={competition.zeroTimeSec}
                  onUpdateRunnerStatus={async (id, status: RunnerStatus) => {
                    const patch = { status };
                    await updateCompetitorInFirestore(activeEventId, id, patch);
                    setCompetitors((current) =>
                      current.map((competitor) =>
                        competitor.id === id ? { ...competitor, ...patch } : competitor
                      )
                    );
                  }}
                />
              )}

              {activeTab === 'results' && (
                <SpeakerResultsView
                  competition={displayCompetition}
                  courses={courses}
                  classes={classes}
                  competitors={competitors}
                  stations={stations}
                  onOpenPublicPortal={navigateToSelectedPublicCompetition}
                />
              )}

              {activeTab === 'entries' && (
                <EntriesRegistrationView
                  classes={classes}
                  competitionFormat={competition.format ?? 'ORIENTEERING'}
                  competitors={competitors}
                  runnerDb={runnerDb}
                  clubSettings={clubSettings}
                  serialStatus={serialStatus}
                  onConnectUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connect();
                  }}
                  onConnectWebUsb={async () => {
                    await readoutHistoryStore.initialize();
                    await sportidentSerial.connectWebUsb();
                  }}
                  onDisconnectUsb={async () => {
                    await sportidentSerial.disconnect();
                  }}
                  onSetUsbMode={(mode) => sportidentSerial.setUsbMode(mode)}
                  onTriggerStationBeep={async () => {
                    await sportidentSerial.triggerStationBeep(1);
                  }}
                  onClearUsbError={() => sportidentSerial.clearError()}
                  onOpenHardwareSettings={
                    ROLE_ALLOWED_TABS[effectiveRoleMode].includes('hardware')
                      ? () => setActiveTab('hardware')
                      : undefined
                  }
                  readerBtStatus={readerBtStatus}
                  onConnectReaderBt={async () => {
                    sportidentReaderBt.setReaderMode('REGISTRATION');
                    await sportidentReaderBt.connect();
                  }}
                  onDisconnectReaderBt={async () => {
                    await sportidentReaderBt.disconnect();
                  }}
                  onClearReaderBtError={() => sportidentReaderBt.clearError()}
                  capturedCard={capturedCard}
                  onSimulateCardScanForEntry={() => {
                    const enteredSet = new Set(competitors.map((c) => c.siNumber));
                    const unenteredInDb = runnerDb.filter((r) => !enteredSet.has(r.siNumber));
                    if (unenteredInDb.length > 0) {
                      const picked =
                        unenteredInDb[simDbCursorRef.current % unenteredInDb.length];
                      simDbCursorRef.current += 1;
                      setCapturedCard({
                        siNumber: picked.siNumber,
                        cardSeries: picked.cardSeries,
                        capturedAt: Date.now(),
                        mode: 'REGISTRATION',
                      });
                    } else {
                      const randomSi = 8520000 + Math.floor(Math.random() * 79000);
                      setCapturedCard({
                        siNumber: randomSi,
                        cardSeries: inferCardSeries(randomSi),
                        capturedAt: Date.now(),
                        mode: 'REGISTRATION',
                      });
                    }
                    if (soundEnabledRef.current) playMeosFeedbackTone('registration');
                  }}
                  onCreateCompetitor={handleCreateDirectEntry}
                  onUpdateCompetitor={updateActiveCompetitor}
                  onPrepareDeleteCompetitor={async (id) => {
                    const competitor = competitors.find((candidate) => candidate.id === id);
                    if (!competitor) throw new Error('Deltagaren hittades inte.');
                    const hasLocalReadout = readoutHistory.some(
                      (record) =>
                        record.eventId === activeEventId &&
                        (record.competitorId === id ||
                          record.originalCompetitorId === id ||
                          record.competitorSnapshot?.id === id ||
                          record.originalCompetitorSnapshot?.id === id ||
                          record.readout.siNumber === competitor.siNumber)
                    );
                    return getCompetitorDeletionImpactFromFirestore(
                      activeEventId,
                      id,
                      hasLocalReadout
                    );
                  }}
                  onDeleteCompetitor={async (id, reason, acknowledgeHistory) => {
                    await deleteCompetitorFromFirestore(
                      activeEventId,
                      id,
                      reason,
                      acknowledgeHistory
                    );
                    setCompetitors((current) =>
                      current.filter((competitor) => competitor.id !== id)
                    );
                  }}
                />
              )}

              {activeTab === 'runner_db' && isAdminSession && (
                <RunnerDatabaseView
                  runnerDb={runnerDb}
                  enteredSiNumbers={competitors.map((competitor) => competitor.siNumber)}
                  canSelectForEntry={!isEmptySeason}
                  onRegisterSelected={handleBulkRunnerRegistration}
                  onImportRunnerDb={async (runners, source) => {
                    if (firebaseUserPresent || auth.currentUser) {
                      const bySiNumber = new Map(
                        runnerDb.map((runner) => [runner.siNumber, runner])
                      );
                      const imported = runners.map((runner): RunnerDbEntry => {
                        const existing = bySiNumber.get(runner.siNumber);
                        return {
                          id: String(runner.siNumber),
                          siNumber: runner.siNumber,
                          cardSeries: inferCardSeries(runner.siNumber),
                          fullName: runner.fullName,
                          club: runner.club,
                          birthYear: runner.birthYear ?? existing?.birthYear ?? null,
                          defaultClassName:
                            runner.defaultClassName ?? existing?.defaultClassName ?? null,
                          eventorPersonId:
                            runner.eventorPersonId ?? existing?.eventorPersonId ?? null,
                          eventorOrgId: existing?.eventorOrgId ?? null,
                          source,
                          updatedAt: new Date().toISOString(),
                        };
                      });
                      await saveRunnerDbEntriesToFirestore(imported);
                      try {
                        const mirrorResponse = await apiFetch('/api/runner-db/import', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ runners, source }),
                        });
                        if (!mirrorResponse.ok && mirrorResponse.status !== 404 && mirrorResponse.status !== 405) {
                          console.warn(
                            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för löpardatabasen (HTTP ${mirrorResponse.status}).`
                          );
                        }
                      } catch (error: unknown) {
                        console.warn('Kunde inte nå Express-kompatibilitetsspeglingen för löpardatabasen:', error);
                      }
                      const canonicalRunnerDb = await loadRunnerDbEntriesFromFirestore();
                      setRunnerDb(canonicalRunnerDb);
                      return {
                        importedCount: imported.length,
                        totalRunnerDb: canonicalRunnerDb.length,
                      };
                    }
                    let response: Response | null = null;
                    let importedRunners: RunnerDbEntry[] | null = null;
                    try {
                      response = await apiFetch('/api/runner-db/import', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ runners, source }),
                      });
                    } catch (error) {
                      if (!(error instanceof TypeError)) throw error;
                    }
                    let importedCount = runners.length;
                    if (response?.ok) {
                      const result = (await response.json()) as {
                        importedCount: number;
                        totalRunnerDb: number;
                        importedRunners?: RunnerDbEntry[];
                      };
                      importedCount = result.importedCount;
                      importedRunners = result.importedRunners ?? null;
                    } else if (response && response.status !== 404 && response.status !== 405) {
                      const errorBody = (await response.json().catch(() => ({}))) as {
                        error?: string;
                      };
                      throw new Error(errorBody.error ?? 'Kunde inte importera löpardatabasen.');
                    } else {
                      const imported: RunnerDbEntry[] = runners.map((runner) => ({
                        id: String(runner.siNumber),
                        siNumber: runner.siNumber,
                        cardSeries: inferCardSeries(runner.siNumber),
                        fullName: runner.fullName,
                        club: runner.club,
                        birthYear: runner.birthYear ?? null,
                        defaultClassName: runner.defaultClassName ?? null,
                        eventorPersonId: null,
                        eventorOrgId: null,
                        source,
                        updatedAt: new Date().toISOString(),
                      }));
                      await saveRunnerDbEntriesToFirestore(imported);
                    }
                    const bySiNumber = new Map(
                      runnerDb.map((runner) => [runner.siNumber, runner])
                    );
                    if (importedRunners) {
                      for (const runner of importedRunners) {
                        bySiNumber.set(runner.siNumber, runner);
                      }
                    } else {
                      for (const runner of runners) {
                        const existing = bySiNumber.get(runner.siNumber);
                        bySiNumber.set(runner.siNumber, {
                          id: existing?.id ?? String(runner.siNumber),
                          siNumber: runner.siNumber,
                          cardSeries: inferCardSeries(runner.siNumber),
                          fullName: runner.fullName,
                          club: runner.club,
                          birthYear: runner.birthYear ?? existing?.birthYear ?? null,
                          defaultClassName:
                            runner.defaultClassName ?? existing?.defaultClassName ?? null,
                          eventorPersonId: existing?.eventorPersonId ?? null,
                          eventorOrgId: existing?.eventorOrgId ?? null,
                          source,
                          updatedAt: new Date().toISOString(),
                        });
                      }
                    }
                    const nextRunnerDb = Array.from(bySiNumber.values());
                    setRunnerDb(nextRunnerDb);
                    return { importedCount, totalRunnerDb: nextRunnerDb.length };
                  }}
                  onUpdateRunnerDbEntry={async (id, patch) => {
                    const existing = runnerDb.find((runner) => runner.id === id);
                    if (!existing) throw new Error('Löparen hittades inte i databasen.');
                    const updated: RunnerDbEntry = {
                      ...existing,
                      ...patch,
                      id:
                        patch.siNumber === existing.siNumber
                          ? existing.id
                          : String(patch.siNumber),
                      cardSeries: inferCardSeries(patch.siNumber),
                      updatedAt: new Date().toISOString(),
                    };
                    if (firebaseUserPresent || auth.currentUser) {
                      await updateRunnerDbEntryInFirestore(existing.siNumber, updated);
                      try {
                        const mirrorResponse = await apiFetch(
                          `/api/runner-db/${encodeURIComponent(String(existing.siNumber))}`,
                          {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(patch),
                          }
                        );
                        if (!mirrorResponse.ok && mirrorResponse.status !== 404 && mirrorResponse.status !== 405) {
                          console.warn(
                            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för löparen (HTTP ${mirrorResponse.status}).`
                          );
                        }
                      } catch (error: unknown) {
                        console.warn('Kunde inte nå Express-kompatibilitetsspeglingen för löparen:', error);
                      }
                      setRunnerDb(await loadRunnerDbEntriesFromFirestore());
                      return;
                    }
                    let response: Response | null = null;
                    try {
                      response = await apiFetch(`/api/runner-db/${encodeURIComponent(id)}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(patch),
                      });
                    } catch (error) {
                      if (!(error instanceof TypeError)) throw error;
                    }
                    if (response?.ok) {
                      const saved = (await response.json()) as RunnerDbEntry;
                      Object.assign(updated, saved);
                    } else if (response && response.status !== 404 && response.status !== 405) {
                      const errorBody = (await response.json().catch(() => ({}))) as {
                        error?: string;
                      };
                      throw new Error(errorBody.error ?? 'Kunde inte spara löparuppgifterna.');
                    } else {
                      await updateRunnerDbEntryInFirestore(existing.siNumber, updated);
                    }
                    setRunnerDb((current) =>
                      current.map((runner) => (runner.id === id ? updated : runner))
                    );
                  }}
                  onDeleteRunnerDbEntry={async (id) => {
                    if (firebaseUserPresent || auth.currentUser) {
                      const runner = runnerDb.find((candidate) => candidate.id === id);
                      if (!runner) throw new Error('Löparen hittades inte i databasen.');
                      await deleteRunnerDbEntryFromFirestore(runner.siNumber);
                      try {
                        const mirrorResponse = await apiFetch(
                          `/api/runner-db/${encodeURIComponent(String(runner.siNumber))}`,
                          { method: 'DELETE' }
                        );
                        if (!mirrorResponse.ok && mirrorResponse.status !== 404 && mirrorResponse.status !== 405) {
                          console.warn(
                            `Kunde inte uppdatera Express-kompatibilitetsspeglingen vid borttagning (HTTP ${mirrorResponse.status}).`
                          );
                        }
                      } catch (error: unknown) {
                        console.warn('Kunde inte nå Express-kompatibilitetsspeglingen vid borttagning:', error);
                      }
                      setRunnerDb(await loadRunnerDbEntriesFromFirestore());
                      return;
                    }
                    const useFirestore = await apiRequestUnavailable(
                      `/api/runner-db/${encodeURIComponent(id)}`,
                      { method: 'DELETE' },
                      'Kunde inte ta bort löparen.'
                    );
                    if (useFirestore) {
                      const runner = runnerDb.find((candidate) => candidate.id === id);
                      if (!runner) throw new Error('Löparen hittades inte i databasen.');
                      await deleteRunnerDbEntryFromFirestore(runner.siNumber);
                    }
                    setRunnerDb((current) => current.filter((runner) => runner.id !== id));
                  }}
                />
              )}

              {activeTab === 'draw' && (
                <DrawView
                  competition={displayCompetition}
                  courses={courses}
                  classes={classes}
                  competitors={competitors}
                  onDrawClass={async (params) => {
                    try {
                      const res = await apiFetch('/api/draw/class', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ...params, competitionId: activeEventId }),
                      });
                      return await readApiResponseJson<{
                        className: string;
                        drawnCount: number;
                        mode: string;
                        vacantStartTimes: string[];
                      }>(
                        res,
                        'Kunde inte genomföra lottningen. Kontrollera anslutningen och försök igen.',
                        true
                      );
                    } catch (error) {
                      if (!shouldUseFirestoreClassDrawFallback(error)) throw error;

                      const draw = await saveClassStartDrawToFirestore({
                        competitionId: activeEventId,
                        ...params,
                        defaultFirstStartSec: competition.zeroTimeSec,
                      });
                      const allocations = new Map(
                        draw.allocations.map((allocation) => [
                          allocation.competitorId,
                          allocation.allocatedStartSec,
                        ])
                      );
                      setCompetitors((current) =>
                        current.map((competitor) =>
                          allocations.has(competitor.id)
                            ? {
                                ...competitor,
                                allocatedStartSec: allocations.get(competitor.id) ?? null,
                              }
                            : competitor
                        )
                      );
                      setClasses((current) =>
                        current.map((classItem) =>
                          classItem.id === params.classId
                            ? { ...classItem, freeStart: draw.freeStart }
                            : classItem
                        )
                      );
                      return { ...draw, savedToFirestore: true };
                    }
                  }}
                />
              )}

              {activeTab === 'courses' && (
                <CoursesClassesView
                  competitionFormat={competition.format ?? 'ORIENTEERING'}
                  courses={courses}
                  classes={classes}
                  competitors={competitors}
                  onSaveCourse={async (payload, existingId) => {
                    let saved: Course | null = null;
                    const firestoreOwned = Boolean(firebaseUserPresent || auth.currentUser);
                    if (firestoreOwned) {
                      saved = await saveCourseToFirestore(activeEventId, payload, existingId);
                    } else {
                      const prevCourse = courses.find((c) => c.id === existingId);
                      saved = {
                        id: existingId || `crs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        name: payload.name || prevCourse?.name || 'Ny bana',
                        lengthMeters: payload.lengthMeters ?? prevCourse?.lengthMeters ?? 0,
                        climbMeters: payload.climbMeters ?? prevCourse?.climbMeters ?? 0,
                        controls: payload.controls ?? prevCourse?.controls ?? [],
                        controlDefinitions:
                          payload.controlDefinitions ??
                          prevCourse?.controlDefinitions ??
                          [],
                      };
                    }
                    setCourses((current) =>
                      existingId
                        ? current.map((course) => (course.id === existingId ? saved! : course))
                        : [...current, saved!]
                    );
                    try {
                      const response = await apiFetch(
                        existingId
                          ? `/api/courses/${existingId}`
                          : '/api/courses',
                        {
                          method: existingId ? 'PUT' : 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(saved),
                        }
                      );
                      if (!response.ok) {
                        console.warn(
                          `Kunde inte uppdatera Express-kompatibilitetsspeglingen för bana ${saved.id} (HTTP ${response.status}).`
                        );
                      }
                    } catch (error) {
                      console.warn('Kunde inte nå Express-kompatibilitetsspeglingen för banor:', error);
                    }
                  }}
                  onDeleteCourse={async (id) => {
                    const firestoreOwned = Boolean(firebaseUserPresent || auth.currentUser);
                    if (firestoreOwned) {
                      await deleteCourseFromFirestore(activeEventId, id);
                    } else {
                      const response = await apiFetch(`/api/courses/${id}`, {
                        method: 'DELETE',
                      });
                      if (!response.ok) {
                        throw new Error('Kunde inte ta bort banan från servern.');
                      }
                    }
                    setCourses((current) => current.filter((course) => course.id !== id));
                    if (firestoreOwned) {
                      try {
                        const response = await apiFetch(`/api/courses/${id}`, {
                          method: 'DELETE',
                        });
                        if (!response.ok) {
                          console.warn(
                            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för borttagen bana ${id} (HTTP ${response.status}).`
                          );
                        }
                      } catch (error) {
                        console.warn(
                          'Kunde inte nå Express-kompatibilitetsspeglingen för banor:',
                          error
                        );
                      }
                    }
                  }}
                  onSaveClass={async (payload, existingId) => {
                    let saved: CompClass | null = null;
                    const firestoreOwned = Boolean(firebaseUserPresent || auth.currentUser);
                    if (firestoreOwned) {
                      saved = await saveClassToFirestore(activeEventId, payload, existingId);
                    } else {
                      const prevClass = classes.find((c) => c.id === existingId);
                      saved = {
                        id: existingId || `cls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        name: payload.name || prevClass?.name || 'Ny klass',
                        courseId: payload.courseId !== undefined ? payload.courseId : (prevClass?.courseId ?? null),
                        classFormat: payload.classFormat ?? prevClass?.classFormat ?? 'STANDARD',
                        forkCourseIds: payload.forkCourseIds ?? prevClass?.forkCourseIds ?? [],
                        rogainingMaxTimeSec: payload.rogainingMaxTimeSec ?? prevClass?.rogainingMaxTimeSec ?? null,
                        rogainingPenaltyPerMin: payload.rogainingPenaltyPerMin ?? prevClass?.rogainingPenaltyPerMin ?? null,
                        allowDirectEntry: payload.allowDirectEntry ?? prevClass?.allowDirectEntry ?? true,
                        freeStart: payload.freeStart ?? prevClass?.freeStart ?? false,
                        autoMatchCourse: payload.autoMatchCourse ?? prevClass?.autoMatchCourse ?? false,
                      };
                    }
                    setClasses((current) =>
                      existingId
                        ? current.map((cls) => (cls.id === existingId ? saved! : cls))
                        : [...current, saved!]
                    );
                    try {
                      const response = await apiFetch(
                        existingId ? `/api/classes/${existingId}` : '/api/classes',
                        {
                          method: existingId ? 'PUT' : 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ ...payload, id: saved.id }),
                        }
                      );
                      if (!response.ok) {
                        console.warn(
                          `Kunde inte uppdatera Express-kompatibilitetsspeglingen för klass ${saved.id} (HTTP ${response.status}).`
                        );
                      }
                    } catch (error) {
                      console.warn('Kunde inte nå Express-kompatibilitetsspeglingen för klasser:', error);
                    }
                  }}
                  onDeleteClass={async (id) => {
                    const firestoreOwned = Boolean(firebaseUserPresent || auth.currentUser);
                    if (firestoreOwned) {
                      await deleteClassFromFirestore(activeEventId, id);
                    } else {
                      const response = await apiFetch(`/api/classes/${id}`, {
                        method: 'DELETE',
                      });
                      if (!response.ok) {
                        const message = await response.text();
                        throw new Error(message || 'Kunde inte ta bort klassen från servern.');
                      }
                    }
                    setClasses((current) => current.filter((cls) => cls.id !== id));
                    if (firestoreOwned) {
                      try {
                        const response = await apiFetch(`/api/classes/${id}`, {
                          method: 'DELETE',
                        });
                        if (!response.ok) {
                          console.warn(
                            `Kunde inte uppdatera Express-kompatibilitetsspeglingen för borttagen klass ${id} (HTTP ${response.status}).`
                          );
                        }
                      } catch (error) {
                        console.warn(
                          'Kunde inte nå Express-kompatibilitetsspeglingen för klasser:',
                          error
                        );
                      }
                    }
                  }}
                  onImportCourseBatch={async (payload) => {
                    const makeImportId = (prefix: string, index: number) =>
                      `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
                    const normalizeName = (name: string) => name.trim().toLocaleLowerCase();
                    const importedCourses: Course[] = payload.courses.map((course, index) => {
                      const previous = courses.find(
                        (existing) =>
                          normalizeName(existing.name) === normalizeName(course.name)
                      );
                      return {
                        id: previous?.id || makeImportId('crs', index),
                        name: course.name,
                        lengthMeters: course.lengthMeters,
                        climbMeters: course.climbMeters,
                        controls: course.controls,
                      };
                    });
                    const nextCourses = payload.replaceExisting
                      ? importedCourses
                      : Array.from(
                          new Map(
                            [...courses, ...importedCourses].map((course) => [
                              course.id,
                              course,
                            ])
                          ).values()
                        );
                    const importedClasses: CompClass[] = payload.classes.map((cls, index) => {
                      const previous = classes.find(
                        (existing) => normalizeName(existing.name) === normalizeName(cls.name)
                      );
                      const forkCourseIds = (cls.forkCourseNames || [])
                        .map(
                          (name) =>
                            nextCourses.find(
                              (course) =>
                                normalizeName(course.name) === normalizeName(name)
                            )?.id
                        )
                        .filter((id): id is string => Boolean(id))
                        .slice(0, 32);
                      const linkedCourse = cls.courseName
                        ? nextCourses.find(
                            (course) =>
                              normalizeName(course.name) === normalizeName(cls.courseName!)
                          )
                        : undefined;
                      const isForked = cls.classFormat === 'FORKED' && forkCourseIds.length > 0;
                      const freeStart = payload.defaultFreeStart ?? cls.freeStart ?? true;
                      return {
                        id: previous?.id || makeImportId('cls', index),
                        name: cls.name,
                        courseId: isForked
                          ? forkCourseIds[0]
                          : linkedCourse?.id || previous?.courseId || nextCourses[0]?.id || null,
                        classFormat: isForked ? 'FORKED' : 'STANDARD',
                        forkCourseIds: isForked ? forkCourseIds : [],
                        rogainingMaxTimeSec: null,
                        rogainingPenaltyPerMin: null,
                        allowDirectEntry: previous?.allowDirectEntry ?? true,
                        freeStart,
                        autoMatchCourse: isForked
                          ? true
                          : cls.autoMatchCourse ?? previous?.autoMatchCourse ?? freeStart,
                      };
                    });
                    const nextClasses = payload.replaceExisting
                      ? importedClasses
                      : Array.from(
                          new Map(
                            [...classes, ...importedClasses].map((cls) => [cls.id, cls])
                          ).values()
                        );

                    if (firebaseUserPresent || auth.currentUser) {
                      await saveCompetitionImportToFirestore({
                        competitionId: activeEventId,
                        courses: nextCourses,
                        classes: nextClasses,
                        competitors: [],
                        runnerDbEntries: [],
                        competitorCount: competitors.length,
                        replaceCoursesAndClasses: payload.replaceExisting,
                      });
                    }

                    setCourses(nextCourses);
                    setClasses(nextClasses);

                    let serverRes: { addedCourses?: number; addedClasses?: number } | null = null;
                    try {
                      const res = await apiFetch('/api/import/batch', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          courses: nextCourses,
                          classes: nextClasses,
                          entries: [],
                          runnerDbEntries: [],
                          replaceExisting: payload.replaceExisting,
                          defaultFreeStart: payload.defaultFreeStart,
                        }),
                      });
                      if (res.ok) {
                        serverRes = await res.json();
                      } else {
                        console.warn(
                          `Kunde inte uppdatera Express-kompatibilitetsspeglingen efter banimport (HTTP ${res.status}).`
                        );
                      }
                    } catch (error) {
                      console.warn(
                        'Kunde inte nå Express-kompatibilitetsspeglingen efter banimport:',
                        error
                      );
                    }

                    return {
                      addedCourses: serverRes?.addedCourses ?? payload.courses.length,
                      addedClasses: serverRes?.addedClasses ?? importedClasses.length,
                      replaced: payload.replaceExisting,
                    };
                  }}
                />
              )}

              {activeTab === 'hardware' && (
                <HardwareStationsView
                  isAdmin={isAdminSession}
                  competition={displayCompetition}
                  courses={courses}
                  classes={classes}
                  competitors={competitors}
                  emergency={emergency}
                  roc={roc}
                  stations={stations}
                  onUpdateEmergency={async (patch) => {
                    let res: Response | null = null;
                    try {
                      res = await apiFetch('/api/emergency', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(patch),
                      });
                    } catch (error) {
                      if (!(error instanceof TypeError)) throw error;
                    }
                    if (res?.ok) {
                      const result = (await res.json()) as { recalculatedCount: number };
                      return result;
                    }
                    if (res && res.status !== 404 && res.status !== 405) {
                      const errorBody = (await res.json().catch(() => ({}))) as {
                        error?: string;
                      };
                      throw new Error(errorBody.error ?? 'Kunde inte spara nödlägesinställningarna.');
                    }
                    const result = await recalculateCompetitionFromFirestore(activeEventId, patch);
                    setEmergency(result.emergency);
                    setCompetitors(result.competitors);
                    return { recalculatedCount: result.recalculatedCount };
                  }}
                  onRecalculateAll={async () => {
                    let res: Response | null = null;
                    try {
                      res = await apiFetch('/api/emergency/recalculate-all', {
                        method: 'POST',
                      });
                    } catch (error) {
                      if (!(error instanceof TypeError)) throw error;
                    }
                    if (res?.ok) {
                      return (await res.json()) as { recalculatedCount: number };
                    }
                    if (res && res.status !== 404 && res.status !== 405) {
                      const errorBody = (await res.json().catch(() => ({}))) as {
                        error?: string;
                      };
                      throw new Error(errorBody.error ?? 'Kunde inte räkna om tävlingens tider.');
                    }
                    const result = await recalculateCompetitionFromFirestore(activeEventId);
                    setEmergency(result.emergency);
                    setCompetitors(result.competitors);
                    return { recalculatedCount: result.recalculatedCount };
                  }}
                  onAssignManualFinish={async (params) => {
                    let res: Response | null = null;
                    try {
                      res = await apiFetch('/api/emergency/manual-finish', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(params),
                      });
                    } catch (error) {
                      if (!(error instanceof TypeError)) throw error;
                    }
                    if (res && res.status !== 404 && res.status !== 405) {
                      if (!res.ok) {
                        const errorBody = (await res.json().catch(() => ({}))) as {
                          error?: string;
                        };
                        return errorBody.error ?? 'Kunde inte spara manuell måltid.';
                      }
                    }
                    const runner = competitors.find(
                      (candidate) => candidate.id === params.competitorId
                    );
                    if (!runner) return 'Deltagaren hittades inte.';
                    const parts = (params.finishClockStr || '').split(':').map(Number);
                    if (
                      parts.length < 2 ||
                      parts.length > 3 ||
                      parts.some((value) => !Number.isInteger(value)) ||
                      parts[0] < 0 ||
                      parts[0] > 23 ||
                      parts[1] < 0 ||
                      parts[1] > 59 ||
                      (parts[2] !== undefined && (parts[2] < 0 || parts[2] > 59))
                    ) {
                      return 'Ange giltigt klockslag i format HH:MM:SS.';
                    }
                    const finishTimeSec =
                      parts[0] * 3600 + parts[1] * 60 + (parts[2] ?? 0);
                    const startTimeSec =
                      runner.startTimeSec ??
                      runner.allocatedStartSec ??
                      competition.zeroTimeSec;
                    const hasReadout = Boolean(
                      runner.rawReadout || runner.cardPunches.length > 0
                    );
                    await updateCompetitorInFirestore(activeEventId, runner.id, {
                      manualFinishTimeSec: finishTimeSec,
                      finishTimeSec,
                      runningTimeSec:
                        finishTimeSec >= startTimeSec
                          ? finishTimeSec - startTimeSec
                          : null,
                      ...(hasReadout ? {} : { status: 'PRELIMINARY_FIN' as RunnerStatus }),
                    });
                    const result = await recalculateCompetitionFromFirestore(activeEventId);
                    setEmergency(result.emergency);
                    setCompetitors(result.competitors);
                    return null;
                  }}
                  onUpdateRocSettings={async (patch) => {
                    const response = await apiFetch('/api/roc/settings', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(patch),
                    });
                    const saved = await readApiResponseJson<RocIntegrationStatus>(
                      response,
                      'Kunde inte spara ROC-inställningarna.'
                    );
                    setRoc(saved);
                  }}
                  onPollRocNow={async () => {
                    const res = await apiFetch('/api/roc/poll-now', { method: 'POST' });
                    const data = (await res.json()) as {
                      ingested?: number;
                      error?: string | null;
                    };
                    return {
                      ingested: data.ingested ?? 0,
                      error: data.error ?? null,
                    };
                  }}
                  onSimulateRocBatch={async () => {
                    const res = await apiFetch('/api/roc/simulate-batch', { method: 'POST' });
                    const data = (await res.json()) as {
                      ingested?: number;
                      samplePayload?: string;
                    };
                    if (soundEnabledRef.current && (data.ingested ?? 0) > 0) {
                      playMeosFeedbackTone('radio');
                    }
                    return {
                      ingested: data.ingested ?? 0,
                      samplePayload: data.samplePayload ?? '',
                    };
                  }}
                  onSelectRunner={(id) => setSelectedRunnerId(id)}
                  onSimulateFullReadout={handleSimulateFullReadout}
                  onCreateStation={async (payload) => {
                    try {
                      let response: Response | null = null;
                      try {
                        response = await apiFetch('/api/stations', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(payload),
                        });
                      } catch (error) {
                        if (!(error instanceof TypeError)) throw error;
                      }

                      if (
                        response &&
                        response.status !== 404 &&
                        response.status !== 405 &&
                        response.ok
                      ) {
                        const apiSaved = await readApiResponseJson<SIStation>(
                          response,
                          'Kunde inte spara station.'
                        );
                        const saved = firebaseUserUid || auth.currentUser
                          ? await saveStationToFirestore(activeEventId, apiSaved)
                          : apiSaved;
                        setStations((current) =>
                          [...current.filter((station) => station.id !== saved.id), saved].sort(
                            (a, b) => a.stationCode - b.stationCode
                          )
                        );
                        return null;
                      }
                      if (
                        response &&
                        response.status !== 404 &&
                        response.status !== 405
                      ) {
                        await ensureApiResponseOk(response, 'Kunde inte spara station.');
                      }

                      const saved = await saveStationToFirestore(activeEventId, payload);
                      setStations((current) =>
                        [...current.filter((station) => station.id !== saved.id), saved].sort(
                          (a, b) => a.stationCode - b.stationCode
                        )
                      );
                      return null;
                    } catch (error) {
                      return error instanceof Error ? error.message : 'Kunde inte spara station.';
                    }
                  }}
                  onSaveStation={async (payload) => {
                    if (!payload.id) return 'Stationens ID saknas.';
                    try {
                      const useFirestore = await apiRequestUnavailable(
                        `/api/stations/${encodeURIComponent(payload.id)}`,
                        {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(payload),
                        },
                        'Kunde inte uppdatera stationen.'
                      );
                      if (useFirestore || firebaseUserUid || auth.currentUser) {
                        const saved = await saveStationToFirestore(activeEventId, payload);
                        setStations((current) =>
                          current
                            .map((station) => (station.id === saved.id ? saved : station))
                            .sort((a, b) => a.stationCode - b.stationCode)
                        );
                      } else {
                        setStations((current) =>
                          current
                            .map((station) =>
                              station.id === payload.id
                                ? { ...station, ...payload }
                                : station
                            )
                            .sort((a, b) => a.stationCode - b.stationCode)
                        );
                      }
                      return null;
                    } catch (error) {
                      return error instanceof Error
                        ? error.message
                        : 'Kunde inte uppdatera stationen.';
                    }
                  }}
                  onDeleteStation={async (id) => {
                    const useFirestore = await apiRequestUnavailable(
                      `/api/stations/${id}`,
                      { method: 'DELETE' },
                      'Kunde inte ta bort stationen.'
                    );
                    if (useFirestore || firebaseUserUid || auth.currentUser) {
                      await deleteStationFromFirestore(activeEventId, id);
                      setStations((current) =>
                        current.filter((station) => station.id !== id)
                      );
                    }
                  }}
                  onOpenProtocolInspector={() => setActiveTab('protocol')}
                />
              )}

              {(activeTab === 'access' || activeTab === 'season') && isAdminSession && (
                <AccessControlView
                  key={activeTab === 'season' ? 'season' : 'access'}
                  view={activeTab === 'season' ? 'events' : 'admin'}
                  activeEventId={activeEventId}
                  competitionsList={displayCompetitionsList}
                  clubSettings={clubSettings}
                  seriesStandings={seriesStandings}
                  currentUser={authSession.user}
                  onApplyStateSnapshot={applySnapshot}
                  onActivateCompetition={handleActivateCompetition}
                  onDeleteCompetition={handleDeleteCompetition}
                  onUpdateCompetitionMeta={handleUpdateCompetitionMetadata}
                  onUpdateRentalReturned={updateRentalReturnedFromOverview}
                  onOpenCreateCompetition={() => {
                    setCreateEventModalOpen(true);
                  }}
                  onOpenPublicEvent={(code) => navigatePublicPortal(code)}
                  onApplySeriesScoringUpdate={(settings, standings) => {
                    setClubSettings(settings);
                    setSeriesStandings(standings);
                  }}
                  onUpdateClubSettings={(settings) => {
                    setClubSettings(settings);
                  }}
                  onImportEventorXmlFallback={handleImportEventorXmlFallback}
                />
              )}

              {activeTab === 'protocol' && (
                <ProtocolInspectorView
                  frameLogs={frameLogs}
                  initialHexToInspect={inspectHexTarget}
                  onInjectOnlineHexFrame={handleInjectOnlineHex}
                  onClearFrameLogs={() => setFrameLogs([])}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
