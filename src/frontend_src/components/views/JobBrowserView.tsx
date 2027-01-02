// src/frontend_src/components/views/JobBrowserView.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ViewModeProps } from './types';
import type {
  ApplicationProgrammingInterfaceOrganization,
  Character,
  InteractionData,
  TextMessage,
  tristateInteger,
  JobApiSource,
  JobItem,
  JobScheduleType,
  JobSearchProvider,
  JobSeniorityLevel,
  JobTab,
  JobTenureType,
  WorkArrangement,
} from '../../types';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useRuntimeStore } from '../../hooks/useRuntimeStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useToast } from '../../contexts/ToastContext';
import { chatSessionCoordinator } from '../../services/ChatSessionCoordinator';
import {
  getLocationImageUrl,
  saveRawInteractionData,
} from '../../storages/serverStorage';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    getCharacterTimelineInstances,
} from '../../utilities/timelineLogic';
import {
  getCurrentLocation,
  getCurrentLocationId,
} from '../../utilities/locationLogic';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { useCompiledMessageText } from '../../hooks/useMessageDisplay';
import { compileMessageDisplayText } from '../../utilities/textDisplayCompiler';
import { formatDisplayMessageText } from '../../utilities/textDisplayFormatter';
import {
  base64ToUint8Array,
  deleteFileInHistories,
  getActiveFiles,
  getFileBaseName,
  getFileFullPath,
  getNextFileIndexKey,
  isBinaryDocumentEntry,
  isImageFileEntry,
  parseAttachmentDataUrl,
  readFileContentSafe,
  sliceFileHistoriesUpToTimestamp,
  upsertFileInHistories,
} from '../../utilities/fileHistoryLogic';
import {
  COMPETENCY_CATEGORY_META,
  COMPETENCY_CATEGORY_ORDER,
  type CategorizedCompetencies,
  type CompetencyCategory,
  getCompetencyCategoryByLabel,
} from '../../dictionaries/jobCompetencyTaxonomy';
import {
  BACKGROUND_CHECK_DEFINITIONS,
  INTERVIEW_FOCUS_MODES,
  type InterviewFocusModeId,
} from '../../dictionaries/jobParsingPatterns';
import {
    JOB_SEARCH_COUNTRIES,
    JOB_SEARCH_PROVIDERS,
    JOB_SEARCH_RADIUS_KM_OPTIONS,
    type ComputedJobMatch,
    type PersistedJobCampaignData,
    analyzeJob,
    computeJobMatch,
    computeMarketSkillOverlap,
    extractCompetenciesFromText,
    extractRadiusKmFromQueryText,
    extractReadableTextFromResumeFile,
    extractReadableTextFromStoredResume,
    findCandidateResumeFiles,
    loadPersistedJobCampaign,
    openExternalJobUrl,
    readEquippedResumeText,
    resolveJobApiSourceMetadata,
    savePersistedJobCampaignToHistories,
} from '../../utilities/jobBrowserLogic';
import { FileDropArea, type AcceptedFileCategory } from '../FileDropArea';
import {
    JOB_CAMPAIGN_STORAGE_PATH,
    formatCompensationAndWorkBadge,
    formatRadiusKmBadge,
    getJobFingerprint,
    normalizeRadiusKm,
} from '../../utilities/jobParsingLogic';

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

type ActiveOverlayModal =
  | 'guide'
  | 'briefing'
  | 'advanced-search'
  | 'resume'
  | 'overlap'
  | 'mock'
  | 'recruiter-select'
  | null;

const RESUME_ACCEPTED_FILE_CATEGORIES: AcceptedFileCategory[] = ['text', 'code', 'document', 'image'];
const NEW_RESUME_SELECT_VALUE = '__new_resume__';
const CUSTOM_RADIUS_SELECT_VALUE = '__custom_radius_km__';

const ALL_JOB_API_SOURCES: ReadonlyArray<{
  organization: ApplicationProgrammingInterfaceOrganization;
  api: JobApiSource;
}> = [
  { organization: 'OpenWeb Ninja', api: 'JSearch' },
  { organization: 'SerpApi', api: 'Google Jobs' },
  { organization: 'SerpApi', api: 'LinkedIn Jobs' },
  { organization: 'SerpApi', api: 'Indeed Jobs' },
  { organization: 'SerpApi', api: 'Glassdoor Jobs' },
];

function isCharacterIdentityRevealed(
  character: Character,
  resolvedDisplayName: string,
  forceNameReveal?: boolean,
): boolean {
  if (forceNameReveal) return true;
  const normalizedDisplay = resolvedDisplayName.trim().toLowerCase();
  if (!normalizedDisplay) return false;
  const candidates = [character.name, ...(character.aliases ?? [])]
    .map(v => v?.trim().toLowerCase())
    .filter((v): v is string => Boolean(v));
  return candidates.some(
    c => normalizedDisplay === c || normalizedDisplay.startsWith(`${c} (`),
  );
}

const PdfResumePreview = React.memo(function PdfResumePreview({
  dataUrl,
  fileName,
}: {
  dataUrl: string;
  fileName: string;
}) {
  const pagesHostRef = useRef<HTMLDivElement | null>(null);
  const [pageCount, setPageCount] = useState<number>(0);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const container = pagesHostRef.current;
    if (!container || !dataUrl) return;

    let cancelled = false;
    let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
    const activeRenderTasks: Array<{ cancel: () => void }> = [];

    const parsed = parseAttachmentDataUrl(dataUrl, fileName);
    if (!parsed?.base64Data) {
      setRenderError('Could not decode PDF data.');
      return;
    }
    const pdfBytes = base64ToUint8Array(parsed.base64Data);
    if (pdfBytes.length === 0) {
      setRenderError('PDF file is empty.');
      return;
    }

    container.innerHTML = '';
    setIsRendering(true);
    setRenderError(null);
    setPageCount(0);

    const loadingTask = pdfjsLib.getDocument({ data: pdfBytes.slice() });
    loadingTask.promise
      .then(async doc => {
        if (cancelled) {
          await doc.destroy().catch((error) => console.debug('[JobBrowserView] Failed to destroy PDF document:', error));
          return;
        }
        pdfDoc = doc;
        setPageCount(doc.numPages);

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const containerWidth = Math.max(320, (container.clientWidth || 640) - 24);

        for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
          if (cancelled) break;
          const page = await doc.getPage(pageNum);
          if (cancelled) break;

          const baseViewport = page.getViewport({ scale: 1 });
          const cssScale = Math.min(1.6, containerWidth / Math.max(1, baseViewport.width));
          const viewport = page.getViewport({ scale: cssScale * dpr });

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
          canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
          canvas.style.maxWidth = '100%';
          canvas.style.borderRadius = '6px';
          canvas.style.boxShadow = '0 2px 10px rgba(0, 0, 0, 0.35)';
          canvas.style.background = '#ffffff';
          canvas.style.display = 'block';

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          container.appendChild(canvas);
          const renderTask = page.render({
            canvas,
            canvasContext: ctx,
            viewport,
          });
          activeRenderTasks.push(renderTask);
          await renderTask.promise;
        }
        if (!cancelled) setIsRendering(false);
      })
      .catch(err => {
        if (cancelled) return;
        if ((err as Error)?.name === 'RenderingCancelledException') return;
        setRenderError((err as Error)?.message || 'Failed to render PDF preview.');
        setIsRendering(false);
      });

    return () => {
      cancelled = true;
      for (const task of activeRenderTasks) {
        try {
          task.cancel();
        } catch (error) {
          // Ignore cancel race
          console.debug('[JobBrowserView] Failed to cancel PDF render task:', error);
        }
      }
      void loadingTask.destroy().catch((error) => console.debug('[JobBrowserView] Failed to destroy PDF loading task:', error));
      if (pdfDoc) {
        void pdfDoc.destroy().catch((error) => console.debug('[JobBrowserView] Failed to destroy PDF document:', error));
      }
    };
  }, [dataUrl, fileName]);

  return (
    <div className="jb-briefing-section">
      <span className="jb-section-title">
        📄 PDF Preview — {fileName}
        {pageCount > 0 ? ` (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})` : ''}
        {isRendering ? ' • Rendering…' : ''}
      </span>
      {renderError ? (
        <p className="jb-muted-hint">Could not render PDF preview: {renderError}</p>
      ) : (
        <div
          ref={pagesHostRef}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
            maxHeight: '460px',
            overflowY: 'auto',
            padding: '12px',
            borderRadius: '8px',
            background: 'rgba(15, 23, 42, 0.55)',
            border: '1px solid rgba(148, 163, 184, 0.2)',
          }}
        />
      )}
    </div>
  );
});

function formatWorkArrangementBadge(arrangement: WorkArrangement): string {
  if (arrangement === 'remote') return '🌐 Remote';
  if (arrangement === 'hybrid') return '🔄 Hybrid';
  return '🏢 On-Site';
}

function formatTenureBadge(tenure: JobTenureType): string {
  return tenure === 'contract' ? '📜 Contract' : '🛡️ Permanent';
}

function formatScheduleBadge(schedule: JobScheduleType): string {
  return schedule === 'part-time' ? '⏳ Part-Time' : '⏱️ Full-Time';
}

function formatSeniorityBadge(level: JobSeniorityLevel): string {
  if (level === 'junior') return '🌱 Junior';
  if (level === 'senior') return '👑 Senior';
  return '⚡ Mid';
}

function formatWorkExperienceBadge(years: number, months: number): string {
  const safeYears = Number.isFinite(years) && years > 0 ? Math.floor(years) : 0;
  const safeMonths = Number.isFinite(months) && months > 0 ? Math.floor(months) : 0;
  const parts: string[] = [];
  if (safeYears > 0) parts.push(`${safeYears} ${safeYears === 1 ? 'Year' : 'Years'}`);
  if (safeMonths > 0) parts.push(`${safeMonths} ${safeMonths === 1 ? 'Month' : 'Months'}`);
  if (parts.length === 0) return '🧭 0 Years 0 Months Experience';
  return `🧭 ${parts.join(' ')} Experience`;
}

function formatTristateStatusLabel(val: tristateInteger): string {
  if (val === 1) return 'Present';
  if (val === -1) return 'Not-Present';
  return 'Unknown';
}

function formatJobStatusBadge(status: JobTab): string {
  if (status === 'applied') return '🏆 Applied';
  if (status === 'suggested') return '⭐ Suggested';
  return '🔍 Scouted';
}

function formatCategorizedPromptSummary(competencies: CategorizedCompetencies): string {
  const chunks: string[] = [];
  for (const cat of COMPETENCY_CATEGORY_ORDER) {
    const list = competencies[cat];
    if (list.length > 0) {
      const formattedItems = list.map(item =>
        item.requirement === 'preferred' ? `${item.label} (Preferred)` : item.label,
      );
      chunks.push(`${COMPETENCY_CATEGORY_META[cat].shortLabel}: ${formattedItems.join(', ')}`);
    }
  }
  return chunks.join(' | ');
}

function formatCategorizedCountBreakdown(competencies: CategorizedCompetencies): string {
  const parts: string[] = [];
  for (const cat of COMPETENCY_CATEGORY_ORDER) {
    const len = competencies[cat].length;
    if (len > 0) parts.push(`${len} ${COMPETENCY_CATEGORY_META[cat].shortLabel}`);
  }
  return parts.join(', ');
}

function buildUniqueResumePath(desiredPath: string, existingPaths: Set<string>): string {
  const trimmed = desiredPath.trim() || 'Resume.md';
  if (!existingPaths.has(trimmed.toLowerCase())) return trimmed;
  const dotIdx = trimmed.lastIndexOf('.');
  const base = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  const ext = dotIdx > 0 ? trimmed.slice(dotIdx) : '';
  let counter = 2;
  while (existingPaths.has(`${base} (${counter})${ext}`.toLowerCase())) counter++;
  return `${base} (${counter})${ext}`;
}

export const JobBrowserView = React.memo(function JobBrowserView(props: ViewModeProps) {
  const {
    locationBackgroundUrl,
    displayMessages,
    portraitUrlCache,
    displayNameCache,
    focusedMessageId,
    setFocusedMessageId,
    onAvatarClick,
    onRegenerateFromMessage,
    onPlayVoice,
    onNavigateToBranchSource,
    parentInteractionDataName,
    onMassDeleteConfirm,
    canDelete,
    pendingFiles = [],
    setPendingFiles,
  } = props;

  const { addToast } = useToast();
  const interactionData = useRuntimeStore(s => s.interactionData);
  const setInteractionData = useRuntimeStore(s => s.setInteractionData);
  const localProtagonist = useRuntimeStore(s => s.localProtagonist);
  const deleteMessage = useRuntimeStore(s => s.deleteMessage);
  const branchChat = useRuntimeStore(s => s.branchChat);
  const cloneChat = useRuntimeStore(s => s.cloneChat);
  const selectedApiKeyContainer = useRuntimeStore(
    s => s.selectedApplicationProgrammingInterfaceKeyContainer,
  );
  const selectedApiKeyContainerId = useRuntimeStore(
    s => s.selectedApplicationProgrammingInterfaceKeyContainerId,
  );

  const massDeleteId = useUIStore(s => s.massDeleteId);
  const setMassDeleteId = useUIStore(s => s.setMassDeleteId);

  const modals = useRuntimeStore(s => s.modals);
  const entityModals = useRuntimeStore(s => s.entityModals);
  const allApiKeyContainers = useRuntimeStore(
    s => s.allApplicationProgrammingInterfaceKeyContainers,
  );

  const isLoading = useGenerationStore(s => s.isLoading);
  const isTurnActive = useGenerationStore(s => s.isTurnActive);
  const isBusy = isLoading || isTurnActive;
  const isNarrating = useGenerationStore(s => s.isNarrating);
  const streamingCharacter = useGenerationStore(s => s.streamingCharacter);

  // ── Active API Key Container Resolution ────────────────────────────
  const activeApiKeyContainer = useMemo(() => {
    if (selectedApiKeyContainer) return selectedApiKeyContainer;
    if (!selectedApiKeyContainerId) return null;
    return allApiKeyContainers.find(c => c.id === selectedApiKeyContainerId) ?? null;
  }, [selectedApiKeyContainer, selectedApiKeyContainerId, allApiKeyContainers]);

  const configuredApiProviders = useMemo<JobApiSource[]>(() => {
    if (!activeApiKeyContainer) return [];
    return ALL_JOB_API_SOURCES.filter(({ organization, api }) => {
      const orgEntries =
        activeApiKeyContainer.applicationProgrammingInterfaceKeys?.[organization];
      return (
        Array.isArray(orgEntries) &&
        orgEntries.some(
          entry =>
            entry.applicationProgrammingInterface === api &&
            Boolean(entry.key?.trim()),
        )
      );
    }).map(entry => entry.api);
  }, [activeApiKeyContainer]);

  // ── Protagonist Resolution (needed before Navigation Index filtering) ─
  const protagonistChar = useMemo(() => {
    if (!interactionData) return localProtagonist;
    if (localProtagonist) {
      return interactionData.participants.find(p => p.id === localProtagonist.id) || localProtagonist;
    }
    const firstProtagId = interactionData.protagonistIds?.[0];
    if (!firstProtagId) return null;
    return interactionData.participants.find(p => p.id === firstProtagId) || null;
  }, [interactionData, localProtagonist]);

  const protagonistId = protagonistChar?.id ?? interactionData?.protagonistIds?.[0] ?? null;

  // ── Timeline Snapshot Playhead Resolution (Matches CodeEditorView) ──
  const prevMsgCountRef = useRef(displayMessages.length);
  useEffect(() => {
    if (displayMessages.length > prevMsgCountRef.current && focusedMessageId) {
      setFocusedMessageId(null);
    }
    prevMsgCountRef.current = displayMessages.length;
  }, [displayMessages.length, focusedMessageId, setFocusedMessageId]);

  const navigableMessages = useMemo(() => {
    if (!protagonistId) return displayMessages;
    return displayMessages.filter(m => {
      const char = (m as TextMessage).character;
      return !char || char.id !== protagonistId;
    });
  }, [displayMessages, protagonistId]);

  const navViewIndex = useMemo(() => {
    if (!focusedMessageId || navigableMessages.length === 0) return null;
    const exactIdx = navigableMessages.findIndex(m => m.id === focusedMessageId);
    if (exactIdx !== -1) return exactIdx;

    const rawIdx = displayMessages.findIndex(m => m.id === focusedMessageId);
    if (rawIdx === -1) return null;
    for (let i = rawIdx; i >= 0; i--) {
      const priorNavIdx = navigableMessages.findIndex(nm => nm.id === displayMessages[i].id);
      if (priorNavIdx !== -1) return priorNavIdx;
    }
    return 0;
  }, [focusedMessageId, navigableMessages, displayMessages]);

  const currentNavIndex =
    navViewIndex !== null ? navViewIndex : Math.max(0, navigableMessages.length - 1);
  const displayedMessage =
    navigableMessages[currentNavIndex] ??
    displayMessages[displayMessages.length - 1] ??
    null;
  const isViewingPastSnapshot =
    navViewIndex !== null && navViewIndex < navigableMessages.length - 1;

  const currentDisplayIndex = useMemo(() => {
    if (!isViewingPastSnapshot) {
      return Math.max(0, displayMessages.length - 1);
    }
    if (!displayedMessage) return Math.max(0, displayMessages.length - 1);
    const idx = displayMessages.findIndex(m => m.id === displayedMessage.id);
    return idx !== -1 ? idx : Math.max(0, displayMessages.length - 1);
  }, [isViewingPastSnapshot, displayedMessage, displayMessages]);

  const nameLookupIndex =
    !isViewingPastSnapshot && isLoading ? displayMessages.length : currentDisplayIndex;

  const snapshotCutoffTimestamp = isViewingPastSnapshot
    ? displayedMessage?.firstCreatedTimestamp
    : undefined;

  const snapshotInteractionData = useMemo(() => {
    if (!interactionData || snapshotCutoffTimestamp === undefined || !interactionData.fileHistories) {
      return interactionData;
    }
    return {
      ...interactionData,
      fileHistories: sliceFileHistoriesUpToTimestamp(
        interactionData.fileHistories,
        snapshotCutoffTimestamp,
        { inclusive: true },
      ),
    };
  }, [interactionData, snapshotCutoffTimestamp]);

  const canGoBack = navigableMessages.length > 1 && currentNavIndex > 0;
  const canGoForward = navViewIndex !== null && navViewIndex < navigableMessages.length - 1;
  const hasParentBranch = Boolean(interactionData?.parentInteractionDataId);

  const handleSkipToFirst = useCallback(() => {
    if (navigableMessages.length > 0) setFocusedMessageId(navigableMessages[0].id);
  }, [navigableMessages, setFocusedMessageId]);

  const handleGoBack = useCallback(() => {
    const targetIdx =
      navViewIndex === null ? navigableMessages.length - 2 : Math.max(0, navViewIndex - 1);
    if (navigableMessages[targetIdx]) setFocusedMessageId(navigableMessages[targetIdx].id);
  }, [navViewIndex, navigableMessages, setFocusedMessageId]);

  const handleGoForward = useCallback(() => {
    if (navViewIndex === null) return;
    if (navViewIndex < navigableMessages.length - 2) {
      setFocusedMessageId(navigableMessages[navViewIndex + 1].id);
    } else {
      setFocusedMessageId(null);
    }
  }, [navViewIndex, navigableMessages, setFocusedMessageId]);

  const handleSkipToLatest = useCallback(() => {
    setFocusedMessageId(null);
  }, [setFocusedMessageId]);

  // ── Event Campaign State ───────────────────────────────────────────
  const [campaign, setCampaign] = useState<PersistedJobCampaignData | null>(null);
  const [activeTab, setActiveTab] = useState<JobTab>('scouted');
  const [activeModal, setActiveModal] = useState<ActiveOverlayModal>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedRecruiterKey, setSelectedRecruiterKey] = useState<string | null>(null);
  const [isAnalyzingJobId, setIsAnalyzingJobId] = useState<string | null>(null);
  const [isBatchAnalyzing, setIsBatchAnalyzing] = useState(false);
  const [overlapCategoryFilter, setOverlapCategoryFilter] = useState<'all' | CompetencyCategory>('all');
  const [isSpeechBubbleHidden, setIsSpeechBubbleHidden] = useState(false);

  const [jobFilterQuery, setJobFilterQuery] = useState('');
  const [isScouting, setIsScouting] = useState(false);

  // ── Advanced Search Query Modal State ──────────────────────────────
  const [advSearchQuery, setAdvSearchQuery] = useState('');
  const [advSearchProvider, setAdvSearchProvider] = useState<JobSearchProvider>('auto');
  const [advSearchLocation, setAdvSearchLocation] = useState('');
  const [advSearchCountry, setAdvSearchCountry] = useState('');
  const [advSearchRadiusKm, setAdvSearchRadiusKm] = useState('');
  const [advWorkArrangement, setAdvWorkArrangement] = useState<'all' | WorkArrangement>('all');
  const [advTenureType, setAdvTenureType] = useState<'all' | JobTenureType>('all');
  const [advScheduleType, setAdvScheduleType] = useState<'all' | JobScheduleType>('all');
  const [advSeniorityLevel, setAdvSeniorityLevel] = useState<'all' | JobSeniorityLevel>('all');
  const [advExperienceYears, setAdvExperienceYears] = useState('');
  const [advExperienceMonths, setAdvExperienceMonths] = useState('');

  // ── Resume State ───────────────────────────────────────────────────
  const [resumeContent, setResumeContent] = useState<string>('');
  const [resumeDraft, setResumeDraft] = useState<string>('');
  const [activeResumeRawDataUrl, setActiveResumeRawDataUrl] = useState<string>('');
  const [isEditingResume, setIsEditingResume] = useState(false);
  const [isCreatingNewResume, setIsCreatingNewResume] = useState(false);
  const [isConfirmingDeleteResume, setIsConfirmingDeleteResume] = useState(false);
  const [newResumeFileName, setNewResumeFileName] = useState<string>('Resume.md');
  const resumeUploadInputRef = useRef<HTMLInputElement | null>(null);

  const [mockFocusMode, setMockFocusMode] = useState<InterviewFocusModeId>('overlap');
  const [mockQuestionCount, setMockQuestionCount] = useState<number>(3);

  const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scoutAbortRef = useRef<AbortController | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const prevInteractionIdRef = useRef<string | undefined>(interactionData?.id);

  useEffect(() => {
    return () => {
      scoutAbortRef.current?.abort();
      analyzeAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (activeModal !== 'resume') {
      setIsConfirmingDeleteResume(false);
    }
  }, [activeModal]);

  useEffect(() => {
    if (prevInteractionIdRef.current !== interactionData?.id) {
      prevInteractionIdRef.current = interactionData?.id;
      scoutAbortRef.current?.abort();
      scoutAbortRef.current = null;
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;

      setActiveTab('scouted');
      setActiveModal(null);
      setSelectedJobId(null);
      setSelectedRecruiterKey(null);
      setIsScouting(false);
      setIsAnalyzingJobId(null);
      setIsBatchAnalyzing(false);
      setOverlapCategoryFilter('all');
      setIsSpeechBubbleHidden(false);
      setJobFilterQuery('');

      setAdvSearchQuery('');
      setAdvSearchProvider('auto');
      setAdvSearchLocation('');
      setAdvSearchCountry('');
      setAdvSearchRadiusKm('');
      setAdvWorkArrangement('all');
      setAdvTenureType('all');
      setAdvScheduleType('all');
      setAdvSeniorityLevel('all');
      setAdvExperienceYears('');
      setAdvExperienceMonths('');

      setResumeContent('');
      setResumeDraft('');
      setActiveResumeRawDataUrl('');
      setIsEditingResume(false);
      setIsCreatingNewResume(false);
      setIsConfirmingDeleteResume(false);
      setNewResumeFileName('Resume.md');
    }
  }, [interactionData?.id]);

  useEffect(() => {
    let cancelled = false;
    loadPersistedJobCampaign(snapshotInteractionData).then(loaded => {
      if (cancelled) return;
      setCampaign(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [snapshotInteractionData]);

  const persistCampaign = useCallback(
    (
      nextCampaign: PersistedJobCampaignData,
      baseDataOverride?: typeof interactionData,
      expectedSessionId?: string,
    ): InteractionData | null => {
      const liveStoreData = useRuntimeStore.getState().interactionData;
      if (expectedSessionId && liveStoreData?.id && liveStoreData.id !== expectedSessionId) {
        return null;
      }
      const targetData = baseDataOverride ?? liveStoreData ?? interactionData;
      if (!targetData) return null;
      if (expectedSessionId && targetData.id !== expectedSessionId) return null;

      setCampaign(nextCampaign);
      if (isViewingPastSnapshot) setFocusedMessageId(null);
      const updatedData = savePersistedJobCampaignToHistories(targetData, nextCampaign);
      setInteractionData(updatedData);
      saveRawInteractionData(updatedData).catch(console.warn);
      return updatedData;
    },
    [interactionData, isViewingPastSnapshot, setFocusedMessageId, setInteractionData],
  );

  const handleOpenExternalLink = useCallback(
    (e: React.MouseEvent | undefined, rawUrl?: string | null) => {
      e?.stopPropagation();
      e?.preventDefault();
      void openExternalJobUrl(rawUrl).then(opened => {
        if (!opened) {
          addToast('Could not open invalid or empty URL.', 'error');
        }
      });
    },
    [addToast],
  );

  // ── Candidate Resumes & Active Resume Content Hydration ────────────
  const candidateResumeFiles = useMemo(() => {
    const baseCandidates = findCandidateResumeFiles(snapshotInteractionData);
    const seen = new Set(baseCandidates.map(f => f.fileIndex));
    const imageCandidates = getActiveFiles(snapshotInteractionData).filter(
      f =>
        !seen.has(f.fileIndex) &&
        f.path !== JOB_CAMPAIGN_STORAGE_PATH &&
        isImageFileEntry(f.path, f.mimeType),
    );
    return [...baseCandidates, ...imageCandidates];
  }, [snapshotInteractionData]);

  const campaignFileEntry = useMemo(() => {
    if (!snapshotInteractionData?.fileHistories) return null;
    return getActiveFiles(snapshotInteractionData).find(f => f.path === JOB_CAMPAIGN_STORAGE_PATH) ?? null;
  }, [snapshotInteractionData]);

  const activeResumeFile = useMemo(() => {
    if (isCreatingNewResume || !candidateResumeFiles.length) return null;
    if (campaign?.activeResumeFileIndex === '') return null;
    if (campaign?.activeResumeFileIndex) {
      const matched = candidateResumeFiles.find(f => f.fileIndex === campaign.activeResumeFileIndex);
      if (matched) return matched;
    }
    return (
      candidateResumeFiles.find(f => /resume|cv/i.test(f.path)) ??
      candidateResumeFiles[0] ??
      null
    );
  }, [isCreatingNewResume, candidateResumeFiles, campaign?.activeResumeFileIndex]);

  const isActiveResumeBinaryDocument = useMemo(
    () =>
      Boolean(
        !isCreatingNewResume &&
          activeResumeFile &&
          isBinaryDocumentEntry(activeResumeFile.path, activeResumeFile.mimeType),
      ),
    [isCreatingNewResume, activeResumeFile],
  );

  const isActiveResumeImage = useMemo(
    () =>
      Boolean(
        !isCreatingNewResume &&
          activeResumeFile &&
          isImageFileEntry(activeResumeFile.path, activeResumeFile.mimeType),
      ),
    [isCreatingNewResume, activeResumeFile],
  );

  const isActiveResumePdf = useMemo(
    () =>
      Boolean(
        !isCreatingNewResume &&
          activeResumeFile &&
          (activeResumeFile.path.toLowerCase().endsWith('.pdf') ||
            activeResumeFile.mimeType?.toLowerCase() === 'application/pdf'),
      ),
    [isCreatingNewResume, activeResumeFile],
  );

  const isActiveResumeReadOnly = isActiveResumeBinaryDocument || isActiveResumeImage;

  useEffect(() => {
    setIsConfirmingDeleteResume(false);
  }, [activeResumeFile?.fileIndex, isCreatingNewResume]);

  useEffect(() => {
    if (isCreatingNewResume || !activeResumeFile) {
      setResumeContent('');
      setResumeDraft('');
      setActiveResumeRawDataUrl('');
      return;
    }
    const isBinaryDoc = isBinaryDocumentEntry(activeResumeFile.path, activeResumeFile.mimeType);
    const isImg = isImageFileEntry(activeResumeFile.path, activeResumeFile.mimeType);
    if (isBinaryDoc || isImg) {
      setIsEditingResume(false);
    }

    let cancelled = false;
    readFileContentSafe(activeResumeFile).then(async content => {
      if (cancelled || content === null || content === undefined) return;
      setActiveResumeRawDataUrl(content.startsWith('data:') ? content : '');
      if (isImg) {
        setResumeContent('');
        setResumeDraft('');
        return;
      }
      const readable = await extractReadableTextFromStoredResume(
        content,
        activeResumeFile.path,
        activeResumeFile.mimeType,
      );
      if (cancelled) return;
      setResumeContent(readable);
      setResumeDraft(isBinaryDoc ? '' : readable);
    });
    return () => {
      cancelled = true;
    };
  }, [isCreatingNewResume, activeResumeFile?.id, activeResumeFile?.path, activeResumeFile?.mimeType]);

  const handleEquipResumeFiles = useCallback(
    async (incomingFiles: File[], forceAddNew = false) => {
      const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
      if (!incomingFiles.length || !latestData) return;

      let workingData = latestData;
      let lastFileIndex: string | null = null;
      let lastReadableText = '';
      let lastStoredPayload = '';
      let lastFileName = '';
      let lastIsReadOnly = false;
      let replacedExistingSlot = false;
      let seqNow = Date.now();

      const targetReplaceFileIndex =
        !forceAddNew && !isCreatingNewResume && activeResumeFile
          ? activeResumeFile.fileIndex
          : undefined;

      const existingPaths = new Set(getActiveFiles(workingData).map(f => f.path.toLowerCase()));

      for (let idx = 0; idx < incomingFiles.length; idx++) {
        const file = incomingFiles[idx];
        try {
          const rawPath = getFileFullPath(file) || file.name || 'Resume.md';
          const { storedPayload, readableText } = await extractReadableTextFromResumeFile(file);
          const fileIndexToReplace = idx === 0 ? targetReplaceFileIndex : undefined;
          const resolvedPath = fileIndexToReplace
            ? rawPath
            : buildUniqueResumePath(rawPath, existingPaths);
          existingPaths.add(resolvedPath.toLowerCase());

          const { updatedData, fileIndex, fileMessage } = upsertFileInHistories(
            workingData,
            resolvedPath,
            storedPayload,
            fileIndexToReplace,
            seqNow++,
          );
          workingData = updatedData;
          lastFileIndex = fileIndex;
          lastReadableText = readableText;
          lastStoredPayload = storedPayload;
          lastFileName = getFileBaseName(resolvedPath);
          lastIsReadOnly =
            isBinaryDocumentEntry(resolvedPath, fileMessage.mimeType) ||
            isImageFileEntry(resolvedPath, fileMessage.mimeType);
          if (fileIndexToReplace) replacedExistingSlot = true;
        } catch (err) {
          addToast(`Failed to import "${file.name}": ${(err as Error).message}`, 'error');
        }
      }

      if (!lastFileIndex) return;
      if (isViewingPastSnapshot) setFocusedMessageId(null);

      const activeCampaign = campaign ?? (await loadPersistedJobCampaign(workingData));
      const nextCampaign: PersistedJobCampaignData = {
        ...activeCampaign,
        activeResumeFileIndex: lastFileIndex,
        updatedAt: Date.now(),
      };
      const finalData = savePersistedJobCampaignToHistories(workingData, nextCampaign);

      setIsCreatingNewResume(false);
      setIsConfirmingDeleteResume(false);
      if (lastIsReadOnly) {
        setIsEditingResume(false);
      }
      setCampaign(nextCampaign);
      setActiveResumeRawDataUrl(lastStoredPayload.startsWith('data:') ? lastStoredPayload : '');
      setResumeContent(lastReadableText);
      setResumeDraft(lastIsReadOnly ? '' : lastReadableText);
      setInteractionData(finalData);
      await saveRawInteractionData(finalData);
      addToast(
        replacedExistingSlot && incomingFiles.length === 1
          ? `Replaced Resume #${lastFileIndex} with "${lastFileName}"!`
          : `Equipped resume "${lastFileName}" (#${lastFileIndex})!`,
        'success',
      );
    },
    [
      interactionData,
      isCreatingNewResume,
      activeResumeFile,
      isViewingPastSnapshot,
      setFocusedMessageId,
      campaign,
      setInteractionData,
      addToast,
    ],
  );

  useEffect(() => {
    if (!pendingFiles.length || !interactionData || !setPendingFiles) return;
    const filesToProcess = [...pendingFiles];
    setPendingFiles([]);
    void handleEquipResumeFiles(filesToProcess);
  }, [pendingFiles, interactionData, setPendingFiles, handleEquipResumeFiles]);

  const handleUploadResumeFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (files.length > 0) await handleEquipResumeFiles(files);
      if (resumeUploadInputRef.current) resumeUploadInputRef.current.value = '';
    },
    [handleEquipResumeFiles],
  );

  const handleStartCreateNewResumeSlot = useCallback(() => {
    const nextNum = candidateResumeFiles.length + 1;
    setIsCreatingNewResume(true);
    setIsConfirmingDeleteResume(false);
    setNewResumeFileName(`Resume_${nextNum}.md`);
    setResumeContent('');
    setResumeDraft('');
    setActiveResumeRawDataUrl('');
    setIsEditingResume(true);
  }, [candidateResumeFiles.length]);

  const handleDeleteActiveResume = useCallback(async () => {
    if (!activeResumeFile) return;
    const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
    if (!latestData) return;

    const deletedIndex = activeResumeFile.fileIndex;
    const deletedName = getFileBaseName(activeResumeFile.path);
    const now = Date.now();

    if (isViewingPastSnapshot) setFocusedMessageId(null);

    const afterDeleteData = deleteFileInHistories(latestData, deletedIndex, now);
    const activeCampaign = campaign ?? (await loadPersistedJobCampaign(afterDeleteData));
    const nextCampaign: PersistedJobCampaignData = {
      ...activeCampaign,
      activeResumeFileIndex: '',
      updatedAt: now + 1,
    };
    const finalData = savePersistedJobCampaignToHistories(
      afterDeleteData,
      nextCampaign,
      now + 1,
    );

    setIsConfirmingDeleteResume(false);
    setIsCreatingNewResume(false);
    setIsEditingResume(false);
    setResumeContent('');
    setResumeDraft('');
    setActiveResumeRawDataUrl('');
    setCampaign(nextCampaign);
    setInteractionData(finalData);
    await saveRawInteractionData(finalData);
    addToast(`Deleted resume "${deletedName}" (#${deletedIndex}).`, 'info');
  }, [
    activeResumeFile,
    interactionData,
    isViewingPastSnapshot,
    setFocusedMessageId,
    campaign,
    setInteractionData,
    addToast,
  ]);

  const handleSaveResumeDraft = useCallback(async () => {
    if (isActiveResumeReadOnly) return;
    const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
    if (!latestData) return;

    const activeCampaign = campaign ?? (await loadPersistedJobCampaign(latestData));
    const existingPaths = new Set(getActiveFiles(latestData).map(f => f.path.toLowerCase()));
    const isReplacingExisting = !isCreatingNewResume && Boolean(activeResumeFile);
    const targetPath = isReplacingExisting
      ? activeResumeFile!.path
      : buildUniqueResumePath(newResumeFileName || 'Resume.md', existingPaths);

    const { updatedData, fileIndex } = upsertFileInHistories(
      latestData,
      targetPath,
      resumeDraft,
      isReplacingExisting ? activeResumeFile!.fileIndex : undefined,
      Date.now(),
    );
    const nextCampaign: PersistedJobCampaignData = {
      ...activeCampaign,
      activeResumeFileIndex: fileIndex,
      updatedAt: Date.now(),
    };
    const finalData = savePersistedJobCampaignToHistories(updatedData, nextCampaign);

    setIsCreatingNewResume(false);
    setIsConfirmingDeleteResume(false);
    setCampaign(nextCampaign);
    setResumeContent(resumeDraft);
    setActiveResumeRawDataUrl('');
    setIsEditingResume(false);
    setInteractionData(finalData);
    await saveRawInteractionData(finalData);
    addToast(
      isReplacingExisting
        ? `Updated "${getFileBaseName(targetPath)}" (#${fileIndex}).`
        : `Created & equipped "${getFileBaseName(targetPath)}" (#${fileIndex}).`,
      'success',
    );
  }, [
    isActiveResumeReadOnly,
    interactionData,
    campaign,
    isCreatingNewResume,
    activeResumeFile,
    newResumeFileName,
    resumeDraft,
    setInteractionData,
    addToast,
  ]);

  // ── Extracted Resume Competencies & On-Demand Computed Job Matches ──
  const extractedResume = useMemo(
    () => extractCompetenciesFromText(resumeContent),
    [resumeContent],
  );

  const resumeBreakdownText = useMemo(
    () => formatCategorizedCountBreakdown(extractedResume.byCategory),
    [extractedResume.byCategory],
  );

  const computedMatches = useMemo<ComputedJobMatch[]>(() => {
    const jobs = campaign?.jobs || [];
    return jobs.map(job => computeJobMatch(job));
  }, [campaign?.jobs]);

  const analyzedJobsCount = useMemo(
    () => computedMatches.filter(m => m.isAnalyzed).length,
    [computedMatches],
  );

  const filteredMatchesForTab = useMemo(() => {
    const indexedByTab = computedMatches
      .map((match, originalIdx) => ({ match, originalIdx }))
      .filter(entry => entry.match.job.status === activeTab);

    if (activeTab === 'scouted') {
      indexedByTab.sort((a, b) => a.originalIdx - b.originalIdx);
    } else {
      indexedByTab.sort((a, b) => {
        if (a.match.isAnalyzed !== b.match.isAnalyzed) return a.match.isAnalyzed ? -1 : 1;
        if (a.match.isAnalyzed && b.match.isAnalyzed) {
          const scoreA = a.match.matchScore ?? -1;
          const scoreB = b.match.matchScore ?? -1;
          if (scoreB !== scoreA) return scoreB - scoreA;
          if (b.match.job.lastUpdatedTimestamp !== a.match.job.lastUpdatedTimestamp) {
            return b.match.job.lastUpdatedTimestamp - a.match.job.lastUpdatedTimestamp;
          }
        }
        return a.originalIdx - b.originalIdx;
      });
    }

    const byTab = indexedByTab.map(entry => entry.match);
    const tokens = jobFilterQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return byTab;

    return byTab.filter(m => {
      const confirmedChecks = BACKGROUND_CHECK_DEFINITIONS.filter(
        def => m.job.backgroundChecks?.[def.key] === 1,
      ).map(def => `${def.shortLabel} ${def.label}`);
      const expBadge = formatWorkExperienceBadge(m.job.experienceYears, m.job.experienceMonths);
      const compBadge =
        formatCompensationAndWorkBadge(
          m.job.compensationAmount,
          m.job.compensationCurrency,
          m.job.workAmount,
          m.job.workMetric,
        ) || '';
      const haystack = [
        m.job.title,
        m.job.organization,
        m.job.location,
        m.job.description || '',
        m.job.organizationInfo || '',
        m.job.workArrangement,
        m.job.tenureType,
        m.job.scheduleType,
        m.job.seniorityLevel,
        expBadge,
        compBadge,
        m.job.compensationAmount || '',
        m.job.compensationCurrency || '',
        m.job.workAmount || '',
        m.job.workMetric || '',
        m.job.source,
        ...m.allMatchedLabels,
        ...m.allMissingLabels,
        ...confirmedChecks,
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every(token => haystack.includes(token));
    });
  }, [computedMatches, activeTab, jobFilterQuery]);

  const tabCounts = useMemo(() => {
    let scouted = 0;
    let suggested = 0;
    let applied = 0;
    for (const m of computedMatches) {
      if (m.job.status === 'scouted') scouted++;
      else if (m.job.status === 'suggested') suggested++;
      else if (m.job.status === 'applied') applied++;
    }
    return { scouted, suggested, applied };
  }, [computedMatches]);

  const fullMarketOverlapList = useMemo(
    () => computeMarketSkillOverlap(campaign?.jobs || [], 'all'),
    [campaign?.jobs],
  );

  const marketOverlapList = useMemo(
    () =>
      overlapCategoryFilter === 'all'
        ? fullMarketOverlapList
        : fullMarketOverlapList.filter(item => item.category === overlapCategoryFilter),
    [fullMarketOverlapList, overlapCategoryFilter],
  );

  const topOverlappingSkills = useMemo(
    () => marketOverlapList.filter(i => i.inResume).slice(0, 10),
    [marketOverlapList],
  );

  const topMissingSkills = useMemo(
    () => marketOverlapList.filter(i => !i.inResume).slice(0, 8),
    [marketOverlapList],
  );

  const selectedJobMatch = useMemo(
    () =>
      computedMatches.find(m => m.job.id === selectedJobId) ??
      filteredMatchesForTab[0] ??
      computedMatches[0] ??
      null,
    [computedMatches, filteredMatchesForTab, selectedJobId],
  );

  // ── Protagonist Roleplay Location & Co-Located Recruiter ───────────
  const protagonistLocation = useMemo(() => {
    if (!interactionData || !protagonistChar) return undefined;
    const protagMaxTimeline = getMaxCharacterTimelineId(interactionData, protagonistChar.id);
    return getCurrentLocation(interactionData, protagonistChar, protagMaxTimeline);
  }, [interactionData, protagonistChar]);

  const resolvedLocationBackgroundUrl = useMemo(() => {
    if (locationBackgroundUrl) return locationBackgroundUrl;
    if (!protagonistLocation || !protagonistLocation.images?.length) return null;
    const weights = protagonistLocation.backgroundImageWeights || {};
    const weightedIdx = protagonistLocation.images.findIndex((_, idx) => (weights[idx] ?? 1) > 0);
    const chosenImage = protagonistLocation.images[weightedIdx !== -1 ? weightedIdx : 0];
    if (!chosenImage) return null;
    return getLocationImageUrl(protagonistLocation.id, chosenImage);
  }, [locationBackgroundUrl, protagonistLocation]);

  const nameOf = useCallback(
    (character: Character, timelineId: number | undefined, index: number) =>
      displayNameCache
        ? resolveDelayedDisplayNameFromCache(displayNameCache, index, character.id, timelineId)
        : 'Unknown Character',
    [displayNameCache],
  );

  const recruiters = useMemo(() => {
    if (!interactionData) return [];
    const sliceUpToView = displayMessages.slice(0, currentDisplayIndex + 1);
    const hasLocations = Boolean(interactionData.locations && interactionData.locations.length > 0);
    const protagLocId = protagonistLocation?.id;
    const allNonProtagInstances = getCharacterTimelineInstances(interactionData).filter(
      i => !i.isProtagonistInstance || i.character.id !== protagonistId,
    );
    const coLocatedInstances =
      hasLocations && protagLocId
        ? allNonProtagInstances.filter(
            inst => getCurrentLocationId(interactionData, inst.character, inst.timelineId) === protagLocId,
          )
        : allNonProtagInstances;
    const effectiveInstances =
      coLocatedInstances.length > 0 ? coLocatedInstances : allNonProtagInstances;

    return effectiveInstances.map(i => {
      const key = getCharacterTimelineKey(i.character.id, i.timelineId);
      const last = [...sliceUpToView].reverse().find(
        m =>
          (m.messageType === 'chat' || m.messageType === 'whisper') &&
          m.character &&
          getCharacterTimelineKey(m.character.id, m.timelineId) === key,
      ) as TextMessage | undefined;
      const url = isViewingPastSnapshot
        ? (last ? portraitUrlCache.get(last.id) : null) ??
          portraitUrlCache.get(key) ??
          portraitUrlCache.get(`${i.character.id}`) ??
          null
        : portraitUrlCache.get(key) ??
          (last ? portraitUrlCache.get(last.id) : null) ??
          portraitUrlCache.get(`${i.character.id}`) ??
          null;
      return {
        ...i,
        key,
        url,
        name: nameOf(i.character, i.timelineId, nameLookupIndex),
      };
    });
  }, [
    interactionData,
    protagonistId,
    protagonistLocation?.id,
    displayMessages,
    currentDisplayIndex,
    nameLookupIndex,
    isViewingPastSnapshot,
    portraitUrlCache,
    nameOf,
  ]);

  const latestRawDisplayedMessage = displayMessages[displayMessages.length - 1] ?? null;

  const lastRecruiterMessage = useMemo(() => {
    const sliceUpToView = displayMessages.slice(0, currentDisplayIndex + 1);
    return [...sliceUpToView].reverse().find(
      m =>
        (m.messageType === 'chat' || m.messageType === 'whisper') &&
        m.character &&
        m.character.id !== protagonistId,
    ) as TextMessage | undefined;
  }, [displayMessages, currentDisplayIndex, protagonistId]);

  const prevRecruiterMsgIdRef = useRef<string | undefined>(lastRecruiterMessage?.id);
  useEffect(() => {
    const currentMsgId = lastRecruiterMessage?.id;
    if (currentMsgId && currentMsgId !== prevRecruiterMsgIdRef.current) {
      prevRecruiterMsgIdRef.current = currentMsgId;
      setIsSpeechBubbleHidden(false);
    }
  }, [lastRecruiterMessage?.id]);

  const activeRecruiter = useMemo(() => {
    if (!recruiters.length) return null;
    if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
      const latestStreamingKey =
        latestRawDisplayedMessage &&
        (latestRawDisplayedMessage.messageType === 'chat' ||
          latestRawDisplayedMessage.messageType === 'whisper') &&
        (latestRawDisplayedMessage as TextMessage).character?.id === streamingCharacter.id
          ? getCharacterTimelineKey(
              streamingCharacter.id,
              (latestRawDisplayedMessage as TextMessage).timelineId,
            )
          : null;
      const streamingMatch =
        (latestStreamingKey ? recruiters.find(r => r.key === latestStreamingKey) : undefined) ??
        recruiters.find(r => r.character.id === streamingCharacter.id);
      if (streamingMatch) return streamingMatch;
    }
    if (selectedRecruiterKey) {
      const manual = recruiters.find(r => r.key === selectedRecruiterKey);
      if (manual) return manual;
    }
    if (lastRecruiterMessage) {
      const lastKey = getCharacterTimelineKey(
        lastRecruiterMessage.character.id,
        lastRecruiterMessage.timelineId,
      );
      const lastMatch =
        recruiters.find(r => r.key === lastKey) ??
        recruiters.find(r => r.character.id === lastRecruiterMessage.character.id);
      if (lastMatch) return lastMatch;
    }
    return recruiters[0];
  }, [
    recruiters,
    isViewingPastSnapshot,
    isLoading,
    streamingCharacter,
    latestRawDisplayedMessage,
    selectedRecruiterKey,
    lastRecruiterMessage,
  ]);

  const activeRecruiterName = useMemo(() => {
    if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
      if (!activeRecruiter || activeRecruiter.character.id === streamingCharacter.id) {
        return nameOf(streamingCharacter, activeRecruiter?.timelineId, displayMessages.length);
      }
    }
    return activeRecruiter?.name || 'Recruiter';
  }, [isViewingPastSnapshot, isLoading, streamingCharacter, activeRecruiter, nameOf, displayMessages.length]);

  const activeRecruiterLastMessage = useMemo(() => {
    if (!activeRecruiter) return lastRecruiterMessage;
    const sliceUpToView = displayMessages.slice(0, currentDisplayIndex + 1);
    return [...sliceUpToView].reverse().find(
      m =>
        (m.messageType === 'chat' || m.messageType === 'whisper') &&
        m.character &&
        getCharacterTimelineKey(m.character.id, m.timelineId) === activeRecruiter.key,
    ) as TextMessage | undefined;
  }, [activeRecruiter, lastRecruiterMessage, displayMessages, currentDisplayIndex]);

  const isActivelyStreamingLatest = !isViewingPastSnapshot && isLoading;
  const isLatestTurnFromActiveRecruiter = Boolean(
    latestRawDisplayedMessage &&
      (latestRawDisplayedMessage.messageType === 'chat' ||
        latestRawDisplayedMessage.messageType === 'whisper') &&
      (latestRawDisplayedMessage as TextMessage).character &&
      (latestRawDisplayedMessage as TextMessage).character.id !== protagonistId &&
      (!activeRecruiter ||
        getCharacterTimelineKey(
          (latestRawDisplayedMessage as TextMessage).character.id,
          (latestRawDisplayedMessage as TextMessage).timelineId,
        ) === activeRecruiter.key ||
        (latestRawDisplayedMessage as TextMessage).character.id === activeRecruiter.character.id),
  );

  const messageForBubbleCompilation = useMemo<TextMessage | null>(() => {
    if (isActivelyStreamingLatest && isLatestTurnFromActiveRecruiter) {
      return latestRawDisplayedMessage as TextMessage;
    }
    if (activeRecruiter) {
      return activeRecruiterLastMessage ?? null;
    }
    if (
      displayedMessage &&
      (displayedMessage.messageType === 'chat' || displayedMessage.messageType === 'whisper')
    ) {
      return displayedMessage as TextMessage;
    }
    return lastRecruiterMessage ?? null;
  }, [
    isActivelyStreamingLatest,
    isLatestTurnFromActiveRecruiter,
    latestRawDisplayedMessage,
    activeRecruiter,
    activeRecruiterLastMessage,
    displayedMessage,
    lastRecruiterMessage,
  ]);

  const compiledMsgText = useCompiledMessageText(messageForBubbleCompilation);

  const activeRecruiterVerdictForSelectedJob = useMemo(() => {
    if (!selectedJobMatch?.job.characterVerdicts || !activeRecruiter) return undefined;
    return selectedJobMatch.job.characterVerdicts[activeRecruiter.character.id];
  }, [selectedJobMatch?.job.characterVerdicts, activeRecruiter]);

  const compiledActiveRecruiterVerdict = useMemo(() => {
    if (!activeRecruiterVerdictForSelectedJob) return '';
    return compileMessageDisplayText(
      activeRecruiterVerdictForSelectedJob,
      activeRecruiter?.character,
      undefined,
      activeRecruiter?.timelineId,
    );
  }, [activeRecruiterVerdictForSelectedJob, activeRecruiter?.character, activeRecruiter?.timelineId]);

  const otherCharacterVerdictsForSelectedJob = useMemo(() => {
    const map = selectedJobMatch?.job.characterVerdicts;
    if (!map) return [];
    const entries: Array<{
      characterId: string;
      characterName: string;
      compiledVerdict: string;
    }> = [];
    for (const [charId, verdict] of Object.entries(map)) {
      if (!verdict || charId === activeRecruiter?.character.id) continue;
      const recruiterEntry = recruiters.find(r => r.character.id === charId);
      const participant =
        recruiterEntry?.character ??
        interactionData?.participants.find(p => p.id === charId);
      const timelineId =
        recruiterEntry?.timelineId ??
        (interactionData ? getMaxCharacterTimelineId(interactionData, charId) : undefined);
      const resolvedCharacterName =
        recruiterEntry?.name ??
        (participant ? nameOf(participant, timelineId, nameLookupIndex) : charId);
      const compiledVerdict = compileMessageDisplayText(
        verdict,
        participant,
        undefined,
        timelineId,
      );
      entries.push({
        characterId: charId,
        characterName: resolvedCharacterName,
        compiledVerdict,
      });
    }
    return entries;
  }, [
    selectedJobMatch?.job.characterVerdicts,
    activeRecruiter?.character.id,
    recruiters,
    interactionData,
    nameOf,
    nameLookupIndex,
  ]);

  const speechBubbleText = useMemo(() => {
    if (isActivelyStreamingLatest) {
      if (isLatestTurnFromActiveRecruiter && compiledMsgText && compiledMsgText.trim()) {
        return compiledMsgText;
      }
      return '…';
    }
    if (compiledMsgText && compiledMsgText.trim()) return compiledMsgText;
    if (compiledActiveRecruiterVerdict && compiledActiveRecruiterVerdict.trim()) {
      return compiledActiveRecruiterVerdict;
    }
    return '';
  }, [
    isActivelyStreamingLatest,
    isLatestTurnFromActiveRecruiter,
    compiledMsgText,
    compiledActiveRecruiterVerdict,
  ]);

  const hasSpeechBubbleContent =
    isActivelyStreamingLatest || Boolean(speechBubbleText && speechBubbleText.trim());

  const isStemDisplayed = Boolean(
    displayedMessage &&
      interactionData?.parentMessageId &&
      displayedMessage.id === interactionData.parentMessageId,
  );
  const isMassDeletingDisplayed = Boolean(
    displayedMessage && massDeleteId === displayedMessage.id,
  );
  const canDeleteDisplayed = canDelete && Boolean(displayedMessage) && !isStemDisplayed;

  const isPointOnCharacter = useCallback(
    (img: HTMLImageElement, clientX: number, clientY: number): boolean => {
      if (!img.naturalWidth || !img.naturalHeight) return true;
      const rect = img.getBoundingClientRect();
      const clickX = clientX - rect.left;
      const clickY = clientY - rect.top;
      const elemWidth = rect.width;
      const elemHeight = rect.height;
      const imgRatio = img.naturalWidth / img.naturalHeight;
      const elemRatio = elemWidth / elemHeight;

      let renderWidth: number;
      let renderHeight: number;
      let renderLeft: number;
      let renderTop: number;

      if (elemRatio > imgRatio) {
        renderHeight = elemHeight;
        renderWidth = elemHeight * imgRatio;
        renderLeft = (elemWidth - renderWidth) / 2;
        renderTop = 0;
      } else {
        renderWidth = elemWidth;
        renderHeight = elemWidth / imgRatio;
        renderLeft = 0;
        renderTop = elemHeight - renderHeight;
      }

      if (
        clickX < renderLeft ||
        clickX > renderLeft + renderWidth ||
        clickY < renderTop ||
        clickY > renderTop + renderHeight
      ) {
        return false;
      }

      try {
        if (!hitCanvasRef.current) {
          hitCanvasRef.current = document.createElement('canvas');
          hitCanvasRef.current.width = 1;
          hitCanvasRef.current.height = 1;
        }
        const ctx = hitCanvasRef.current.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const normalizedX = (clickX - renderLeft) / renderWidth;
          const normalizedY = (clickY - renderTop) / renderHeight;
          const naturalX = Math.floor(normalizedX * img.naturalWidth);
          const naturalY = Math.floor(normalizedY * img.naturalHeight);
          ctx.clearRect(0, 0, 1, 1);
          ctx.drawImage(img, naturalX, naturalY, 1, 1, 0, 0, 1, 1);
          const pixel = ctx.getImageData(0, 0, 1, 1).data;
          if (pixel[3] < 30) return false;
        }
      } catch (error) {
        // Geometric fallback
        console.debug('[JobBrowserView] Canvas hit test failed, using geometric fallback:', error);
      }
      return true;
    },
    [],
  );

  const handleSpriteClick = useCallback(
    (e: React.MouseEvent<HTMLImageElement>) => {
      if (!activeRecruiter) return;
      if (!isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)) return;
      e.stopPropagation();
      onAvatarClick(e, activeRecruiter.key, activeRecruiter.character, activeRecruiter.timelineId);
    },
    [activeRecruiter, isPointOnCharacter, onAvatarClick],
  );

  // ── On-Demand Analysis & Recruiter Actions ──────────────────────
  const dispatchRecruiterPrompt = useCallback(
    async (
      spokenPromptText: string,
      apiBriefingText?: string,
      apiQuery?: string,
      jobSource?: JobItem['source'],
    ) => {
      const { organization, api } = resolveJobApiSourceMetadata(jobSource);
      setIsSpeechBubbleHidden(false);
      await chatSessionCoordinator.dispatchApiBriefingAndPrompt({
        spokenPromptText,
        apiBriefingText,
        apiQuery,
        organization,
        api,
        targetCharacter: activeRecruiter?.character ?? null,
        targetTimelineId: activeRecruiter?.timelineId,
        protagonistOverride: protagonistChar,
      });
    },
    [protagonistChar, activeRecruiter],
  );

  const handleAnalyzeSingleJob = useCallback(
    async (targetJob: JobItem, recordVerdict = false) => {
      const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
      if (!latestData) return;
      const originSessionId = latestData.id;

      analyzeAbortRef.current?.abort();
      const controller = new AbortController();
      analyzeAbortRef.current = controller;
      setIsAnalyzingJobId(targetJob.id);

      try {
        const latestCampaign = await loadPersistedJobCampaign(latestData);
        const freshResumeText = isCreatingNewResume
          ? resumeDraft
          : latestCampaign.activeResumeFileIndex === ''
            ? ''
            : (await readEquippedResumeText(latestData, latestCampaign.activeResumeFileIndex)) ||
              resumeContent;

        const currentJob = latestCampaign.jobs.find(j => j.id === targetJob.id) ?? targetJob;
        const analyzedJob = await analyzeJob({
          job: currentJob,
          resumeText: freshResumeText,
          interactionData: latestData,
          recruiterCharacter: activeRecruiter?.character ?? null,
          recruiterTimelineId: activeRecruiter?.timelineId,
          recordRecruiterVerdict: recordVerdict,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const postAnalyzeData = useRuntimeStore.getState().interactionData ?? latestData;
        if (postAnalyzeData.id !== originSessionId) return;

        const postAnalyzeCampaign = await loadPersistedJobCampaign(postAnalyzeData);
        const updatedJobs = postAnalyzeCampaign.jobs.map(j =>
          j.id === analyzedJob.id ? analyzedJob : j,
        );
        persistCampaign(
          { ...postAnalyzeCampaign, jobs: updatedJobs, updatedAt: Date.now() },
          postAnalyzeData,
          originSessionId,
        );

        const promotedNote =
          currentJob.status === 'scouted' && analyzedJob.status === 'suggested'
            ? ' (Promoted to ⭐ Suggested!)'
            : '';
        addToast(
          `Analyzed "${analyzedJob.title}": ${analyzedJob.matchScore ?? 0}% Match!${promotedNote}`,
          'success',
        );
      } catch (err) {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        addToast(`Analysis failed: ${(err as Error).message}`, 'error');
      } finally {
        if (analyzeAbortRef.current === controller) {
          analyzeAbortRef.current = null;
          setIsAnalyzingJobId(null);
        }
      }
    },
    [
      interactionData,
      isCreatingNewResume,
      resumeDraft,
      resumeContent,
      activeRecruiter,
      persistCampaign,
      addToast,
    ],
  );

  const handleAnalyzeAllJobs = useCallback(async () => {
    const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
    if (!latestData || !campaign) return;
    const originSessionId = latestData.id;

    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    setIsBatchAnalyzing(true);

    try {
      const latestCampaign = await loadPersistedJobCampaign(latestData);
      const freshResumeText = isCreatingNewResume
        ? resumeDraft
        : latestCampaign.activeResumeFileIndex === ''
          ? ''
          : (await readEquippedResumeText(latestData, latestCampaign.activeResumeFileIndex)) ||
            resumeContent;

      const updatedJobs: JobItem[] = [];
      for (const job of latestCampaign.jobs) {
        if (controller.signal.aborted) return;
        const analyzed = await analyzeJob({
          job,
          resumeText: freshResumeText,
          interactionData: latestData,
          recruiterCharacter: activeRecruiter?.character ?? null,
          recruiterTimelineId: activeRecruiter?.timelineId,
          recordRecruiterVerdict: false,
          signal: controller.signal,
        });
        updatedJobs.push(analyzed);
      }
      if (controller.signal.aborted) return;

      const postAnalyzeData = useRuntimeStore.getState().interactionData ?? latestData;
      if (postAnalyzeData.id !== originSessionId) return;

      persistCampaign(
        { ...latestCampaign, jobs: updatedJobs, updatedAt: Date.now() },
        postAnalyzeData,
        originSessionId,
      );
      addToast(`Analyzed all ${updatedJobs.length} jobs!`, 'success');
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
      addToast(`Batch analysis failed: ${(err as Error).message}`, 'error');
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setIsBatchAnalyzing(false);
      }
    }
  }, [
    interactionData,
    campaign,
    isCreatingNewResume,
    resumeDraft,
    resumeContent,
    activeRecruiter,
    persistCampaign,
    addToast,
  ]);

  const handleEnterJob = useCallback((jobId: string) => {
    setSelectedJobId(jobId);
    setActiveModal('briefing');
  }, []);

  const handleMoveJobToTab = useCallback(
    (jobId: string, targetTab: JobTab) => {
      if (!campaign) return;
      const updatedJobs = campaign.jobs.map(j =>
        j.id === jobId
          ? {
              ...j,
              status: targetTab,
              isAiRecommended: targetTab === 'suggested' ? true : j.isAiRecommended,
              lastUpdatedTimestamp: Date.now(),
            }
          : j,
      );
      persistCampaign({ ...campaign, jobs: updatedJobs });
    },
    [campaign, persistCampaign],
  );

  const handleDeleteJob = useCallback(
    (jobId: string) => {
      if (!campaign) return;
      const updatedJobs = campaign.jobs.filter(j => j.id !== jobId);
      persistCampaign({ ...campaign, jobs: updatedJobs });
      if (selectedJobId === jobId) {
        setSelectedJobId(null);
        setActiveModal(null);
      }
      addToast('Removed job from campaign.', 'info');
    },
    [campaign, persistCampaign, selectedJobId, addToast],
  );

  const handleAskRecruiterToEvaluateJob = useCallback(
    async (match: ComputedJobMatch) => {
      const resumeRef = activeResumeFile
        ? `[File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`
        : 'my current profile and conversation history';
      const campaignRef = campaignFileEntry
        ? `[File #${campaignFileEntry.fileIndex}] (${JOB_CAMPAIGN_STORAGE_PATH})`
        : JOB_CAMPAIGN_STORAGE_PATH;
      const recruiterCharId = activeRecruiter?.character.id || 'recruiter';
      const confirmedChecksList = BACKGROUND_CHECK_DEFINITIONS.filter(
        def => match.job.backgroundChecks?.[def.key] === 1,
      ).map(def => def.shortLabel);
      const compSummary = formatCompensationAndWorkBadge(
        match.job.compensationAmount,
        match.job.compensationCurrency,
        match.job.workAmount,
        match.job.workMetric,
      );
      const matchedSummary = formatCategorizedPromptSummary(match.matchedCompetencies);
      const missingSummary = formatCategorizedPromptSummary(match.missingCompetencies);
      const categoryKeysList = COMPETENCY_CATEGORY_ORDER.join(', ');

      const apiBriefing = [
        `[Job Briefing Evaluation Context — Job ID: "${match.job.id}"]`,
        `- Candidate Resume: ${resumeRef}`,
        `- Campaign File: ${campaignRef}`,
        `- Role: ${match.job.title} @ ${match.job.organization}`,
        `- Location & Classification: ${match.job.location} • ${formatWorkArrangementBadge(match.job.workArrangement)} • ${formatTenureBadge(match.job.tenureType)} • ${formatScheduleBadge(match.job.scheduleType)} • ${formatSeniorityBadge(match.job.seniorityLevel)} • ${formatWorkExperienceBadge(match.job.experienceYears, match.job.experienceMonths)}`,
        compSummary ? `- Compensation & Work Basis: ${compSummary}` : '',
        `- Current Match Score: ${match.isAnalyzed && match.matchScore !== null ? `${match.matchScore}%` : '--%'}`,
        matchedSummary ? `- Matched Competencies: ${matchedSummary}` : '',
        missingSummary ? `- Missing / Stretch Competencies: ${missingSummary}` : '',
        confirmedChecksList.length > 0
          ? `- Present Background Checks: ${confirmedChecksList.join(', ')}`
          : '',
        `- Job Description: ${match.job.description.slice(0, 900)}`,
        match.job.organizationInfo ? `- Organization Info: ${match.job.organizationInfo.slice(0, 400)}` : '',
        `- File Edit Schema: If updating ${campaignRef}, record your verdict under characterVerdicts["${recruiterCharId}"] and update matchScore, matchedCompetencies, missingCompetencies (mapping keys ${categoryKeysList} to arrays of { "label": string, "requirement": "required" | "preferred" }), backgroundChecks, and status for job "${match.job.id}".`,
      ]
        .filter(Boolean)
        .join('\n');

      const queryParams = new URLSearchParams({
        action: 'evaluate_job',
        job_id: match.job.id,
        title: match.job.title,
        organization: match.job.organization,
      });
      if (activeResumeFile) {
        queryParams.set('resume_file_index', activeResumeFile.fileIndex);
      }

      const spokenPrompt = `Could you evaluate the ${match.job.title} role at ${match.job.organization} and give me your honest recruiter verdict?`;
      setActiveModal(null);
      await dispatchRecruiterPrompt(
        spokenPrompt,
        apiBriefing,
        queryParams.toString(),
        match.job.source,
      );
      await handleAnalyzeSingleJob(match.job, true);
    },
    [
      activeResumeFile,
      campaignFileEntry,
      activeRecruiter?.character.id,
      dispatchRecruiterPrompt,
      handleAnalyzeSingleJob,
    ],
  );

  const handleAskRecruiterToTailorResume = useCallback(
    async (match: ComputedJobMatch) => {
      if (!activeResumeFile) {
        addToast('Please upload or drop a Resume file first!', 'info');
        setActiveModal('resume');
        return;
      }
      const matchedSummary = formatCategorizedPromptSummary(match.matchedCompetencies);
      const missingSummary = formatCategorizedPromptSummary(match.missingCompetencies);
      const isReadOnlyResume =
        isBinaryDocumentEntry(activeResumeFile.path, activeResumeFile.mimeType) ||
        isImageFileEntry(activeResumeFile.path, activeResumeFile.mimeType);
      const latestData = useRuntimeStore.getState().interactionData ?? interactionData;
      const nextFileIndex = getNextFileIndexKey(latestData);

      const tailorInstructions = isReadOnlyResume
        ? `- Instructions: File #${activeResumeFile.fileIndex} (${activeResumeFile.path}) is a read-only binary/image file in Job Browser—do NOT edit File #${activeResumeFile.fileIndex} in-place. Provide targeted bullet-point tailoring suggestions in chat, or create a brand-new Markdown resume file at File #${nextFileIndex} without fabricating credentials.`
        : `- Instructions: Suggest targeted bullet-point improvements or apply difference commands directly to File #${activeResumeFile.fileIndex} without fabricating credentials.`;

      const apiBriefing = [
        `[Resume Tailoring Context — ${match.job.title} @ ${match.job.organization}]`,
        `- Target Resume File: [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`,
        `- Role: ${match.job.title} at ${match.job.organization} (${match.job.location} • ${match.job.workArrangement} • ${match.job.tenureType} • ${match.job.scheduleType} • ${formatSeniorityBadge(match.job.seniorityLevel)} • ${formatWorkExperienceBadge(match.job.experienceYears, match.job.experienceMonths)})`,
        `- Matched Competencies: ${matchedSummary || 'Analyze from description'}`,
        `- Missing Competencies to Weave In (Truthfully): ${missingSummary || 'Analyze from description'}`,
        `- Job Description: ${match.job.description.slice(0, 700)}`,
        tailorInstructions,
      ].join('\n');

      const queryParams = new URLSearchParams({
        action: 'tailor_resume',
        job_id: match.job.id,
        resume_file_index: activeResumeFile.fileIndex,
      });
      const spokenPrompt = `Can you help tailor my resume (${getFileBaseName(activeResumeFile.path)}) for the ${match.job.title} role at ${match.job.organization}?`;
      setActiveModal(null);
      await dispatchRecruiterPrompt(
        spokenPrompt,
        apiBriefing,
        queryParams.toString(),
        match.job.source,
      );
      await handleAnalyzeSingleJob(match.job, false);
    },
    [
      activeResumeFile,
      interactionData,
      addToast,
      dispatchRecruiterPrompt,
      handleAnalyzeSingleJob,
    ],
  );

  const handleStartMockInterview = useCallback(
    async (targetJobMatch?: ComputedJobMatch | null) => {
      const topOverlapNames =
        topOverlappingSkills.map(s => s.skill).join(', ') ||
        extractedResume.allLabels.slice(0, 6).join(', ') ||
        'Core Technical, Tool & Soft Competencies';
      const topGapNames =
        topMissingSkills.map(s => s.skill).join(', ') ||
        'Stretch Role Requirements';
      const resumeRef = activeResumeFile
        ? `[File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`
        : 'my background and our conversation';

      let apiBriefing = '';
      let spokenPrompt = '';

      if (mockFocusMode === 'job_specific' && targetJobMatch) {
        apiBriefing = [
          `[Mock Interview Context — Job-Specific Mode: ${targetJobMatch.job.title} @ ${targetJobMatch.job.organization}]`,
          `- Candidate Resume: ${resumeRef}`,
          `- Classification: ${targetJobMatch.job.location} • ${targetJobMatch.job.workArrangement} • ${targetJobMatch.job.tenureType} • ${targetJobMatch.job.scheduleType} • ${formatSeniorityBadge(targetJobMatch.job.seniorityLevel)} • ${formatWorkExperienceBadge(targetJobMatch.job.experienceYears, targetJobMatch.job.experienceMonths)}`,
          `- Overlapping Competencies: ${targetJobMatch.allMatchedLabels.join(', ') || topOverlapNames}`,
          `- Gap / Stretch Competencies: ${targetJobMatch.allMissingLabels.join(', ') || topGapNames}`,
          `- Job Description: ${targetJobMatch.job.description.slice(0, 650)}`,
          `- Protocol: Conduct a ${mockQuestionCount}-question mock interview one question at a time, starting with Question 1 now, and critique each answer.`,
        ].join('\n');
        spokenPrompt = `Let's start a ${mockQuestionCount}-question mock interview for the ${targetJobMatch.job.title} role at ${targetJobMatch.job.organization}!`;
      } else if (mockFocusMode === 'gap_defense') {
        apiBriefing = [
          `[Mock Interview Context — Competency Gap Defense Mode]`,
          `- Candidate Resume: ${resumeRef}`,
          `- Strongest Overlapping Competencies: ${topOverlapNames}`,
          `- Most Common Missing Competencies: ${topGapNames}`,
          `- Protocol: Conduct a ${mockQuestionCount}-question mock interview challenging how the candidate will ramp up on (${topGapNames}) using their experience in (${topOverlapNames}). Ask Question 1 now.`,
        ].join('\n');
        spokenPrompt = `Let's run a ${mockQuestionCount}-question Gap Defense mock interview—hit me with Question 1!`;
      } else if (mockFocusMode === 'behavioral_star') {
        apiBriefing = [
          `[Mock Interview Context — Behavioral, Soft Skills & Architecture STAR Mode]`,
          `- Candidate Resume: ${resumeRef}`,
          `- Core Competencies: ${topOverlapNames}`,
          `- Protocol: Conduct a ${mockQuestionCount}-question behavioral, leadership, and architectural deep-dive interview using the STAR method (Situation, Task, Action, Result) one question at a time. Ask Question 1 now.`,
        ].join('\n');
        spokenPrompt = `Let's do a ${mockQuestionCount}-question STAR behavioral and architecture mock interview—ask Question 1!`;
      } else {
        apiBriefing = [
          `[Mock Interview Context — Top Overlapping Competencies Mode]`,
          `- Candidate Resume: ${resumeRef}`,
          `- Target Overlapping Competencies: ${topOverlapNames}`,
          `- Protocol: Conduct a ${mockQuestionCount}-question technical & recruiter mock interview focused on (${topOverlapNames}) one question at a time. Ask Question 1 now.`,
        ].join('\n');
        spokenPrompt = `Let's start a ${mockQuestionCount}-question mock interview on my top overlapping competencies!`;
      }

      if (targetJobMatch && campaign) {
        const updatedJobs = campaign.jobs.map(j =>
          j.id === targetJobMatch.job.id
            ? {
                ...j,
                mockInterviewCleared: true,
                mockQuestionsPracticed: (j.mockQuestionsPracticed || 0) + mockQuestionCount,
                lastUpdatedTimestamp: Date.now(),
              }
            : j,
        );
        persistCampaign({ ...campaign, jobs: updatedJobs });
      }

      const queryParams = new URLSearchParams({
        action: 'mock_interview',
        mode: mockFocusMode,
        questions: String(mockQuestionCount),
      });
      if (targetJobMatch) {
        queryParams.set('job_id', targetJobMatch.job.id);
      }
      if (activeResumeFile) {
        queryParams.set('resume_file_index', activeResumeFile.fileIndex);
      }

      setActiveModal(null);
      await dispatchRecruiterPrompt(
        spokenPrompt,
        apiBriefing,
        queryParams.toString(),
        targetJobMatch?.job.source,
      );
      if (targetJobMatch) {
        await handleAnalyzeSingleJob(targetJobMatch.job, false);
      }
    },
    [
      topOverlappingSkills,
      topMissingSkills,
      extractedResume.allLabels,
      activeResumeFile,
      mockFocusMode,
      mockQuestionCount,
      campaign,
      persistCampaign,
      dispatchRecruiterPrompt,
      handleAnalyzeSingleJob,
    ],
  );

  const handleApplyToJob = useCallback(
    (match: ComputedJobMatch) => {
      if (match.job.applyUrl) {
        void openExternalJobUrl(match.job.applyUrl);
      }
      handleMoveJobToTab(match.job.id, 'applied');
      addToast(`Marked "${match.job.title}" at ${match.job.organization} as Applied!`, 'success');
    },
    [handleMoveJobToTab, addToast],
  );

  // ── Instant Live API Scouting & Advanced Search Query Execution ────
  const handleInstantScout = useCallback(async () => {
    if (!campaign || !interactionData) return;
    scoutAbortRef.current?.abort();
    const controller = new AbortController();
    scoutAbortRef.current = controller;
    setIsScouting(true);

    try {
      const outcome = await chatSessionCoordinator.scoutJobsForSession({
        filterQuery: jobFilterQuery,
        ...(isCreatingNewResume
          ? { resumeTextOverride: resumeDraft }
          : campaign.activeResumeFileIndex === ''
            ? { resumeTextOverride: '' }
            : {}),
        protagonistOverride: protagonistChar,
        recruiterCharacter: activeRecruiter?.character ?? null,
        recruiterTimelineId: activeRecruiter?.timelineId,
        signal: controller.signal,
      });
      if (controller.signal.aborted || !outcome) return;

      const {
        campaign: updatedCampaign,
        fetchedJobs,
        newJobs,
        usedProviders,
        warnings,
        derivedQuery,
        derivedLocation,
        derivedRadiusKm,
      } = outcome;

      if (warnings.length > 0) {
        addToast(warnings.join(' • '), fetchedJobs.length > 0 ? 'info' : 'error');
      }
      if (updatedCampaign) {
        setCampaign(updatedCampaign);
        if (isViewingPastSnapshot) setFocusedMessageId(null);
      }
      const radiusBadge = formatRadiusKmBadge(derivedRadiusKm);
      const locSummary = [derivedLocation, radiusBadge ? `within ${radiusBadge}` : '']
        .filter(Boolean)
        .join(' • ');

      if (fetchedJobs.length === 0) {
        if (warnings.length === 0) {
          addToast(
            `No job listings matched "${derivedQuery}"${locSummary ? ` (${locSummary})` : ''} via ${usedProviders.join(' & ') || 'Job APIs'}.`,
            'info',
          );
        }
        return;
      }

      setJobFilterQuery('');
      if (newJobs.length === 0) {
        const boardJobs = updatedCampaign?.jobs ?? campaign.jobs;
        const fetchedIds = new Set(fetchedJobs.map(j => j.id));
        const fetchedPrints = new Set(fetchedJobs.map(j => getJobFingerprint(j)));
        const matchedExisting = boardJobs.filter(
          j => fetchedIds.has(j.id) || fetchedPrints.has(getJobFingerprint(j)),
        );
        const fallbackTab: JobTab = matchedExisting.some(j => j.status === 'scouted')
          ? 'scouted'
          : matchedExisting.some(j => j.status === 'suggested')
            ? 'suggested'
            : matchedExisting.some(j => j.status === 'applied')
              ? 'applied'
              : 'scouted';
        setActiveTab(fallbackTab);
        addToast(
          `All ${fetchedJobs.length} matching "${derivedQuery}" jobs from ${usedProviders.join(' & ')} are already saved on your board (${formatJobStatusBadge(fallbackTab)}).`,
          'info',
        );
        return;
      }

      setActiveTab('scouted');
      addToast(
        `Scouted ${newJobs.length} new "${derivedQuery}" jobs${locSummary ? ` (${locSummary})` : ''} via ${usedProviders.join(' & ')}!`,
        'success',
      );
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
      addToast(`Job scouting failed: ${(err as Error).message}`, 'error');
    } finally {
      if (scoutAbortRef.current === controller) {
        scoutAbortRef.current = null;
        setIsScouting(false);
      }
    }
  }, [
    interactionData,
    campaign,
    isCreatingNewResume,
    resumeDraft,
    jobFilterQuery,
    protagonistChar,
    activeRecruiter,
    isViewingPastSnapshot,
    setFocusedMessageId,
    addToast,
  ]);

  const handleOpenAdvancedSearchModal = useCallback(() => {
    const inlineFilter = jobFilterQuery.trim();
    const { radiusKm: inlineRadiusKm, cleanedQuery } = inlineFilter
      ? extractRadiusKmFromQueryText(inlineFilter)
      : { radiusKm: null, cleanedQuery: '' };

    setAdvSearchQuery(cleanedQuery || campaign?.lastSearchQuery || '');
    setAdvSearchProvider(campaign?.lastSearchProvider || 'auto');
    setAdvSearchLocation(campaign?.lastSearchLocation || '');
    setAdvSearchCountry(campaign?.lastSearchCountry || '');

    const effectiveRadius =
      inlineRadiusKm ?? normalizeRadiusKm(campaign?.lastSearchRadiusKm);
    setAdvSearchRadiusKm(effectiveRadius !== null ? String(effectiveRadius) : '');

    setAdvWorkArrangement(campaign?.workArrangementFilter || 'all');
    setAdvTenureType(campaign?.tenureFilter || 'all');
    setAdvScheduleType(campaign?.scheduleFilter || 'all');
    setAdvSeniorityLevel(campaign?.seniorityFilter || 'all');
    setAdvExperienceYears(
      campaign?.experienceYearsFilter !== null && campaign?.experienceYearsFilter !== undefined
        ? String(campaign.experienceYearsFilter)
        : '',
    );
    setAdvExperienceMonths(
      campaign?.experienceMonthsFilter !== null && campaign?.experienceMonthsFilter !== undefined
        ? String(campaign.experienceMonthsFilter)
        : '',
    );

    setActiveModal('advanced-search');
  }, [jobFilterQuery, campaign]);

  const handleResetAdvancedSearchFilters = useCallback(() => {
    setAdvSearchQuery('');
    setAdvSearchProvider('auto');
    setAdvSearchLocation('');
    setAdvSearchCountry('');
    setAdvSearchRadiusKm('');
    setAdvWorkArrangement('all');
    setAdvTenureType('all');
    setAdvScheduleType('all');
    setAdvSeniorityLevel('all');
    setAdvExperienceYears('');
    setAdvExperienceMonths('');
  }, []);

  const handleExecuteAdvancedSearch = useCallback(async () => {
    if (!campaign || !interactionData) return;
    if (!advSearchQuery.trim() && !advSearchLocation.trim()) {
      addToast('Please enter a Search Query / Target Role or Geographic Location.', 'error');
      return;
    }

    scoutAbortRef.current?.abort();
    const controller = new AbortController();
    scoutAbortRef.current = controller;
    setIsScouting(true);

    const parsedExpYears =
      advExperienceYears.trim() !== ''
        ? Math.max(0, Number.parseInt(advExperienceYears, 10) || 0)
        : null;
    const parsedExpMonths =
      advExperienceMonths.trim() !== ''
        ? Math.max(0, Math.min(11, Number.parseInt(advExperienceMonths, 10) || 0))
        : null;

    try {
      const outcome = await chatSessionCoordinator.scoutJobsForSession({
        isAdvancedSearch: true,
        explicitQuery: advSearchQuery,
        explicitLocation: advSearchLocation,
        explicitCountryCode: advSearchCountry,
        radiusKm: normalizeRadiusKm(advSearchRadiusKm),
        provider: advSearchProvider,
        workArrangementFilter: advWorkArrangement,
        tenureFilter: advTenureType,
        scheduleFilter: advScheduleType,
        seniorityFilter: advSeniorityLevel,
        experienceYearsFilter: parsedExpYears,
        experienceMonthsFilter: parsedExpMonths,
        bypassCache: true,
        protagonistOverride: protagonistChar,
        recruiterCharacter: activeRecruiter?.character ?? null,
        recruiterTimelineId: activeRecruiter?.timelineId,
        signal: controller.signal,
      });
      if (controller.signal.aborted || !outcome) return;

      const {
        campaign: updatedCampaign,
        fetchedJobs,
        newJobs,
        usedProviders,
        warnings,
        derivedQuery,
        derivedLocation,
        derivedRadiusKm,
      } = outcome;

      if (warnings.length > 0) {
        addToast(warnings.join(' • '), fetchedJobs.length > 0 ? 'info' : 'error');
      }
      if (updatedCampaign) {
        setCampaign(updatedCampaign);
        if (isViewingPastSnapshot) setFocusedMessageId(null);
      }

      const radiusNote = formatRadiusKmBadge(derivedRadiusKm);
      const locSummary = [derivedLocation, radiusNote ? `within ${radiusNote}` : '']
        .filter(Boolean)
        .join(' • ');

      if (fetchedJobs.length === 0) {
        if (warnings.length === 0) {
          addToast(
            `No job listings matched "${derivedQuery || 'Jobs'}"${locSummary ? ` (${locSummary})` : ''} via ${usedProviders.join(' & ') || advSearchProvider}.`,
            'info',
          );
        }
        return;
      }

      setJobFilterQuery('');
      setActiveModal(null);

      if (newJobs.length === 0) {
        const boardJobs = updatedCampaign?.jobs ?? campaign.jobs;
        const fetchedIds = new Set(fetchedJobs.map(j => j.id));
        const fetchedPrints = new Set(fetchedJobs.map(j => getJobFingerprint(j)));
        const matchedExisting = boardJobs.filter(
          j => fetchedIds.has(j.id) || fetchedPrints.has(getJobFingerprint(j)),
        );
        const fallbackTab: JobTab = matchedExisting.some(j => j.status === 'scouted')
          ? 'scouted'
          : matchedExisting.some(j => j.status === 'suggested')
            ? 'suggested'
            : matchedExisting.some(j => j.status === 'applied')
              ? 'applied'
              : 'scouted';
        setActiveTab(fallbackTab);
        addToast(
          `All ${fetchedJobs.length} matching "${derivedQuery || 'Jobs'}" listings from ${usedProviders.join(' & ')} are already saved on your board (${formatJobStatusBadge(fallbackTab)}).`,
          'info',
        );
        return;
      }

      setActiveTab('scouted');
      addToast(
        `Scouted ${newJobs.length} new "${derivedQuery || 'Jobs'}" listings${locSummary ? ` (${locSummary})` : ''} via ${usedProviders.join(' & ')}!`,
        'success',
      );
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
      addToast(`Advanced job search failed: ${(err as Error).message}`, 'error');
    } finally {
      if (scoutAbortRef.current === controller) {
        scoutAbortRef.current = null;
        setIsScouting(false);
      }
    }
  }, [
    campaign,
    interactionData,
    advSearchQuery,
    advSearchLocation,
    advSearchCountry,
    advSearchRadiusKm,
    advSearchProvider,
    advWorkArrangement,
    advTenureType,
    advScheduleType,
    advSeniorityLevel,
    advExperienceYears,
    advExperienceMonths,
    protagonistChar,
    activeRecruiter,
    isViewingPastSnapshot,
    setFocusedMessageId,
    addToast,
  ]);

  const parsedAdvRadiusKm = useMemo(
    () => normalizeRadiusKm(advSearchRadiusKm),
    [advSearchRadiusKm],
  );

  const selectedRadiusPresetValue = useMemo(() => {
    if (parsedAdvRadiusKm === null) return '';
    const matchesPreset = JOB_SEARCH_RADIUS_KM_OPTIONS.some(
      opt => opt.valueKm === parsedAdvRadiusKm,
    );
    return matchesPreset ? String(parsedAdvRadiusKm) : CUSTOM_RADIUS_SELECT_VALUE;
  }, [parsedAdvRadiusKm]);

  const bgStyle: React.CSSProperties = useMemo(() => {
    if (resolvedLocationBackgroundUrl) {
      return {
        backgroundImage: `linear-gradient(135deg, rgba(14, 22, 42, 0.52) 0%, rgba(18, 28, 52, 0.32) 50%, rgba(10, 16, 34, 0.68) 100%), url(${resolvedLocationBackgroundUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      };
    }
    return {
      background:
        'radial-gradient(circle at 22% 35%, rgba(56, 189, 248, 0.22) 0%, rgba(17, 24, 39, 0.88) 55%, #0b1120 100%)',
    };
  }, [resolvedLocationBackgroundUrl]);

  const renderModalPortal = (node: React.ReactNode) => {
    if (typeof document === 'undefined') return node;
    return createPortal(node, document.body);
  };

  const renderCategorizedCompetencyBlocks = (
    competencies: CategorizedCompetencies,
    variant: 'matched' | 'missing',
  ) => {
    const nonEmptyCategories = COMPETENCY_CATEGORY_ORDER.filter(cat => competencies[cat].length > 0);
    if (nonEmptyCategories.length === 0) {
      return <span className="jb-muted-hint">—</span>;
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {nonEmptyCategories.map(cat => {
          const meta = COMPETENCY_CATEGORY_META[cat];
          const items = competencies[cat];
          return (
            <div key={cat}>
              <div style={{ fontSize: '0.72rem', fontWeight: 600, opacity: 0.85, marginBottom: '4px' }}>
                {meta.icon} {meta.shortLabel} ({items.length})
              </div>
              <div className="jb-chip-cloud">
                {items.map(item => (
                  <span
                    key={`${cat}-${item.label}`}
                    className={`jb-skill-chip ${variant} ${item.requirement}`}
                    title={item.requirement === 'required' ? 'Hard Requirement' : 'Preferred / Nice-to-have'}
                  >
                    {variant === 'matched' ? '✓' : '+'} {item.label}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="jb-job-root" style={bgStyle}>
      <div className="jb-deco-grid" aria-hidden />
      <div className="jb-deco-stripe" aria-hidden />

      <input
        ref={resumeUploadInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.rtf,.odt,.txt,.md,.json,.csv,.tex,.html,.log,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        style={{ display: 'none' }}
        onChange={handleUploadResumeFile}
      />

      {/* ─── MAIN SPLIT VIEW: LEFT (RECRUITER SHOWCASE) + RIGHT (JOB BOARD) ─── */}
      <div className="jb-main-grid">
        {/* ═══ LEFT PANEL ═══ */}
        <div className="jb-left-showcase">
          <div className="jb-top-left-pills">
            <button
              type="button"
              className="jb-slanted-info-pill"
              onClick={() => setActiveModal('guide')}
              title="View Job Hunt Campaign Rules & Play Guide"
            >
              <span className="jb-slanted-pill-inner">
                <span className="jb-pill-badge-icon">ℹ️</span>
                <span>Campaign Guide</span>
              </span>
            </button>
            <button
              type="button"
              className="jb-slanted-info-pill"
              onClick={() => setActiveModal('recruiter-select')}
              title="Select which AI Character acts as your Personal Recruiter"
            >
              <span className="jb-slanted-pill-inner">
                <span className="jb-pill-badge-icon">👤</span>
                <span>Active Recruiters</span>
              </span>
            </button>
            <div
              className="jb-timeline-group"
              title="Workspace Snapshot Timeline (Controls Jobs, Resumes, Characters & Messages together)"
            >
              {hasParentBranch && onNavigateToBranchSource && (
                <button
                  type="button"
                  className="jb-slanted-info-pill jb-branch-origin-pill"
                  onClick={onNavigateToBranchSource}
                  title={`Branched from ${parentInteractionDataName || 'Source'} (Click to open parent session)`}
                >
                  <span className="jb-slanted-pill-inner">
                    <span>🌿</span>
                    <span>{parentInteractionDataName || 'Source'}</span>
                  </span>
                </button>
              )}
              <div className="jb-turn-stepper">
                <button type="button" className="jb-step-btn" disabled={!canGoBack} onClick={handleSkipToFirst} title="First workspace turn (⏮)">⏮</button>
                <button type="button" className="jb-step-btn" disabled={!canGoBack} onClick={handleGoBack} title="Previous workspace turn (◀)">◀</button>
                <span className={`jb-turn-counter ${isViewingPastSnapshot ? 'is-past' : ''}`}>
                  {navigableMessages.length > 0 ? `${currentNavIndex + 1}/${navigableMessages.length}` : '0/0'}
                </span>
                <button type="button" className="jb-step-btn" disabled={!canGoForward} onClick={handleGoForward} title="Next workspace turn (▶)">▶</button>
                <button type="button" className="jb-step-btn" disabled={!canGoForward} onClick={handleSkipToLatest} title="Latest workspace turn (⏭)">⏭</button>
              </div>
              {displayedMessage && !isStemDisplayed && (
                <div className="jb-snapshot-actions">
                  <button
                    type="button"
                    className="jb-step-btn"
                    disabled={isBusy}
                    onClick={() => {
                      setFocusedMessageId(null);
                      void branchChat(displayedMessage.id);
                    }}
                    title="Branch Workspace from this Turn"
                  >
                    🌿
                  </button>
                  <button
                    type="button"
                    className="jb-step-btn"
                    disabled={isBusy}
                    onClick={() => {
                      setFocusedMessageId(null);
                      void cloneChat(displayedMessage.id);
                    }}
                    title="Clone Workspace up to this Turn"
                  >
                    ⑂
                  </button>
                  {canDeleteDisplayed && (
                    <button
                      type="button"
                      className="jb-step-btn jb-step-danger"
                      onClick={() => deleteMessage(displayedMessage.id)}
                      title="Delete this Turn"
                    >
                      🗑
                    </button>
                  )}
                  {isMassDeletingDisplayed ? (
                    <>
                      <button type="button" className="jb-step-btn jb-step-confirm" onClick={onMassDeleteConfirm} title="Confirm Rollback">✓</button>
                      <button type="button" className="jb-step-btn" onClick={() => setMassDeleteId(null)} title="Cancel Rollback">✕</button>
                    </>
                  ) : (
                    canDeleteDisplayed && (
                      <button
                        type="button"
                        className="jb-step-btn jb-step-warn"
                        onClick={() => setMassDeleteId(displayedMessage.id)}
                        title="Rollback / Mass Delete Workspace from this Turn onward"
                      >
                        🗑️↓
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="jb-character-stage">
            <div className="jb-character-center-stage">
              <div className="jb-sprite-anchor">
                {activeRecruiter?.url ? (
                  <img
                    src={activeRecruiter.url}
                    alt={activeRecruiterName}
                    crossOrigin="use-credentials"
                    className={`jb-character-sprite ${isLoading || isNarrating ? 'is-speaking' : ''}`}
                    onClick={handleSpriteClick}
                    title={`Click ${activeRecruiterName} to interact`}
                  />
                ) : (
                  <div className="jb-character-placeholder">
                    <span>🕵️‍♀️</span>
                    <p>
                      {activeRecruiter
                        ? activeRecruiterName
                        : 'Add a Character to act as your Personal Recruiter'}
                    </p>
                  </div>
                )}

                <div className="jb-emblem-stack">
                  <div className="jb-emblem-logo">
                    <span className="jb-emblem-sub">LOREREACTOR™ CAREER OPS</span>
                    <span className="jb-emblem-main">HIRE ME!</span>
                  </div>
                </div>

                {hasSpeechBubbleContent && (
                  !isSpeechBubbleHidden ? (
                    <div className="jb-speech-bubble">
                      <div className="jb-speech-bubble-header">
                        <span className="jb-speech-speaker">{activeRecruiterName}</span>
                        <div className="jb-speech-actions">
                          {!isBusy && activeRecruiterLastMessage && onPlayVoice && (
                            <button
                              type="button"
                              className="jb-speech-btn"
                              onClick={() => onPlayVoice(activeRecruiterLastMessage.text, activeRecruiterLastMessage.character)}
                              title={`Play ${activeRecruiterName}'s Voice`}
                            >
                              🔊
                            </button>
                          )}
                          {!isBusy && activeRecruiterLastMessage && (
                            <button
                              type="button"
                              className="jb-speech-btn"
                              onClick={() => onRegenerateFromMessage(activeRecruiterLastMessage.id, interactionData?.protagonistIds || [])}
                              title={`Regenerate ${activeRecruiterName}'s Advice`}
                            >
                              ↻
                            </button>
                          )}
                          <button
                            type="button"
                            className="jb-speech-btn"
                            onClick={() => setIsSpeechBubbleHidden(true)}
                            title="Hide dialogue bubble"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                      <div className="jb-speech-bubble-body message-text">
                        {formatDisplayMessageText(speechBubbleText)}
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="jb-speech-reopen-pill"
                      onClick={() => setIsSpeechBubbleHidden(false)}
                      title={`Show ${activeRecruiterName}'s dialogue bubble`}
                    >
                      <span>💬</span>
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="jb-schedule-banner">
              {activeResumeFile ? (
                <span>
                  {isActiveResumeImage ? '🖼️' : '📄'} Equipped (#{activeResumeFile.fileIndex}/{candidateResumeFiles.length}):{' '}
                  <strong>{getFileBaseName(activeResumeFile.path)}</strong> •{' '}
                  {isActiveResumeImage
                    ? 'Image Resume (Visual)'
                    : `${extractedResume.totalCount} Competencies (${resumeBreakdownText || 'Ready'})`}{' '}
                  • {analyzedJobsCount}/{computedMatches.length} Jobs Analyzed
                </span>
              ) : (
                <span>
                  ⚠️ No Resume Equipped — Click <strong>Resume</strong> below or talk with <strong>{activeRecruiterName}</strong> to analyze jobs!
                </span>
              )}
            </div>
          </div>

          <div className="jb-bottom-dock">
            <button type="button" className={`jb-dock-btn ${activeModal === 'resume' ? 'active' : ''}`} onClick={() => setActiveModal('resume')}>
              <span className="jb-dock-icon">📄</span>
              <span className="jb-dock-label">Resume</span>
            </button>
            <button type="button" className={`jb-dock-btn ${activeModal === 'overlap' ? 'active' : ''}`} onClick={() => setActiveModal('overlap')}>
              <span className="jb-dock-icon">📊</span>
              <span className="jb-dock-label">Skill Overlap</span>
            </button>
            <button type="button" className={`jb-dock-btn ${activeModal === 'mock' ? 'active' : ''}`} onClick={() => setActiveModal('mock')}>
              <span className="jb-dock-icon">🎤</span>
              <span className="jb-dock-label">Mock Interview</span>
            </button>
          </div>
        </div>

        {/* ═══ RIGHT PANEL ═══ */}
        <div className="jb-right-job-panel">
          <div className="jb-job-search-bar">
            <div
              className="jb-search-input-wrap"
              title="Filter saved jobs or type a role/skill (e.g. Roblox Engineer 25 km) and click Scout"
            >
              <span className="jb-search-icon">🔎</span>
              <input
                type="text"
                className="jb-search-input"
                value={jobFilterQuery}
                onChange={e => setJobFilterQuery(e.target.value)}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && !isScouting) {
                    void handleInstantScout();
                  }
                }}
                placeholder="Filter saved jobs or type role to Scout..."
              />
              {jobFilterQuery && (
                <button type="button" className="jb-search-clear" onClick={() => setJobFilterQuery('')} title="Clear search">×</button>
              )}
            </div>

            <div className="jb-quick-scout-wrap">
              <button
                type="button"
                className="jb-quick-scout-btn"
                disabled={isScouting}
                onClick={() => void handleInstantScout()}
                title="Instant Scout live jobs using your search bar / resume and LocationEngine coordinates"
              >
                {isScouting ? '⏳ Scouting...' : '🛰️ Scout'}
              </button>
              <button
                type="button"
                className="jb-quick-scout-btn"
                disabled={isBatchAnalyzing}
                onClick={() => void handleAnalyzeAllJobs()}
                title="Run Option B + Option A (Decision Model) analysis across all jobs"
              >
                {isBatchAnalyzing ? '⏳' : '⚡ Analyze All'}
              </button>
              <button
                type="button"
                className="jb-quick-add-btn"
                onClick={handleOpenAdvancedSearchModal}
                title="Advanced Job Search Query (Provider, Country, Radius in km & Filters)"
              >
                ＋
              </button>
            </div>
          </div>

          <div className="jb-job-tabs">
            <button type="button" className={`jb-job-tab ${activeTab === 'scouted' ? 'active' : ''}`} onClick={() => setActiveTab('scouted')}>
              <span className="jb-job-tab-text">Scouted <small>({tabCounts.scouted})</small></span>
            </button>
            <button type="button" className={`jb-job-tab ${activeTab === 'suggested' ? 'active' : ''}`} onClick={() => setActiveTab('suggested')}>
              <span className="jb-job-tab-text">Suggested <small>({tabCounts.suggested})</small></span>
            </button>
            <button type="button" className={`jb-job-tab ${activeTab === 'applied' ? 'active' : ''}`} onClick={() => setActiveTab('applied')}>
              <span className="jb-job-tab-text">Applied <small>({tabCounts.applied})</small></span>
            </button>
          </div>

          <div className="jb-job-list">
            {filteredMatchesForTab.map((match, idx) => {
              const jobNumber = String(idx + 1).padStart(2, '0');
              const { job, isAnalyzed, matchScore, allMatchedItems, allMissingItems } = match;
              const hasCurrentRecruiterVerdict = Boolean(
                activeRecruiter && job.characterVerdicts?.[activeRecruiter.character.id],
              );
              const confirmedYesCheckCount = BACKGROUND_CHECK_DEFINITIONS.filter(
                def => job.backgroundChecks?.[def.key] === 1,
              ).length;
              const compBadge = formatCompensationAndWorkBadge(
                job.compensationAmount,
                job.compensationCurrency,
                job.workAmount,
                job.workMetric,
              );

              return (
                <div key={job.id} className="jb-job-card">
                  <div className="jb-job-num-col">
                    <span className="jb-job-num">{jobNumber}</span>
                    <span
                      className={`jb-job-match-badge ${
                        !isAnalyzed || matchScore === null
                          ? 'unanalyzed'
                          : matchScore >= 80
                            ? 'high'
                            : matchScore >= 55
                              ? 'med'
                              : 'low'
                      }`}
                    >
                      {isAnalyzed && matchScore !== null ? `${matchScore}%` : '--%'}
                    </span>
                  </div>

                  <div className="jb-job-info-col">
                    <div className="jb-job-title-row">
                      <span className="jb-job-title">{job.title}</span>
                    </div>
                    <div className="jb-job-meta-row">
                      {job.organizationUrl ? (
                        <button
                          type="button"
                          className="jb-job-organization-tag is-link"
                          onClick={e => handleOpenExternalLink(e, job.organizationUrl)}
                          title={`Open ${job.organization} website: ${job.organizationUrl}`}
                        >
                          🏛️ {job.organization} ↗
                        </button>
                      ) : (
                        <span className="jb-job-organization-tag">🏛️ {job.organization}</span>
                      )}
                      <span className="jb-job-loc-tag">📍 {job.location}</span>
                      <span className="jb-job-arrangement-tag">{formatWorkArrangementBadge(job.workArrangement)}</span>
                      <span className="jb-job-tenure-tag">{formatTenureBadge(job.tenureType)}</span>
                      <span className="jb-job-schedule-tag">{formatScheduleBadge(job.scheduleType)}</span>
                      <span className="jb-job-arrangement-tag">{formatSeniorityBadge(job.seniorityLevel)}</span>
                      <span className="jb-job-tenure-tag">{formatWorkExperienceBadge(job.experienceYears, job.experienceMonths)}</span>
                      {compBadge && <span className="jb-job-salary-tag">💰 {compBadge}</span>}
                      {job.applyUrl && (
                        <button
                          type="button"
                          className="jb-job-link-tag"
                          onClick={e => handleOpenExternalLink(e, job.applyUrl)}
                          title={`Open job listing in browser: ${job.applyUrl}`}
                        >
                          🔗 {job.source === 'Demo' || job.source === 'Manual' ? 'Listing' : job.source} ↗
                        </button>
                      )}
                      {confirmedYesCheckCount > 0 && (
                        <span className="jb-job-mock-tag" title="Present Background Checks required for this job">
                          ⚖️ {confirmedYesCheckCount} Check{confirmedYesCheckCount > 1 ? 's' : ''}
                        </span>
                      )}
                      {hasCurrentRecruiterVerdict && (
                        <span className="jb-job-mock-tag">💬 {activeRecruiterName} Verdict</span>
                      )}
                      {job.mockInterviewCleared && (
                        <span className="jb-job-mock-tag">🎤 Mock Drilled</span>
                      )}
                    </div>

                    {isAnalyzed && (allMatchedItems.length > 0 || allMissingItems.length > 0) && (
                      <div className="jb-job-skills-row">
                        {allMatchedItems.slice(0, 4).map(item => {
                          const catIcon = COMPETENCY_CATEGORY_META[getCompetencyCategoryByLabel(item.label)].icon;
                          return (
                            <span
                              key={item.label}
                              className={`jb-skill-chip matched ${item.requirement}`}
                              title={item.requirement === 'preferred' ? 'Preferred' : 'Required'}
                            >
                              ✓ {catIcon} {item.label}
                            </span>
                          );
                        })}
                        {allMissingItems.slice(0, 2).map(item => {
                          const catIcon = COMPETENCY_CATEGORY_META[getCompetencyCategoryByLabel(item.label)].icon;
                          return (
                            <span
                              key={item.label}
                              className={`jb-skill-chip missing ${item.requirement}`}
                              title={item.requirement === 'preferred' ? 'Preferred' : 'Required'}
                            >
                              + {catIcon} {item.label}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="jb-job-action-col">
                    <button
                      type="button"
                      className="jb-enter-btn"
                      onClick={() => handleEnterJob(job.id)}
                      title="Enter Job Briefing"
                    >
                      <span>Enter</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredMatchesForTab.length === 0 && (
              <div className="jb-empty-jobs">
                <span className="jb-empty-icon">
                  {jobFilterQuery ? '🔎' : activeTab === 'applied' ? '🏆' : '🛰️'}
                </span>
                <p>
                  {jobFilterQuery ? (
                    `No saved jobs in "${activeTab}" match "${jobFilterQuery}". Clear the filter to revisit saved jobs, or Scout this query!`
                  ) : (
                    <>
                      {activeTab === 'scouted' && 'No scouted jobs in this tab. Click "🛰️ Scout" or "＋" for Advanced Search Query!'}
                      {activeTab === 'suggested' && `No Suggested jobs yet. Analyze jobs or ask ${activeRecruiterName} to evaluate a job!`}
                      {activeTab === 'applied' && 'You have not applied to any jobs yet. Enter a job and click Apply Now!'}
                    </>
                  )}
                </p>
                {jobFilterQuery ? (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="jb-cta-btn"
                      disabled={isScouting}
                      onClick={() => void handleInstantScout()}
                    >
                      {isScouting ? '⏳ Scouting...' : `🛰️ Scout "${jobFilterQuery.trim()}"`}
                    </button>
                    <button type="button" className="jb-cta-btn" onClick={() => setJobFilterQuery('')}>
                      Clear Filter (Show Saved Jobs)
                    </button>
                  </div>
                ) : activeTab === 'applied' ? (
                  <button
                    type="button"
                    className="jb-cta-btn"
                    onClick={() => setActiveModal('overlap')}
                  >
                    📊 View Skill Overlap
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="jb-cta-btn"
                      disabled={isScouting}
                      onClick={() => void handleInstantScout()}
                    >
                      {isScouting ? '⏳ Scouting...' : '🛰️ Scout New Jobs'}
                    </button>
                    <button
                      type="button"
                      className="jb-cta-btn"
                      onClick={handleOpenAdvancedSearchModal}
                    >
                      ＋ Advanced Search
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ═══ MODAL 0: CAMPAIGN PLAY GUIDE ═══ */}
      {activeModal === 'guide' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">CAMPAIGN PLAY GUIDE</span>
                  <h2>ℹ️ How the Career Ops Campaign Works</h2>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>
              <div className="modal-body jb-modal-body">
                <div className="jb-briefing-card">
                  <span className="jb-section-title">1. 📄 Equip Your Resume, Instant Scout & Advanced Search</span>
                  <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                    Drop or upload your resumes (PDF, Word, Images, RTF, Markdown, or Text) in <code>interactionData.fileHistories</code> and click <strong>🛰️ Scout</strong> for zero-config scouting, or click <strong>＋</strong> to run an <strong>Advanced Search Query</strong> across JSearch, Google Jobs, LinkedIn Jobs, Indeed Jobs, and Glassdoor Jobs with kilometer (<code>km</code>) radius and classification filters!
                  </p>
                </div>
                <div className="jb-briefing-card">
                  <span className="jb-section-title">2. ⚡ 12-Category Required vs. Preferred Analysis</span>
                  <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                    All scouted jobs start unanalyzed (<code>--%</code>). Click <strong>⚡ Analyze Job</strong>, <strong>⚡ Analyze All</strong>, or <strong>🔍 Ask {activeRecruiterName} Verdict</strong> to compute requirement-weighted overlap across 12 categories (⚙️ Technical, 🧰 Tools, 🏅 Certifications, 🏗️ Methodologies, 👑 Leadership, 🤝 Collaboration, 🧠 Cognitive, 🚀 Execution, 🌱 Adaptability, ✍️ Written, 🗣️ Verbal, 🌐 Languages), infer background checks, and blend Decision Model scoring!
                  </p>
                </div>
                <div className="jb-briefing-card">
                  <span className="jb-section-title">3. ⚖️ Background Check Intelligence (Present / Unknown / Not-Present)</span>
                  <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                    Every job briefing displays a read-only readout of 17 ordered background check categories (ordered from highest real-world likelihood to lowest): <strong>Present</strong>, <strong>Unknown</strong>, and <strong>Not-Present</strong>, inferred from canon job intelligence and recruiter analysis.
                  </p>
                </div>
                <div className="jb-briefing-card">
                  <span className="jb-section-title">4. 👤 Per-Character Recruiter Verdicts & 🎤 Mock Interviews</span>
                  <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                    Each AI Character stores their own independent verdict on every job under <code>characterVerdicts[characterId]</code> in <code>lorereactor/job_campaign.json</code>. Launch a <strong>Mock Interview</strong> to drill your top overlapping competencies!
                  </p>
                </div>
              </div>
              <div className="jb-modal-footer">
                <button type="button" className="jb-action-btn primary" onClick={() => setActiveModal(null)}>
                  Got It, Sensei!
                </button>
              </div>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 1: JOB BRIEFING DOSSIER MODAL ═══ */}
      {activeModal === 'briefing' &&
        selectedJobMatch &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card jb-briefing-modal" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">JOB BRIEFING</span>
                  <h2>{selectedJobMatch.job.title}</h2>
                  <p className="jb-modal-sub">
                    🏛️ <strong>{selectedJobMatch.job.organization}</strong> • 📍 {selectedJobMatch.job.location} •{' '}
                    {formatWorkArrangementBadge(selectedJobMatch.job.workArrangement)} •{' '}
                    {formatTenureBadge(selectedJobMatch.job.tenureType)} •{' '}
                    {formatScheduleBadge(selectedJobMatch.job.scheduleType)} •{' '}
                    {formatSeniorityBadge(selectedJobMatch.job.seniorityLevel)} •{' '}
                    {formatWorkExperienceBadge(selectedJobMatch.job.experienceYears, selectedJobMatch.job.experienceMonths)}
                    {formatCompensationAndWorkBadge(
                      selectedJobMatch.job.compensationAmount,
                      selectedJobMatch.job.compensationCurrency,
                      selectedJobMatch.job.workAmount,
                      selectedJobMatch.job.workMetric,
                    )
                      ? ` • 💰 ${formatCompensationAndWorkBadge(
                          selectedJobMatch.job.compensationAmount,
                          selectedJobMatch.job.compensationCurrency,
                          selectedJobMatch.job.workAmount,
                          selectedJobMatch.job.workMetric,
                        )}`
                      : ''}{' '}
                    • {selectedJobMatch.job.source}
                  </p>
                </div>
                <div className="jb-briefing-score-orb">
                  <span className="jb-orb-num">
                    {selectedJobMatch.isAnalyzed && selectedJobMatch.matchScore !== null
                      ? `${selectedJobMatch.matchScore}%`
                      : '--%'}
                  </span>
                  <span className="jb-orb-label">MATCH</span>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>

              <div className="modal-body jb-modal-body">
                <div className="jb-job-status-bar">
                  <div className="jb-status-pills" style={{ flexWrap: 'wrap' }}>
                    {(['scouted', 'suggested', 'applied'] as const).map(tabKey => {
                      const isCurrentTab = selectedJobMatch.job.status === tabKey;
                      return (
                        <button
                          key={tabKey}
                          type="button"
                          className={`jb-status-pill ${isCurrentTab ? 'active' : ''}`}
                          onClick={() => handleMoveJobToTab(selectedJobMatch.job.id, tabKey)}
                          title={`Move job to ${formatJobStatusBadge(tabKey)}`}
                        >
                          {formatJobStatusBadge(tabKey)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="jb-status-pills" style={{ flexWrap: 'wrap' }}>
                    {selectedJobMatch.job.organizationUrl && (
                      <button
                        type="button"
                        className="jb-status-pill"
                        onClick={e => handleOpenExternalLink(e, selectedJobMatch.job.organizationUrl)}
                        title={`Open ${selectedJobMatch.job.organization} website: ${selectedJobMatch.job.organizationUrl}`}
                      >
                        🌐 Website ↗
                      </button>
                    )}
                    {selectedJobMatch.job.googleJobsUrl &&
                      selectedJobMatch.job.googleJobsUrl !== selectedJobMatch.job.applyUrl && (
                        <button
                          type="button"
                          className="jb-status-pill"
                          onClick={e => handleOpenExternalLink(e, selectedJobMatch.job.googleJobsUrl)}
                          title={`View on Google Jobs: ${selectedJobMatch.job.googleJobsUrl}`}
                        >
                          🔎 Google Jobs ↗
                        </button>
                      )}
                    <button
                      type="button"
                      className="jb-status-pill"
                      disabled={isAnalyzingJobId === selectedJobMatch.job.id}
                      onClick={() => void handleAnalyzeSingleJob(selectedJobMatch.job, false)}
                      title="Analyze this job using your resume, conversation history, and Decision Model"
                    >
                      {isAnalyzingJobId === selectedJobMatch.job.id ? '⏳ Analyzing...' : '⚡ Analyze Job'}
                    </button>
                    <button
                      type="button"
                      className="jb-status-pill danger"
                      onClick={() => handleDeleteJob(selectedJobMatch.job.id)}
                      title="Delete this job"
                    >
                      🗑 Delete
                    </button>
                  </div>
                </div>

                {selectedJobMatch.job.applyOptions && selectedJobMatch.job.applyOptions.length > 0 && (
                  <div className="jb-briefing-card">
                    <span className="jb-section-title">
                      🔗 Application Portals ({selectedJobMatch.job.applyOptions.length})
                    </span>
                    <div className="jb-chip-cloud">
                      {selectedJobMatch.job.applyOptions.map(opt => (
                        <button
                          key={opt.url}
                          type="button"
                          className="jb-status-pill"
                          onClick={e => handleOpenExternalLink(e, opt.url)}
                          title={opt.url}
                        >
                          🔗 {opt.label}{opt.isDirect ? ' (Direct)' : ''} ↗
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="jb-briefing-grid">
                  <div className="jb-briefing-card">
                    <span className="jb-section-title">
                      🟢 Overlapping Strengths ({selectedJobMatch.allMatchedLabels.length})
                    </span>
                    {renderCategorizedCompetencyBlocks(selectedJobMatch.matchedCompetencies, 'matched')}
                  </div>
                  <div className="jb-briefing-card">
                    <span className="jb-section-title">
                      🟡 Missing / Stretch Requirements ({selectedJobMatch.allMissingLabels.length})
                    </span>
                    {renderCategorizedCompetencyBlocks(selectedJobMatch.missingCompetencies, 'missing')}
                  </div>
                </div>

                <div className="jb-briefing-section">
                  <span className="jb-section-title">📋 Job Description</span>
                  <div className="jb-description-box">{selectedJobMatch.job.description}</div>
                </div>

                <div className="jb-briefing-card">
                  <span className="jb-section-title">🛡️ Background Check Intelligence</span>
                  <div className="jb-bg-check-grid">
                    {BACKGROUND_CHECK_DEFINITIONS.map((def, orderIdx) => {
                      const val: tristateInteger = selectedJobMatch.job.backgroundChecks?.[def.key] ?? 0;
                      const stateClass = val === 1 ? 'is-yes' : val === -1 ? 'is-no' : 'is-unknown';
                      return (
                        <div
                          key={def.key}
                          className={`jb-bg-check-chip is-readonly ${stateClass}`}
                          title={`${orderIdx + 1}. ${def.label}: ${def.description} (${formatTristateStatusLabel(val)})`}
                        >
                          <span>{def.icon} {def.shortLabel}</span>
                          <span className="jb-bg-check-state">{formatTristateStatusLabel(val)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {compiledActiveRecruiterVerdict && (
                  <div className="jb-recruiter-note-box">
                    <span className="jb-section-title">💬 {activeRecruiterName}&apos;s Verdict</span>
                    <div className="jb-recruiter-verdict-body message-text">
                      {formatDisplayMessageText(compiledActiveRecruiterVerdict)}
                    </div>
                  </div>
                )}

                {otherCharacterVerdictsForSelectedJob.map(entry => (
                  <div key={entry.characterId} className="jb-recruiter-note-box">
                    <span className="jb-section-title">💬 {entry.characterName}&apos;s Verdict</span>
                    <div className="jb-recruiter-verdict-body message-text">
                      {formatDisplayMessageText(entry.compiledVerdict)}
                    </div>
                  </div>
                ))}

                {selectedJobMatch.job.organizationInfo && (
                  <div className="jb-briefing-section">
                    <span className="jb-section-title">🏛️ Organization Intelligence</span>
                    <div className="jb-description-box">{selectedJobMatch.job.organizationInfo}</div>
                  </div>
                )}
              </div>

              <div className="jb-modal-footer jb-briefing-footer">
                <div className="jb-briefing-footer-row">
                  <button
                    type="button"
                    className="jb-action-btn secondary"
                    onClick={() => void handleAskRecruiterToEvaluateJob(selectedJobMatch)}
                  >
                    <span>🔍 Ask {activeRecruiterName} Verdict</span>
                  </button>
                  <button
                    type="button"
                    className="jb-action-btn secondary"
                    onClick={() => void handleAskRecruiterToTailorResume(selectedJobMatch)}
                  >
                    <span>🛠️ Tailor Resume</span>
                  </button>
                </div>
                <div className="jb-briefing-footer-row">
                  <button
                    type="button"
                    className="jb-action-btn accent"
                    onClick={() => {
                      setMockFocusMode('job_specific');
                      void handleStartMockInterview(selectedJobMatch);
                    }}
                  >
                    <span>🎤 Mock Interview Job</span>
                  </button>
                  <button
                    type="button"
                    className="jb-action-btn primary"
                    onClick={() => handleApplyToJob(selectedJobMatch)}
                  >
                    <span>🚀 Apply Now</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 2: ADVANCED JOB SEARCH QUERY MODAL (＋ BUTTON) ═══ */}
      {activeModal === 'advanced-search' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div
              className="modal-content jb-modal-card"
              onClick={e => e.stopPropagation()}
              onKeyDown={e => {
                e.stopPropagation();
                if (
                  e.key === 'Enter' &&
                  !isScouting &&
                  (e.target as HTMLElement)?.tagName === 'INPUT'
                ) {
                  void handleExecuteAdvancedSearch();
                }
              }}
            >
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">ADVANCED SEARCH QUERY</span>
                  <h2>🛰️ Configure Live Job Search</h2>
                  <p className="jb-modal-sub">
                    Target specific job APIs, geographic radius in kilometers (<code>km</code>), country, work arrangement, seniority, and experience filters.
                  </p>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>

              <div className="modal-body jb-modal-body">
                <div className="jb-api-status-strip" style={{ margin: 0 }}>
                  <span>
                    🔑{' '}
                    {activeApiKeyContainer
                      ? `${activeApiKeyContainer.name}: `
                      : 'Active Job APIs: '}
                    <strong>
                      {configuredApiProviders.length > 0
                        ? configuredApiProviders.join(' • ')
                        : 'None configured in active API Key Container'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    className="jb-inline-link-btn"
                    onClick={() => {
                      setActiveModal(null);
                      entityModals.onOpenModal(
                        'applicationProgrammingInterfaceKeyContainer',
                        activeApiKeyContainer ?? undefined,
                      );
                    }}
                  >
                    {activeApiKeyContainer
                      ? 'Edit API Key Container →'
                      : 'Create API Key Container →'}
                  </button>
                </div>

                <div className="jb-custom-job-form" style={{ marginTop: 0, borderTop: 'none', paddingTop: 0 }}>
                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Search Query / Target Role *</label>
                      <input
                        type="text"
                        className="editor-input"
                        value={advSearchQuery}
                        onChange={e => setAdvSearchQuery(e.target.value)}
                        placeholder="e.g. Machine Learning Engineer, Roblox Luau Developer"
                      />
                    </div>
                    <div>
                      <label className="editor-label">Job Search API Provider</label>
                      <select
                        className="editor-select"
                        value={advSearchProvider}
                        onChange={e => setAdvSearchProvider(e.target.value as JobSearchProvider)}
                      >
                        {JOB_SEARCH_PROVIDERS.map(p => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Geographic Location</label>
                      <input
                        type="text"
                        className="editor-input"
                        value={advSearchLocation}
                        onChange={e => setAdvSearchLocation(e.target.value)}
                        placeholder="Auto-Detect via LocationEngine (e.g. Kuala Lumpur)"
                      />
                    </div>
                    <div>
                      <label className="editor-label">Country / Region</label>
                      <select
                        className="editor-select"
                        value={advSearchCountry}
                        onChange={e => setAdvSearchCountry(e.target.value)}
                      >
                        {JOB_SEARCH_COUNTRIES.map(c => (
                          <option key={c.code || 'auto'} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Search Radius / Distance (km)</label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        step={1}
                        className="editor-input"
                        value={advSearchRadiusKm}
                        onChange={e => setAdvSearchRadiusKm(e.target.value)}
                        placeholder="Any distance (e.g. 25)"
                      />
                    </div>
                    <div>
                      <label className="editor-label">Quick Radius Preset (km)</label>
                      <select
                        className="editor-select"
                        value={selectedRadiusPresetValue}
                        onChange={e => {
                          const val = e.target.value;
                          if (val === CUSTOM_RADIUS_SELECT_VALUE) return;
                          setAdvSearchRadiusKm(val);
                        }}
                      >
                        {JOB_SEARCH_RADIUS_KM_OPTIONS.map(opt => (
                          <option
                            key={opt.valueKm === null ? 'any' : String(opt.valueKm)}
                            value={opt.valueKm === null ? '' : String(opt.valueKm)}
                          >
                            {opt.label}
                          </option>
                        ))}
                        {selectedRadiusPresetValue === CUSTOM_RADIUS_SELECT_VALUE &&
                          parsedAdvRadiusKm !== null && (
                            <option value={CUSTOM_RADIUS_SELECT_VALUE}>
                              📏 Custom Distance ({parsedAdvRadiusKm} km)
                            </option>
                          )}
                      </select>
                    </div>
                  </div>

                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Work Arrangement</label>
                      <select
                        className="editor-select"
                        value={advWorkArrangement}
                        onChange={e => setAdvWorkArrangement(e.target.value as 'all' | WorkArrangement)}
                      >
                        <option value="all">🌐 All Arrangements</option>
                        <option value="remote">🌐 Remote</option>
                        <option value="hybrid">🔄 Hybrid</option>
                        <option value="onsite">🏢 On-Site</option>
                      </select>
                    </div>
                    <div>
                      <label className="editor-label">Tenure Category</label>
                      <select
                        className="editor-select"
                        value={advTenureType}
                        onChange={e => setAdvTenureType(e.target.value as 'all' | JobTenureType)}
                      >
                        <option value="all">🛡️ All Tenures</option>
                        <option value="permanent">🛡️ Permanent</option>
                        <option value="contract">📜 Contract</option>
                      </select>
                    </div>
                  </div>

                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Schedule Category</label>
                      <select
                        className="editor-select"
                        value={advScheduleType}
                        onChange={e => setAdvScheduleType(e.target.value as 'all' | JobScheduleType)}
                      >
                        <option value="all">⏱️ All Schedules</option>
                        <option value="full-time">⏱️ Full-Time</option>
                        <option value="part-time">⏳ Part-Time</option>
                      </select>
                    </div>
                    <div>
                      <label className="editor-label">Seniority Level</label>
                      <select
                        className="editor-select"
                        value={advSeniorityLevel}
                        onChange={e => setAdvSeniorityLevel(e.target.value as 'all' | JobSeniorityLevel)}
                      >
                        <option value="all">⚡ All Seniority Levels</option>
                        <option value="junior">🌱 Junior</option>
                        <option value="mid">⚡ Mid</option>
                        <option value="senior">👑 Senior</option>
                      </select>
                    </div>
                  </div>

                  <div className="editor-row">
                    <div>
                      <label className="editor-label">Work Experience — Number Of Years (Optional)</label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        className="editor-input"
                        value={advExperienceYears}
                        onChange={e => setAdvExperienceYears(e.target.value)}
                        placeholder="Any (e.g. 0, 2, 5)"
                      />
                    </div>
                    <div>
                      <label className="editor-label">Work Experience — Number Of Months (Optional)</label>
                      <input
                        type="number"
                        min={0}
                        max={11}
                        className="editor-input"
                        value={advExperienceMonths}
                        onChange={e => setAdvExperienceMonths(e.target.value)}
                        placeholder="Any (0 – 11)"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="jb-modal-footer">
                <button
                  type="button"
                  className="jb-action-btn secondary"
                  disabled={isScouting}
                  onClick={handleResetAdvancedSearchFilters}
                >
                  Reset Filters
                </button>
                <button
                  type="button"
                  className="jb-action-btn secondary"
                  onClick={() => setActiveModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="jb-action-btn primary"
                  disabled={isScouting}
                  onClick={() => void handleExecuteAdvancedSearch()}
                >
                  {isScouting ? '⏳ Scouting Jobs...' : '🛰️ Scout Jobs'}
                </button>
              </div>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 3: RESUME LOADOUT & EDITOR ═══ */}
      {activeModal === 'resume' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card jb-briefing-modal" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <FileDropArea
                onDropFiles={files => void handleEquipResumeFiles(files)}
                acceptedTypes={RESUME_ACCEPTED_FILE_CATEGORIES}
                overlayTitle={
                  !isCreatingNewResume && activeResumeFile
                    ? `Drop File to Replace #${activeResumeFile.fileIndex} (${getFileBaseName(activeResumeFile.path)})`
                    : 'Drop File to Add New Resume'
                }
                overlaySubtitle="Supports PDF, Word (.docx, .doc), Images (PNG/JPG/WebP), RTF, ODT, Markdown & Text"
                style={{ height: 'auto', maxHeight: 'inherit' }}
              >
                <div className="jb-modal-header">
                  <div className="jb-modal-header-title">
                    <span className="jb-modal-tag">RESUME LOADOUT</span>
                    <h2>📄 Equip & Tailor Your Resumes</h2>
                    <p className="jb-modal-sub">
                      Select an existing resume to replace it when uploading/dropping a file (PDF, Word, Image, or Text), or select <strong>＋ Add New Resume...</strong> to add another resume to <code>interactionData.fileHistories</code>!
                    </p>
                  </div>
                  <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
                </div>

                <div className="modal-body jb-modal-body">
                  <div className="jb-resume-toolbar">
                    <div className="jb-resume-selector-group">
                      <label className="editor-label">
                        Selected Resume Slot ({candidateResumeFiles.length} in workspace):
                      </label>
                      <select
                        className="editor-select"
                        value={isCreatingNewResume || !activeResumeFile ? NEW_RESUME_SELECT_VALUE : activeResumeFile.fileIndex}
                        onChange={e => {
                          const val = e.target.value;
                          if (val === NEW_RESUME_SELECT_VALUE) {
                            handleStartCreateNewResumeSlot();
                            return;
                          }
                          setIsCreatingNewResume(false);
                          setIsConfirmingDeleteResume(false);
                          if (!campaign) return;
                          persistCampaign({ ...campaign, activeResumeFileIndex: val || '' });
                        }}
                      >
                        {candidateResumeFiles.map(f => (
                          <option key={f.fileIndex} value={f.fileIndex}>
                            #{f.fileIndex} — {f.path}
                          </option>
                        ))}
                        <option value={NEW_RESUME_SELECT_VALUE}>＋ Add New Resume...</option>
                      </select>
                    </div>

                    <div className="jb-resume-upload-btns">
                      <button type="button" className="jb-action-btn secondary" onClick={handleStartCreateNewResumeSlot}>
                        ＋ New Resume
                      </button>
                      <button
                        type="button"
                        className="jb-action-btn secondary"
                        onClick={() => resumeUploadInputRef.current?.click()}
                      >
                        {!isCreatingNewResume && activeResumeFile
                          ? `📤 Upload to Replace #${activeResumeFile.fileIndex}`
                          : '📤 Upload New Resume'}
                      </button>
                      {!isCreatingNewResume && activeResumeFile && (
                        isConfirmingDeleteResume ? (
                          <>
                            <button
                              type="button"
                              className="jb-status-pill danger"
                              onClick={() => void handleDeleteActiveResume()}
                              title={`Confirm deleting #${activeResumeFile.fileIndex} (${activeResumeFile.path})`}
                            >
                              ✓ Confirm Delete #{activeResumeFile.fileIndex}
                            </button>
                            <button
                              type="button"
                              className="jb-status-pill"
                              onClick={() => setIsConfirmingDeleteResume(false)}
                              title="Cancel Delete"
                            >
                              ✕ Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="jb-status-pill danger"
                            onClick={() => setIsConfirmingDeleteResume(true)}
                            title={`Delete #${activeResumeFile.fileIndex} (${activeResumeFile.path})`}
                          >
                            🗑 Delete
                          </button>
                        )
                      )}
                      {!isActiveResumeReadOnly && (
                        <button type="button" className="jb-action-btn accent" onClick={() => setIsEditingResume(v => !v)}>
                          {isEditingResume ? '👁️ Preview Competencies' : '✎ Edit Resume Text'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isCreatingNewResume && (
                    <div className="editor-row-full">
                      <label className="editor-label">New Resume Filename (for manual text save):</label>
                      <input
                        type="text"
                        className="editor-input"
                        value={newResumeFileName}
                        onChange={e => setNewResumeFileName(e.target.value)}
                        onKeyDown={e => e.stopPropagation()}
                        placeholder="e.g. Resume_2.md"
                      />
                    </div>
                  )}

                  {!isActiveResumeImage && (
                    <div className="jb-briefing-card">
                      <span className="jb-section-title">
                        ⚡ Detected Resume Competencies ({extractedResume.totalCount})
                      </span>
                      {extractedResume.totalCount > 0 ? (
                        renderCategorizedCompetencyBlocks(extractedResume.byCategory, 'matched')
                      ) : (
                        <span className="jb-muted-hint">
                          {!isCreatingNewResume && activeResumeFile
                            ? isActiveResumeBinaryDocument
                              ? `Drag & drop a file anywhere here to replace #${activeResumeFile.fileIndex} (${getFileBaseName(activeResumeFile.path)})!`
                              : `Drag & drop a file anywhere here to replace #${activeResumeFile.fileIndex} (${getFileBaseName(activeResumeFile.path)}), or edit below!`
                            : 'Drag & drop a PDF, Word, Image, or text resume anywhere into this modal, or paste below, to add a new resume!'}
                        </span>
                      )}
                    </div>
                  )}

                  {isActiveResumePdf && activeResumeRawDataUrl && activeResumeFile && (
                    <PdfResumePreview
                      dataUrl={activeResumeRawDataUrl}
                      fileName={getFileBaseName(activeResumeFile.path)}
                    />
                  )}

                  {isActiveResumeImage && activeResumeRawDataUrl && activeResumeFile && (
                    <div className="jb-briefing-section">
                      <span className="jb-section-title">
                        🖼️ Image Resume Preview — #{activeResumeFile.fileIndex} {getFileBaseName(activeResumeFile.path)}
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'center',
                          padding: '12px',
                          borderRadius: '8px',
                          background: 'rgba(15, 23, 42, 0.55)',
                          border: '1px solid rgba(148, 163, 184, 0.2)',
                          maxHeight: '460px',
                          overflow: 'auto',
                        }}
                      >
                        <img
                          src={activeResumeRawDataUrl}
                          alt={getFileBaseName(activeResumeFile.path)}
                          style={{
                            maxWidth: '100%',
                            height: 'auto',
                            objectFit: 'contain',
                            borderRadius: '6px',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {!isActiveResumeReadOnly && (
                    <div className="jb-briefing-section">
                      <span className="jb-section-title">
                        {!isCreatingNewResume && activeResumeFile
                          ? `📝 #${activeResumeFile.fileIndex} ${activeResumeFile.path} (Selected — Uploading/Saving Replaces This Resume)`
                          : `📝 New Resume Slot (${newResumeFileName || 'Resume.md'})`}
                      </span>
                      <textarea
                        className="editor-textarea jb-resume-textarea"
                        rows={12}
                        value={resumeDraft}
                        onChange={e => {
                          setResumeDraft(e.target.value);
                          if (!isEditingResume) setIsEditingResume(true);
                        }}
                        onKeyDown={e => e.stopPropagation()}
                        placeholder="Drag & drop a PDF, Word (.docx), Image, or Markdown resume anywhere in this window, or paste your resume text here..."
                      />
                    </div>
                  )}
                </div>

                <div className="jb-modal-footer">
                  <button
                    type="button"
                    className="jb-action-btn secondary"
                    onClick={async () => {
                      if (!activeResumeFile) {
                        addToast('Save or select a resume first!', 'info');
                        return;
                      }
                      const campaignRef = campaignFileEntry
                        ? `[File #${campaignFileEntry.fileIndex}] (${JOB_CAMPAIGN_STORAGE_PATH})`
                        : JOB_CAMPAIGN_STORAGE_PATH;
                      const apiBriefing = [
                        `[Resume Critique Context]`,
                        `- Equipped Resume: [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`,
                        `- Job Campaign File: ${campaignRef}`,
                        `- Instructions: Critique the candidate's resume across all 12 competency pillars (strengths, weak spots, bullet-point improvements) and highlight which scouted jobs in ${campaignRef} they should prioritize.`,
                      ].join('\n');
                      const queryParams = new URLSearchParams({
                        action: 'critique_resume',
                        resume_file_index: activeResumeFile.fileIndex,
                      });
                      setActiveModal(null);
                      await dispatchRecruiterPrompt(
                        `Could you review my resume (${getFileBaseName(activeResumeFile.path)}) and let me know its strengths, weak spots, and which jobs on my board I should prioritize?`,
                        apiBriefing,
                        queryParams.toString(),
                      );
                    }}
                  >
                    💬 Ask {activeRecruiterName} to Critique Resume
                  </button>
                  {!isActiveResumeReadOnly && (
                    <button type="button" className="jb-action-btn primary" onClick={() => void handleSaveResumeDraft()}>
                      {!isCreatingNewResume && activeResumeFile
                        ? `💾 Save & Replace #${activeResumeFile.fileIndex}`
                        : '💾 Save & Add New Resume'}
                    </button>
                  )}
                </div>
              </FileDropArea>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 4: MARKET COMPETENCY OVERLAP MATRIX ═══ */}
      {activeModal === 'overlap' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card jb-briefing-modal" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">COMPETENCY OVERLAP INTELLIGENCE</span>
                  <h2>📊 Most Common & Overlapping Competencies</h2>
                  <p className="jb-modal-sub">Aggregated across {analyzedJobsCount} analyzed job(s)</p>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>

              <div className="modal-body jb-modal-body">
                {analyzedJobsCount === 0 ? (
                  <div className="jb-briefing-card">
                    <span className="jb-section-title">⚡ No Jobs Analyzed Yet</span>
                    <p className="jb-muted-hint" style={{ marginBottom: '12px' }}>
                      Competency overlap is computed strictly from analyzed jobs. Click below to analyze all current jobs using your equipped resume, conversation history, and Decision Model!
                    </p>
                    <button type="button" className="jb-action-btn accent" disabled={isBatchAnalyzing} onClick={() => void handleAnalyzeAllJobs()}>
                      {isBatchAnalyzing ? '⏳ Analyzing All Jobs...' : '⚡ Analyze All Jobs Now'}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="jb-status-pills" style={{ marginBottom: '12px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={`jb-status-pill ${overlapCategoryFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setOverlapCategoryFilter('all')}
                      >
                        🌐 All ({fullMarketOverlapList.length})
                      </button>
                      {COMPETENCY_CATEGORY_ORDER.map(cat => {
                        const meta = COMPETENCY_CATEGORY_META[cat];
                        const catCount = fullMarketOverlapList.filter(item => item.category === cat).length;
                        return (
                          <button
                            key={cat}
                            type="button"
                            className={`jb-status-pill ${overlapCategoryFilter === cat ? 'active' : ''}`}
                            onClick={() => setOverlapCategoryFilter(cat)}
                          >
                            {meta.icon} {meta.shortLabel} ({catCount})
                          </button>
                        );
                      })}
                    </div>

                    <div className="jb-briefing-grid">
                      <div className="jb-briefing-card">
                        <span className="jb-section-title">🟢 Your Top Overlapping Strengths</span>
                        <div className="jb-overlap-bars">
                          {topOverlappingSkills.length > 0 ? (
                            topOverlappingSkills.map(item => (
                              <div key={item.skill} className="jb-overlap-row">
                                <div className="jb-overlap-row-top">
                                  <strong>✓ {item.categoryIcon} {item.skill}</strong>
                                  <span>
                                    {item.jobCount}/{analyzedJobsCount} analyzed jobs ({item.requiredJobCount} Req, {item.preferredJobCount} Pref)
                                  </span>
                                </div>
                                <div className="jb-overlap-track">
                                  <div
                                    className={`jb-overlap-fill ${item.inResume ? 'required' : 'missing required'}`}
                                    style={{
                                      width: `${analyzedJobsCount > 0 ? (item.requiredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                      display: 'inline-block',
                                    }}
                                  />
                                  <div
                                    className={`jb-overlap-fill ${item.inResume ? 'preferred' : 'missing preferred'}`}
                                    style={{
                                      width: `${analyzedJobsCount > 0 ? (item.preferredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                      display: 'inline-block',
                                    }}
                                  />
                                </div>
                              </div>
                            ))
                          ) : (
                            <p className="jb-muted-hint">No overlapping competencies matched yet in this category.</p>
                          )}
                        </div>
                      </div>

                      <div className="jb-briefing-card">
                        <span className="jb-section-title">🟡 Most Frequent Missing Competencies</span>
                        <div className="jb-overlap-bars">
                          {topMissingSkills.length > 0 ? (
                            topMissingSkills.map(item => (
                              <div key={item.skill} className="jb-overlap-row">
                                <div className="jb-overlap-row-top">
                                  <strong>+ {item.categoryIcon} {item.skill}</strong>
                                  <span>
                                    {item.jobCount}/{analyzedJobsCount} analyzed jobs ({item.requiredJobCount} Req, {item.preferredJobCount} Pref)
                                  </span>
                                </div>
                                <div className="jb-overlap-track">
                                  <div
                                    className={`jb-overlap-fill ${item.inResume ? 'required' : 'missing required'}`}
                                    style={{
                                      width: `${analyzedJobsCount > 0 ? (item.requiredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                      display: 'inline-block',
                                    }}
                                  />
                                  <div
                                    className={`jb-overlap-fill ${item.inResume ? 'preferred' : 'missing preferred'}`}
                                    style={{
                                      width: `${analyzedJobsCount > 0 ? (item.preferredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                      display: 'inline-block',
                                    }}
                                  />
                                </div>
                              </div>
                            ))
                          ) : (
                            <p className="jb-muted-hint">No missing competencies detected in this category!</p>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="jb-modal-footer">
                <button type="button" className="jb-action-btn secondary" disabled={isBatchAnalyzing} onClick={() => void handleAnalyzeAllJobs()}>
                  {isBatchAnalyzing ? '⏳ Re-Analyzing...' : '⚡ Re-Analyze All Jobs'}
                </button>
                <button type="button" className="jb-action-btn primary" onClick={() => setActiveModal('mock')}>
                  🎤 Launch Mock Interview on Top Overlapping Competencies →
                </button>
              </div>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 5: MOCK INTERVIEW ARENA LAUNCHER ═══ */}
      {activeModal === 'mock' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">MOCK INTERVIEW ARENA</span>
                  <h2>🎤 Practice with {activeRecruiterName}</h2>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>

              <div className="modal-body jb-modal-body">
                <span className="jb-section-title">1. Select Mock Interview Mode</span>
                <div className="jb-mock-modes-grid">
                  {INTERVIEW_FOCUS_MODES.map(mode => (
                    <button
                      key={mode.id}
                      type="button"
                      className={`jb-mock-mode-card ${mockFocusMode === mode.id ? 'active' : ''}`}
                      onClick={() => setMockFocusMode(mode.id)}
                    >
                      <div className="jb-mock-mode-top">
                        <span>{mode.icon}</span>
                        <strong>{mode.label}</strong>
                      </div>
                      <p>{mode.desc}</p>
                    </button>
                  ))}
                </div>

                {mockFocusMode === 'job_specific' && (
                  <div className="jb-briefing-section" style={{ marginTop: '12px' }}>
                    <label className="editor-label">Target Job:</label>
                    <select
                      className="editor-select"
                      value={selectedJobMatch?.job.id || ''}
                      onChange={e => setSelectedJobId(e.target.value)}
                    >
                      {computedMatches.map(m => (
                        <option key={m.job.id} value={m.job.id}>
                          [{m.isAnalyzed && m.matchScore !== null ? `${m.matchScore}%` : '--%'}] {m.job.title} — {m.job.organization} ({m.job.location})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="jb-briefing-section" style={{ marginTop: '12px' }}>
                  <label className="editor-label">Number of Interview Questions ({mockQuestionCount})</label>
                  <div className="jb-status-pills">
                    {[3, 5, 8].map(n => (
                      <button
                        key={n}
                        type="button"
                        className={`jb-status-pill ${mockQuestionCount === n ? 'active' : ''}`}
                        onClick={() => setMockQuestionCount(n)}
                      >
                        {n} Questions
                      </button>
                    ))}
                  </div>
                </div>

                <div className="jb-briefing-card" style={{ marginTop: '12px' }}>
                  <span className="jb-section-title">🎯 Overlapping Focus Stack for This Session</span>
                  <div className="jb-chip-cloud">
                    {topOverlappingSkills.length > 0 ? (
                      topOverlappingSkills.map(s => (
                        <span key={s.skill} className="jb-skill-chip matched">
                          {s.categoryIcon} {s.skill}
                        </span>
                      ))
                    ) : extractedResume.allLabels.length > 0 ? (
                      extractedResume.allLabels.slice(0, 8).map(s => (
                        <span key={s} className="jb-skill-chip matched">
                          {COMPETENCY_CATEGORY_META[getCompetencyCategoryByLabel(s)].icon} {s}
                        </span>
                      ))
                    ) : (
                      <span className="jb-muted-hint">
                        Analyze jobs or equip a resume to populate overlapping competency tags.
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="jb-modal-footer">
                <button
                  type="button"
                  className="jb-action-btn primary"
                  onClick={() => void handleStartMockInterview(selectedJobMatch)}
                >
                  🎤 Start Mock Interview Battle Now!
                </button>
              </div>
            </div>
          </div>,
        )}

      {/* ═══ MODAL 6: ACTIVE RECRUITERS SELECTOR ═══ */}
      {activeModal === 'recruiter-select' &&
        renderModalPortal(
          <div className="modal-overlay" onClick={() => setActiveModal(null)}>
            <div className="modal-content jb-modal-card" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="jb-modal-header">
                <div className="jb-modal-header-title">
                  <span className="jb-modal-tag">ACTIVE RECRUITERS</span>
                  <h2>👤 Select Active Personal Recruiter</h2>
                </div>
                <button type="button" className="close-button" onClick={() => setActiveModal(null)}>×</button>
              </div>

              <div className="modal-body jb-modal-body">
                <div className="jb-recruiter-list">
                  {recruiters.map(r => {
                    const isIdentityRevealed = isCharacterIdentityRevealed(
                      r.character,
                      r.name,
                      interactionData?.profile?.forceNameReveal,
                    );
                    return (
                      <button
                        key={r.key}
                        type="button"
                        className={`jb-recruiter-row ${activeRecruiter?.key === r.key ? 'active' : ''}`}
                        onClick={() => {
                          setSelectedRecruiterKey(r.key);
                          setIsSpeechBubbleHidden(false);
                          setActiveModal(null);
                        }}
                      >
                        {r.url && <img src={r.url} alt={r.name} className="jb-recruiter-thumb" />}
                        <div className="jb-recruiter-row-info">
                          <strong>{r.name}</strong>
                          <span>
                            {isIdentityRevealed && r.character.description
                              ? r.character.description
                              : 'Personal Recruiter & Mock Interview Coach'}
                          </span>
                        </div>
                        {activeRecruiter?.key === r.key && <span className="jb-skill-chip matched">ACTIVE</span>}
                      </button>
                    );
                  })}
                  {recruiters.length === 0 && (
                    <p className="jb-muted-hint">No non-protagonist characters are in the current session yet.</p>
                  )}
                </div>
              </div>

              <div className="jb-modal-footer">
                <button
                  type="button"
                  className="jb-action-btn secondary"
                  onClick={() => {
                    setActiveModal(null);
                    modals.characterList?.onOpen();
                  }}
                >
                  👥 Open Character Manager
                </button>
              </div>
            </div>
          </div>,
        )}
    </div>
  );
});

export default JobBrowserView;