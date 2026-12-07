import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Moon,
  Sun,
  Trophy,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ClubSettings,
  CompetitionSummary,
  Competitor,
  PublicRacePayload,
  PublicSeasonOverviewPayload,
  SeriesStandingsBundle,
} from '../types/sportident';
import {
  formatDurationMmSs,
  formatSecondsAsClock,
} from '../services/sportidentProtocol';
import { useEffectiveCompetitors } from '../hooks/useEffectiveCompetitors';
import { useCompetitionLifecycleClock } from '../hooks/useCompetitionLifecycleClock';
import { SplitsAnalysisTable } from './SplitsAnalysisTable';
import { RunnerSplitCardModal } from './RunnerSplitCardModal';
import { RunnerStatusIndicator } from './StatusLabels';
import { PWAInstallButton } from './PWAInstallButton';
import { applyClubThemeToDocument } from '../utils/clubTheme';
import { getResultListTimeLabel } from '../utils/resultSorting';
import {
  loadPublicCompetitionSummariesFromFirestore,
  loadPublicRaceFromFirestore,
  subscribeClubSettingsFromFirestore,
  subscribePublicCompetitionSummaries,
  subscribePublicCompetitionMetadataFromFirestore,
  subscribePublicResultsFromFirestore,
} from '../firebase';
import type { PublicCompetitionTab } from '../utils/competitionNavigation';
import {
  preservePublicCourseSplits,
  projectPublicResultAnalysis,
  toPublicResultCompetitor,
} from '../utils/publicResultProjection';
import { mergePublicCompetitionSummaries } from '../utils/publicCompetitionSummaries';
import { getEffectiveCompetitionStatus } from '../utils/competitionLifecycle';

interface PublicPortalViewProps {
  shortCode: string | null;
  competitionId: string | null;
  classFilter: string | null;
  publicTab: PublicCompetitionTab;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onNavigatePublicUrl: (
    competitionId: string | null,
    classFilter?: string | null,
    publicTab?: PublicCompetitionTab
  ) => void;
  onSelectPublicTab: (publicTab: PublicCompetitionTab) => void;
  onSwitchToSecretariat: (context: {
    competitionId: string | null;
    classFilter: string | null;
    publicTab: PublicCompetitionTab;
  }) => void;
}

type PublicEventTab = PublicCompetitionTab;

export function PublicPortalView({
  shortCode,
  competitionId,
  classFilter,
  publicTab,
  darkMode,
  onToggleDarkMode,
  onNavigatePublicUrl,
  onSelectPublicTab,
  onSwitchToSecretariat,
}: PublicPortalViewProps) {
  const [apiCompetitionsList, setApiCompetitionsList] = useState<CompetitionSummary[]>([]);
  const [firestoreCompetitionsList, setFirestoreCompetitionsList] = useState<
    CompetitionSummary[]
  >([]);
  const [seasonClubSettings, setSeasonClubSettings] = useState<ClubSettings | null>(null);
  const [firestoreBranding, setFirestoreBranding] = useState<Partial<ClubSettings> | null>(null);
  const [seasonSeriesStandings, setSeasonSeriesStandings] = useState<SeriesStandingsBundle[]>([]);
  const [selectedSeriesName, setSelectedSeriesName] = useState<string>('');
  const [selectedSeriesClass, setSelectedSeriesClass] = useState<string>('');

  const [raceData, setRaceData] = useState<PublicRacePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const publicCompetitors = useMemo(
    () => (raceData?.competitors ?? []).map(toPublicResultCompetitor),
    [raceData?.competitors]
  );

  const [activeTab, setActiveTab] = useState<PublicEventTab>(publicTab);
  const [resultsGrouping, setResultsGrouping] = useState<'CLASS' | 'CLUB'>('CLASS');
  const [detailedResultsView, setDetailedResultsView] = useState(false);
  const [selectedClassId, setSelectedClassId] = useState<string>('ALL');
  const [selectedClubName, setSelectedClubName] = useState<string | null>(null);
  const [selectedClubTabs, setSelectedClubTabs] = useState<string[]>([]);

  const addClubTab = (clubName: string) => {
    const normalizedName = clubName.trim();
    if (!normalizedName) return;
    setSelectedClubTabs((tabs) =>
      tabs.includes(normalizedName) ? tabs : [...tabs, normalizedName]
    );
  };

  const selectClub = (clubName: string) => {
    const normalizedName = clubName.trim();
    if (!normalizedName) return;
    addClubTab(normalizedName);
    setSelectedClubName(normalizedName);
  };

  const activateClubTab = (clubName: string) => {
    setSelectedClubName(clubName);
    setSelectedClassId('ALL');
    const currentCompetitionId =
      raceData?.competition.id || competitionId || shortCode;
    if (currentCompetitionId) {
      onNavigatePublicUrl(currentCompetitionId, null, activeTab);
    }
  };

  const closeClubTab = (clubName: string) => {
    const remainingTabs = selectedClubTabs.filter((tab) => tab !== clubName);
    setSelectedClubTabs(remainingTabs);
    setSelectedClubName((selected) =>
      selected === clubName
        ? remainingTabs[remainingTabs.length - 1] ?? null
        : selected
    );
  };

  const clearClubTabs = () => {
    setSelectedClubTabs([]);
    setSelectedClubName(null);
  };

  // Runner detail inline panel
  const [inspectedRunner, setInspectedRunner] = useState<Competitor | null>(null);

  const isRacePage = Boolean(shortCode || competitionId);
  const switchToSecretariat = () =>
    onSwitchToSecretariat({
      competitionId: raceData?.competition.id || competitionId,
      classFilter,
      publicTab: activeTab,
    });

  useEffect(() => {
    setActiveTab(publicTab);
  }, [publicTab]);

  const competitionsList = useMemo(() => {
    return mergePublicCompetitionSummaries(
      apiCompetitionsList,
      firestoreCompetitionsList
    );
  }, [apiCompetitionsList, firestoreCompetitionsList]);
  const lifecycleInputs = useMemo(
    () => [
      ...competitionsList,
      ...(raceData ? [raceData.competition] : []),
    ],
    [competitionsList, raceData]
  );
  const lifecycleNowMs = useCompetitionLifecycleClock(lifecycleInputs);
  const displayCompetitionsList = useMemo(
    () =>
      competitionsList.map((item) => ({
        ...item,
        status: getEffectiveCompetitionStatus(item, lifecycleNowMs),
      })),
    [competitionsList, lifecycleNowMs]
  );
  const displayRaceCompetition = useMemo(
    () =>
      raceData
        ? {
            ...raceData.competition,
            status: getEffectiveCompetitionStatus(
              raceData.competition,
              lifecycleNowMs
            ),
          }
        : null,
    [lifecycleNowMs, raceData]
  );
  const effectiveCompetitors = useEffectiveCompetitors(
    publicCompetitors,
    displayRaceCompetition
  );

  const loadData = useCallback(async () => {
    try {
      if (!isRacePage) {
        let overview: PublicSeasonOverviewPayload | null = null;
        try {
          const res = await fetch('/api/public/season');
          if (res.ok) overview = (await res.json()) as PublicSeasonOverviewPayload;
        } catch {
          // Use Firestore when the optional Express API is unavailable.
        }
        if (overview) {
          setApiCompetitionsList(overview.competitions);
          setSeasonClubSettings(overview.clubSettings);
          setSeasonSeriesStandings(overview.seriesStandings ?? []);
          setError(null);
        } else {
          let fallbackCompetitions: CompetitionSummary[] | null = null;
          try {
            const fallback = await fetch('/api/public/competitions');
            if (fallback.ok) {
              fallbackCompetitions = (await fallback.json()) as CompetitionSummary[];
            }
          } catch {
            // Fall through to the public competition summaries listener.
          }
          if (fallbackCompetitions) {
            setApiCompetitionsList(fallbackCompetitions);
            setError(null);
          } else {
            const summaries = await loadPublicCompetitionSummariesFromFirestore();
            setApiCompetitionsList(summaries);
            setError(null);
          }
        }
      } else {
        let payload: PublicRacePayload | null = null;
        const eventKey = competitionId || shortCode;
        if (!eventKey) return;
        try {
          const res = await fetch(
            `/api/public/events/${encodeURIComponent(eventKey)}`
          );
          if (res.ok) {
            payload = (await res.json()) as PublicRacePayload;
          }
        } catch {
          // Use Firestore for events that have not yet been hydrated to the server.
        }

        if (!payload) {
          payload = await loadPublicRaceFromFirestore(eventKey, {
            competitionId: Boolean(competitionId),
          });
        }

        if (!payload) {
          setError('Tävlingen eller kortlänken hittades inte.');
          setRaceData(null);
        } else {
          setRaceData({
            ...payload,
            competitors: projectPublicResultAnalysis(
              payload.competitors,
              payload.classes
            ),
          });
          setApiCompetitionsList(payload.competitionsList);
          if (payload.clubSettings) setSeasonClubSettings(payload.clubSettings);
          if (payload.seriesStandings) setSeasonSeriesStandings(payload.seriesStandings);
          setError(null);
        }
      }
    } catch {
      setError('Kunde inte nå resultatservern — visar senast hämtade data.');
    } finally {
      setLoading(false);
    }
  }, [competitionId, isRacePage, shortCode]);

  useEffect(() => {
    setLoading(true);
    setSelectedClubTabs([]);
    setSelectedClubName(null);
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (isRacePage) {
      setFirestoreCompetitionsList([]);
      return;
    }
    return subscribePublicCompetitionSummaries(
      setFirestoreCompetitionsList,
      (error) => {
        console.error('Kunde inte prenumerera på publika tävlingar från Firestore:', error);
      }
    );
  }, [isRacePage]);

  useEffect(() => {
    const activeCompetitionId = raceData?.competition.id;
    if (!isRacePage || !activeCompetitionId) return;
    return subscribePublicResultsFromFirestore(
      activeCompetitionId,
      selectedClassId === 'ALL' ? null : selectedClassId,
      (results) => {
        setRaceData((current) =>
          {
            if (current?.competition.id !== activeCompetitionId) return current;
            const analyzedResults = projectPublicResultAnalysis(
              results,
              current.classes
            );
            return {
              ...current,
              competitors: preservePublicCourseSplits(
                analyzedResults,
                current.competitors
              ),
            };
          }
        );
      },
      (error) => {
        console.error(
          `Kunde inte prenumerera på publika resultat i tävling ${activeCompetitionId}:`,
          error
        );
      }
    );
  }, [isRacePage, raceData?.competition.id, selectedClassId]);

  useEffect(() => {
    const activeCompetitionId = raceData?.competition.id;
    if (!isRacePage || !activeCompetitionId) return;
    return subscribePublicCompetitionMetadataFromFirestore(
      activeCompetitionId,
      (metadata) => {
        setRaceData((current) =>
          current?.competition.id === activeCompetitionId
            ? {
                ...current,
                competition: metadata.competition,
                radioControls: metadata.radioControls,
                emergency: metadata.emergency,
              }
            : current
        );
      },
      (error) => {
        console.error(
          `Kunde inte prenumerera på publik metadata i tävling ${activeCompetitionId}:`,
          error
        );
      }
    );
  }, [isRacePage, raceData?.competition.id]);

  useEffect(() => {
    if (!raceData) return;
    if (!classFilter) {
      setSelectedClassId('ALL');
      return;
    }

    const normalizedFilter = classFilter.trim().toLocaleLowerCase();
    const matchingClass = raceData.classes.find(
      (cls) =>
        cls.id === classFilter ||
        cls.name.trim().toLocaleLowerCase() === normalizedFilter
    );
    setSelectedClassId(matchingClass?.id ?? 'ALL');
  }, [classFilter, raceData]);

  useEffect(() => {
    const unsubscribe = subscribeClubSettingsFromFirestore((settings) => {
      setFirestoreBranding({
        portalTitle: settings.portalTitle,
        logoDataUrl: settings.logoDataUrl,
        customBgColor: settings.customBgColor,
        customTextColor: settings.customTextColor,
        customAccentColor: settings.customAccentColor,
      });
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (seasonSeriesStandings.length === 0) {
      setSelectedSeriesName('');
      setSelectedSeriesClass('');
      return;
    }
    const bundle =
      seasonSeriesStandings.find((b) => b.seriesName === selectedSeriesName) ??
      seasonSeriesStandings[0];
    if (bundle.seriesName !== selectedSeriesName) {
      setSelectedSeriesName(bundle.seriesName);
    }
    if (!bundle.classes.some((c) => c.className === selectedSeriesClass)) {
      setSelectedSeriesClass(bundle.classes[0]?.className ?? '');
    }
  }, [seasonSeriesStandings, selectedSeriesName, selectedSeriesClass]);

  const effectiveClubSettings = useMemo(() => {
    const settings = raceData?.clubSettings ?? seasonClubSettings;
    return firestoreBranding ? { ...settings, ...firestoreBranding } : settings;
  }, [firestoreBranding, raceData?.clubSettings, seasonClubSettings]);
  const [logoBroken, setLogoBroken] = useState<boolean>(false);

  useEffect(() => {
    setLogoBroken(false);
  }, [effectiveClubSettings?.logoDataUrl]);

  useEffect(() => {
    applyClubThemeToDocument(effectiveClubSettings, darkMode);
  }, [effectiveClubSettings, darkMode]);

  const uniqueClubs = useMemo(() => {
    if (!raceData) return [];
    const set = new Set<string>();
    for (const c of raceData.competitors) {
      if (c.club.trim()) set.add(c.club.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'sv'));
  }, [raceData]);

  const filteredCompetitors = useMemo(() => {
    if (!raceData) return [];
    return selectedClubName
      ? effectiveCompetitors.filter(
          (competitor) => competitor.club.trim() === selectedClubName
        )
      : effectiveCompetitors;
  }, [effectiveCompetitors, raceData, selectedClubName]);

  const clubFilterTabs = selectedClubTabs.length > 0 && (
    <div
      className="flex flex-wrap items-center gap-1"
      role="tablist"
      aria-label="Valda klubbar"
    >
      {selectedClubTabs.map((clubName) => {
        const isSelected = selectedClubName === clubName;
        return (
          <div
            key={clubName}
            className={`inline-flex items-center rounded-md border text-xs ${
              isSelected
                ? 'border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'
                : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => activateClubTab(clubName)}
              className="px-2 py-1 font-medium whitespace-nowrap"
            >
              {clubName}
            </button>
            <button
              type="button"
              aria-label={`Stäng klubbfliken ${clubName}`}
              title={`Stäng ${clubName}`}
              onClick={() => closeClubTab(clubName)}
              className="mr-1 rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );

  // ============================================================================
  // VIEW A: SEASON OVERVIEW (/publik)
  // ============================================================================
  if (!isRacePage) {
    const liveList = displayCompetitionsList.filter((c) => c.status === 'LIVE');
    const upcomingList = displayCompetitionsList.filter((c) => c.status === 'UPCOMING');
    const completedList = displayCompetitionsList.filter((c) => c.status === 'COMPLETED');

    const activeSeriesBundle =
      seasonSeriesStandings.find((b) => b.seriesName === selectedSeriesName) ??
      seasonSeriesStandings[0] ??
      null;
    const activeSeriesClassGroup =
      activeSeriesBundle?.classes.find((c) => c.className === selectedSeriesClass) ??
      activeSeriesBundle?.classes[0] ??
      null;

    const renderGroup = (title: string, items: CompetitionSummary[]) => {
      if (items.length === 0) return null;
      return (
        <section className="space-y-1.5">
          <h2 className="text-xs font-semibold club-muted text-slate-600 dark:text-slate-400 px-0.5">
            {title} ({items.length})
          </h2>
          <div className="club-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200/80 dark:divide-slate-800/80 overflow-hidden">
            {items.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onNavigatePublicUrl(ev.id, null, activeTab)}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
              >
                <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-sm font-display font-bold truncate">
                    {ev.name}
                  </span>
                  <span className="text-xs club-muted text-slate-500 dark:text-slate-400 truncate">
                    <span className="font-mono tabular-nums">
                      {ev.date}
                      {ev.status !== 'COMPLETED' ? ` kl. ${ev.zeroTimeStr.slice(0, 5)}` : ''}
                    </span>
                    {ev.seriesName ? ` · ${ev.seriesName}` : ''}
                    {ev.arenaInfo ? ` · ${ev.arenaInfo}` : ''}
                  </span>
                </div>

                <div className="shrink-0 flex items-center text-xs font-mono tabular-nums club-muted text-slate-600 dark:text-slate-400">
                  <span>
                    {ev.finishedCount}/{ev.competitorCount} i mål
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      );
    };

    return (
      <div className="min-h-screen flex flex-col club-canvas bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-clip">
        <header className="min-h-12 py-1.5 px-3 sm:px-6 lg:px-8 club-surface bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {effectiveClubSettings?.logoDataUrl && !logoBroken && (
              <img
                src={effectiveClubSettings.logoDataUrl}
                alt={`${effectiveClubSettings.clubName || 'Klubb'} logotyp`}
                referrerPolicy="no-referrer"
                onError={() => setLogoBroken(true)}
                className="h-7 w-auto max-w-[96px] sm:max-w-[130px] object-contain shrink-0"
              />
            )}
            <span className="text-sm sm:text-base font-display font-bold truncate">
              {effectiveClubSettings?.portalTitle?.trim() || 'LIVE-Appen'}
            </span>
            <span className="text-xs club-muted text-slate-500 dark:text-slate-400 hidden md:inline truncate">
              Liveresultat & sträcktider
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
              aria-label="Växla tema"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={switchToSecretariat}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span>Sekretariat</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full p-2 sm:p-3.5 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-lg sm:text-xl font-display font-bold">
              {seasonClubSettings?.clubName
                ? `${seasonClubSettings.clubName} — Tävlingar & Träningar`
                : 'Tävlingar & Klubbarrangemang'}
            </h1>
            <p className="text-xs club-muted text-slate-500 dark:text-slate-400">
              Välj tävling för liveresultat och sträcktider.
            </p>
          </div>

          {!loading && competitionsList.length === 0 ? (
            <section className="p-5 club-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-center space-y-1">
              <h2 className="text-sm font-semibold">
                Inga publicerade tävlingar just nu
              </h2>
              <p className="text-xs club-muted text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Nya tävlingar och klubbträningar visas här så snart sekretariatet har lagt upp dem.
              </p>
            </section>
          ) : (
            <div className="space-y-3.5">
              {renderGroup('Pågår nu', liveList)}
              {renderGroup('Kommande tävlingar & träningar', upcomingList)}
              {renderGroup('Avslutade tävlingar', completedList)}
            </div>
          )}

          {/* Public Multi-Stage Club Series Leaderboard */}
          {activeSeriesBundle && activeSeriesBundle.classes.length > 0 && (
            <section className="club-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h2 className="text-sm font-display font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>{activeSeriesBundle.seriesName}</span>
                  </h2>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Poängskala 25-20-16-13...
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {seasonSeriesStandings.length > 1 && (
                    <select
                      value={activeSeriesBundle.seriesName}
                      onChange={(e) => setSelectedSeriesName(e.target.value)}
                      className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                    >
                      {seasonSeriesStandings.map((b) => (
                        <option key={b.seriesName} value={b.seriesName}>
                          {b.seriesName}
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {activeSeriesBundle.classes.map((c) => (
                      <button
                        key={c.className}
                        type="button"
                        onClick={() => setSelectedSeriesClass(c.className)}
                        className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                          activeSeriesClassGroup?.className === c.className
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {c.className}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {activeSeriesClassGroup && (
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-1.5 pl-3.5 pr-1.5 w-10">#</th>
                        <th className="py-1.5 px-2">Löpare · Klubb</th>
                        {activeSeriesBundle.stages.map((st, idx) => (
                          <th
                            key={st.eventId}
                            title={`${st.name} (${st.date})`}
                            className="hidden sm:table-cell py-1.5 px-2 text-right font-mono whitespace-nowrap"
                          >
                            E{idx + 1}
                          </th>
                        ))}
                        <th className="py-1.5 pl-2 pr-3.5 text-right">Totalt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {activeSeriesClassGroup.rows.map((row, idx) => (
                        <tr
                          key={row.runnerKey}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-1.5 pl-3.5 pr-1.5 font-mono tabular-nums text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2 min-w-0">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {row.fullName}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {' · '}
                              {row.club}
                            </span>
                          </td>
                          {activeSeriesBundle.stages.map((st) => {
                            const pts = row.stagePoints[st.eventId];
                            return (
                              <td
                                key={st.eventId}
                                className="hidden sm:table-cell py-1.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap"
                              >
                                {pts !== undefined ? `${pts}` : '—'}
                              </td>
                            );
                          })}
                          <td className="py-1.5 pl-2 pr-3.5 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {row.totalPoints} p
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </main>

        <footer className="mt-4 club-surface bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
          <div className="w-full px-2 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs club-muted text-slate-500 dark:text-slate-400">
              {effectiveClubSettings?.portalTitle?.trim() || 'LIVE-Appen'} · Orienteringsresultat i realtid
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <PWAInstallButton />
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // ============================================================================
  // VIEW B: PUBLIC RACE PAGE (/t/{shortCode})
  // ============================================================================
  return (
    <div className="min-h-screen flex flex-col club-canvas bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-clip">
      {/* Top Spectator Header */}
      <header className="club-surface bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="min-h-12 py-1.5 px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {effectiveClubSettings?.logoDataUrl && !logoBroken && (
              <img
                src={effectiveClubSettings.logoDataUrl}
                alt={`${effectiveClubSettings.clubName || 'Klubb'} logotyp`}
                referrerPolicy="no-referrer"
                onError={() => setLogoBroken(true)}
                className="h-6 w-auto max-w-[84px] sm:max-w-[100px] object-contain shrink-0"
              />
            )}
            <button
              type="button"
              onClick={() => onNavigatePublicUrl(null)}
              className="inline-flex items-center gap-1 text-xs font-medium club-muted text-slate-700 dark:text-slate-300 hover:underline whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Alla</span>
            </button>
            <span className="text-slate-300 dark:text-slate-700 shrink-0" aria-hidden="true">
              /
            </span>
            <h1 className="text-sm sm:text-base font-display font-bold truncate">
              {raceData?.competition.name ?? 'Laddar tävling...'}
            </h1>
            {raceData && (
              <div className="hidden lg:flex items-center gap-1.5 text-xs club-muted text-slate-500 dark:text-slate-400 min-w-0 truncate">
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0">
                  <Calendar className="w-3 h-3 shrink-0" />
                  {raceData.competition.date}
                </span>
                {raceData.competition.seriesName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{raceData.competition.seriesName}</span>
                  </>
                )}
                {raceData.competition.arenaInfo && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 club-accent-text shrink-0" />
                      <span className="truncate">{raceData.competition.arenaInfo}</span>
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors shrink-0"
              aria-label="Växla tema"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={switchToSecretariat}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span>Sekretariat</span>
            </button>
          </div>
        </div>

        {raceData && (
          <div className="lg:hidden px-3 sm:px-6 pb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs club-muted text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Calendar className="w-3 h-3 shrink-0" />
              {raceData.competition.date}
            </span>
            {raceData.competition.seriesName && (
              <>
                <span aria-hidden="true">·</span>
                <span>{raceData.competition.seriesName}</span>
              </>
            )}
            {raceData.competition.arenaInfo && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 club-accent-text shrink-0" />
                  <span>{raceData.competition.arenaInfo}</span>
                </span>
              </>
            )}
          </div>
        )}

        {/* Navigation Tabs */}
        {raceData && (
          <div className="w-full px-2 sm:px-4 flex flex-wrap items-center gap-x-1 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setActiveTab('RESULTS');
                onSelectPublicTab('RESULTS');
              }}
              className={`px-2.5 sm:px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'RESULTS'
                  ? 'club-accent-tab-active'
                  : 'border-transparent club-muted text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Resultat & Sträcktider
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('STARTLIST');
                onSelectPublicTab('STARTLIST');
              }}
              className={`px-2.5 sm:px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'STARTLIST'
                  ? 'club-accent-tab-active'
                  : 'border-transparent club-muted text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Startlista ({raceData.competitors.length})
            </button>

          </div>
        )}
      </header>

      <main className="flex-1 w-full p-1.5 sm:p-2.5 space-y-2.5">
        {loading && !raceData ? (
          <div className="p-6 text-center text-xs text-slate-500">Hämtar tävlingsdata...</div>
        ) : error && !raceData ? (
          <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-red-600">
            {error}
          </div>
        ) : (
          raceData && (
            <>
              {/* Emergency Broken Control Notice for Spectators */}
              {raceData.emergency.brokenControls.length > 0 && (
                <div className="px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-lg text-xs text-amber-800 dark:text-amber-300">
                  <strong>Tävlingsinfo:</strong> Kontroll{' '}
                  {raceData.emergency.brokenControls.map((c) => `(${c})`).join(', ')} är ur
                  funktion och har undantagits.
                </div>
              )}

              {activeTab === 'STARTLIST' && selectedClubName && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Klubb-startlista: {selectedClubName}
                    </h2>
                    <button
                      type="button"
                      onClick={clearClubTabs}
                      className="text-xs font-semibold text-blue-700 underline decoration-dotted underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
                    >
                      Visa alla klubbar
                    </button>
                  </div>
                )}

              {/* Results Grouping Bar */}
              {activeTab === 'RESULTS' && (
                <div className="flex items-center justify-between gap-2">
                  {resultsGrouping === 'CLASS' &&
                    raceData.competition.format !== 'ROGAINING' &&
                    (selectedClassId === 'ALL'
                      ? raceData.classes.some(
                          (compClass) => compClass.classFormat !== 'ROGAINING'
                        )
                      : raceData.classes.some(
                          (compClass) =>
                            compClass.id === selectedClassId &&
                            compClass.classFormat !== 'ROGAINING'
                        )) && (
                    <div
                      className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit"
                      role="tablist"
                      aria-label="Resultatvy"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={!detailedResultsView}
                        onClick={() => setDetailedResultsView(false)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          !detailedResultsView
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Förenklad vy
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={detailedResultsView}
                        onClick={() => setDetailedResultsView(true)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          detailedResultsView
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Sträcka & bom
                      </button>
                    </div>
                  )}
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setResultsGrouping('CLASS');
                      }}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors ${
                        resultsGrouping === 'CLASS'
                          ? 'bg-white dark:bg-slate-950 font-medium text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Per klass
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResultsGrouping('CLUB');
                        setDetailedResultsView(false);
                      }}
                      className={`px-2.5 py-1 rounded whitespace-nowrap shrink-0 transition-colors ${
                        resultsGrouping === 'CLUB'
                          ? 'bg-white dark:bg-slate-950 font-medium text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Per klubb
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 1: RESULTS & SPLITS */}
              {activeTab === 'RESULTS' &&
                (resultsGrouping === 'CLASS' ? (
                  <SplitsAnalysisTable
                    classes={
                      selectedClubName
                        ? raceData.classes.filter((cls) =>
                            filteredCompetitors.some((competitor) => competitor.classId === cls.id)
                          )
                        : raceData.classes
                    }
                    classFilterOptions={raceData.classes}
                    courses={raceData.courses}
                    competitors={filteredCompetitors}
                    competitionDate={raceData.competition.date}
                    competitionFormat={raceData.competition.format}
                    rogainingMaxTimeSec={raceData.competition.rogainingMaxTimeSec}
                    radioControls={raceData.radioControls}
                    selectedClassId={selectedClassId}
                    detailedView={detailedResultsView}
                    onDetailedViewChange={setDetailedResultsView}
                    showViewModeControls={false}
                    onSelectClassId={(id) => {
                      setSelectedClassId(id);
                      setSelectedClubName(null);
                      const selectedClass = raceData.classes.find(
                        (cls) => cls.id === id
                      );
                      const currentCompetitionId =
                        raceData.competition.id || competitionId || shortCode;
                      if (!currentCompetitionId) return;
                      onNavigatePublicUrl(
                        currentCompetitionId,
                        selectedClass
                          ? selectedClass.name || selectedClass.id
                          : null,
                        activeTab
                      );
                    }}
                    classFilterExtra={
                      resultsGrouping === 'CLASS' ? clubFilterTabs : undefined
                    }
                    onSelectClub={addClubTab}
                    liveUpdates
                    liveUpdateScope={raceData.competition.id}
                  />
                ) : (
                  <div className="space-y-2.5">
                    {uniqueClubs.map((clubName) => {
                      const clubRunners = filteredCompetitors.filter(
                        (c) => c.club.trim() === clubName
                      );
                      if (clubRunners.length === 0) return null;
                      return (
                        <section
                          key={clubName}
                          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                        >
                          <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-950/40">
                            <h3 className="text-xs font-semibold">
                              <button
                                type="button"
                                onClick={() => selectClub(clubName)}
                                className="text-left text-blue-700 underline decoration-dotted underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100"
                              >
                                {clubName}
                              </button>
                            </h3>
                            <span className="text-[11px] font-mono tabular-nums text-slate-500">
                              {clubRunners.length} delt.
                            </span>
                          </div>
                          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                            {clubRunners.map((r) => {
                              const cls = raceData.classes.find((c) => c.id === r.classId);
                              const isExpanded = inspectedRunner?.id === r.id;
                              const isRogaining =
                                raceData.competition.format === 'ROGAINING' ||
                                cls?.classFormat === 'ROGAINING';
                              return (
                                <div key={r.id}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedRunner((prev) =>
                                        prev?.id === r.id ? null : r
                                      )
                                    }
                                    className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 text-xs"
                                  >
                                    <div className="min-w-0 truncate">
                                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                                        {r.fullName}
                                      </span>
                                      <span className="text-slate-500 ml-1.5">
                                        {cls?.name ?? '-'} · #{r.bib}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                                      {isRogaining &&
                                        r.validation?.rogainingPoints !== undefined && (
                                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                            {r.validation.rogainingPoints} p
                                          </span>
                                        )}
                                      {isRogaining &&
                                        (r.validation?.rogainingOvertimePenalty ?? 0) > 0 && (
                                          <span className="text-red-600 dark:text-red-400">
                                            −{r.validation?.rogainingOvertimePenalty} p
                                          </span>
                                        )}
                                      <span className="font-semibold">
                                        {(() => {
                                          const timeLabel = getResultListTimeLabel(
                                            r.effectiveStatus,
                                            r.runningTimeSec
                                          );
                                          if (timeLabel === null) return null;
                                          return typeof timeLabel === 'number'
                                            ? formatDurationMmSs(timeLabel)
                                            : timeLabel;
                                        })()}
                                      </span>
                                      <RunnerStatusIndicator
                                        status={r.effectiveStatus}
                                        compact
                                      />
                                    </div>
                                  </button>
                                  {isExpanded && (
                                    <div className="p-2.5 sm:p-3 bg-slate-50/70 dark:bg-slate-950/50 border-t border-slate-200/80 dark:border-slate-800/80">
                                      <RunnerSplitCardModal
                                        runner={r}
                                        compClass={cls ?? null}
                                        course={
                                          raceData.courses.find(
                                            (crs) =>
                                              crs.id ===
                                              (r.validation?.matchedCourseId ?? cls?.courseId)
                                          ) ?? null
                                        }
                                        classCompetitors={effectiveCompetitors.filter(
                                          (c) => c.classId === r.classId
                                        )}
                                        competitionFormat={raceData.competition.format}
                                        rogainingMaxTimeSec={raceData.competition.rogainingMaxTimeSec}
                                        showSiNumber={false}
                                        onClose={() => setInspectedRunner(null)}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                ))}

              {/* TAB 2: START LIST */}
              {activeTab === 'STARTLIST' && (
                <div className="space-y-2 w-full">
                  {raceData.classes.map((cls) => {
                    const inCls = filteredCompetitors
                      .filter((c) => c.classId === cls.id)
                      .sort(
                        (a, b) =>
                          (a.allocatedStartSec ?? 999999) - (b.allocatedStartSec ?? 999999)
                      );
                    if (selectedClubName && inCls.length === 0) return null;
                    return (
                      <section
                        key={cls.id}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                      >
                        <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-950/40">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">{cls.name}</h3>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            {inCls.length} anmälda
                          </span>
                        </div>
                        {inCls.length === 0 ? (
                          <div className="p-3 text-center text-xs text-slate-400">
                            Inga löpare anmälda i {cls.name}.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/30">
                                  <th className="py-2 pl-3 pr-2 w-16 font-mono">Nr-lapp</th>
                                  <th className="py-2 px-2.5">Namn / Klubb</th>
                                  <th className="py-2 pl-2.5 pr-3 text-right font-mono w-24">Starttid</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                {inCls.map((r) => {
                                  const startClock =
                                    r.allocatedStartSec !== null
                                      ? formatSecondsAsClock(r.allocatedStartSec)
                                      : 'Fri';
                                  return (
                                    <tr
                                      key={r.id}
                                      className="odd:bg-white even:bg-slate-100 hover:bg-slate-200/80 dark:odd:bg-slate-900 dark:even:bg-slate-800 dark:hover:bg-slate-700/70"
                                    >
                                      <td className="py-1.5 pl-3 pr-2 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                        {r.bib ?? '—'}
                                      </td>
                                      <td className="py-1.5 px-2.5">
                                        <div className="font-medium text-slate-900 dark:text-slate-100">
                                          {r.fullName}
                                        </div>
                                        {r.club.trim() ? (
                                          <button
                                            type="button"
                                            onClick={() => selectClub(r.club.trim())}
                                            className="block text-[11px] text-blue-700 underline decoration-dotted underline-offset-2 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100 text-left"
                                          >
                                            {r.club}
                                          </button>
                                        ) : (
                                          <span className="block text-[11px] text-slate-400">
                                            Klubblös
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-1.5 pl-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                        {startClock}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}

            </>
          )
        )}
      </main>

      {/* Bottom Action & Share Footer */}
      <footer className="mt-6 club-surface bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
        <div className="w-full px-2 sm:px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <PWAInstallButton />
            </div>

            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {effectiveClubSettings?.portalTitle?.trim() || effectiveClubSettings?.clubName || 'LIVE-Appen'}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
