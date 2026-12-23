// src/frontend_src/components/views/JobBrowserView.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { v4 as uuidv4 } from 'uuid';
import type { ViewModeProps } from './types';
import type {
    Character,
    TextMessage,
    tristateInteger,
} from '../../types';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useEntitiesStore } from '../../hooks/useEntitiesStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useToast } from '../../contexts/ToastContext';
import { chatSessionCoordinator } from '../../services/ChatSessionCoordinator';
import {
    getCharacterImageUrl,
    getLocationImageUrl,
    saveRawInteractionData,
} from '../../storages/serverStorage';
import {
    getCharacterTimelineInstances,
} from '../../utilities/messageLogic';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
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
    getActiveFiles,
    getFileBaseName,
    getFileFullPath,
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
    JOB_CAMPAIGN_STORAGE_PATH,
    type ComputedJobMatch,
    type JobBackgroundChecks,
    type JobItem,
    type JobScheduleType,
    type JobSeniorityLevel,
    type JobTab,
    type JobTenureType,
    type PersistedJobCampaignData,
    type WorkArrangement,
    analyzeJob,
    computeJobMatch,
    computeMarketSkillOverlap,
    createDefaultBackgroundChecks,
    cycleTristateInteger,
    extractCompetenciesFromText,
    extractReadableTextFromResumeFile,
    extractReadableTextFromStoredResume,
    findCandidateResumeFiles,
    inferBackgroundChecksFromText,
    loadPersistedJobCampaign,
    normalizeJobLocation,
    normalizeWorkMetric,
    savePersistedJobCampaignToHistories,
    searchJobsFromApis,
} from '../../utilities/jobBrowserLogic';
import { FileDropArea, type AcceptedFileCategory } from '../FileDropArea';

type ActiveOverlayModal =
    | 'guide'
    | 'briefing'
    | 'scout'
    | 'resume'
    | 'overlap'
    | 'mock'
    | 'recruiter-select'
    | null;

const RESUME_ACCEPTED_FILE_CATEGORIES: AcceptedFileCategory[] = ['text', 'code', 'document'];
const NEW_RESUME_SELECT_VALUE = '__new_resume__';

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
    if (safeYears > 0) {
        parts.push(`${safeYears} ${safeYears === 1 ? 'Year' : 'Years'}`);
    }
    if (safeMonths > 0) {
        parts.push(`${safeMonths} ${safeMonths === 1 ? 'Month' : 'Months'}`);
    }
    if (parts.length === 0) {
        return '🧭 0 Years 0 Months Experience';
    }
    return `🧭 ${parts.join(' ')} Experience`;
}

/**
 * Formats `{compensationAmount} {compensationCurrency} per {workAmount} {workMetric}`
 * e.g. "250,000 T-Creds per 1 quest", "140,000 USD per 1 year"
 */
function formatCompensationAndWorkBadge(
    compensationAmount?: string,
    compensationCurrency?: string,
    workAmount?: string,
    workMetric?: string,
): string | null {
    const amount = compensationAmount?.trim();
    const currency = compensationCurrency?.trim();
    const wAmount = workAmount?.trim();
    const wMetric = workMetric?.trim();
    const compPart = [amount, currency].filter(Boolean).join(' ');
    const workPart = [wAmount, wMetric].filter(Boolean).join(' ');
    if (compPart && workPart) return `${compPart} per ${workPart}`;
    if (compPart) return compPart;
    if (workPart) return `per ${workPart}`;
    return null;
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
                item.requirement === 'preferred' ? `${item.label} (Preferred)` : item.label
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
        if (len > 0) {
            parts.push(`${len} ${COMPETENCY_CATEGORY_META[cat].shortLabel}`);
        }
    }
    return parts.join(', ');
}

/**
 * Ensures a newly added resume path does not collide with an existing file path in `fileHistories`,
 * so `upsertFileInHistories` creates a distinct new fileIndex instead of overwriting an existing resume.
 */
function buildUniqueResumePath(desiredPath: string, existingPaths: Set<string>): string {
    const trimmed = desiredPath.trim() || 'Resume.md';
    if (!existingPaths.has(trimmed.toLowerCase())) {
        return trimmed;
    }
    const dotIdx = trimmed.lastIndexOf('.');
    const base = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
    const ext = dotIdx > 0 ? trimmed.slice(dotIdx) : '';
    let counter = 2;
    while (existingPaths.has(`${base} (${counter})${ext}`.toLowerCase())) {
        counter++;
    }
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
    const interactionData = useChatStore(s => s.interactionData);
    const setInteractionData = useChatStore(s => s.setInteractionData);
    const localProtagonist = useChatStore(s => s.localProtagonist);
    const selectedApiKeyContainer = useChatStore(
        s => s.selectedApplicationProgrammingInterfaceKeyContainer,
    );
    const deleteMessage = useChatStore(s => s.deleteMessage);
    const branchChat = useChatStore(s => s.branchChat);
    const cloneChat = useChatStore(s => s.cloneChat);
    const massDeleteId = useUIStore(s => s.massDeleteId);
    const setMassDeleteId = useUIStore(s => s.setMassDeleteId);
    const modals = useEntitiesStore(s => s.modals);
    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const stopGeneration = useGenerationStore(s => s.stopGeneration);

    // ── Timeline Snapshot Playhead Resolution ──────────────────────────
    const viewIndex = useMemo(() => {
        if (!focusedMessageId) return null;
        const idx = displayMessages.findIndex(m => m.id === focusedMessageId);
        return idx !== -1 ? idx : null;
    }, [focusedMessageId, displayMessages]);

    const currentIndex = viewIndex !== null ? viewIndex : Math.max(0, displayMessages.length - 1);
    const displayedMessage = displayMessages[currentIndex] ?? null;
    const isViewingPastSnapshot = viewIndex !== null && viewIndex < displayMessages.length - 1;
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

    const canGoBack = displayMessages.length > 1 && currentIndex > 0;
    const canGoForward = viewIndex !== null && viewIndex < displayMessages.length - 1;
    const hasParentBranch = Boolean(interactionData?.parentInteractionDataId);

    const handleSkipToFirst = useCallback(() => {
        if (displayMessages.length > 0) {
            setFocusedMessageId(displayMessages[0].id);
        }
    }, [displayMessages, setFocusedMessageId]);

    const handleGoBack = useCallback(() => {
        const targetIdx =
            viewIndex === null
                ? displayMessages.length - 2
                : Math.max(0, viewIndex - 1);
        if (displayMessages[targetIdx]) {
            setFocusedMessageId(displayMessages[targetIdx].id);
        }
    }, [viewIndex, displayMessages, setFocusedMessageId]);

    const handleGoForward = useCallback(() => {
        if (viewIndex === null) return;
        if (viewIndex < displayMessages.length - 2) {
            setFocusedMessageId(displayMessages[viewIndex + 1].id);
        } else {
            setFocusedMessageId(null);
        }
    }, [viewIndex, displayMessages, setFocusedMessageId]);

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

    // Collapsible Speech Bubble State (Auto-Reopens on New Character Messages)
    const [isSpeechBubbleHidden, setIsSpeechBubbleHidden] = useState(false);

    // General outside search filter & detailed inside Scout / Search state
    const [jobFilterQuery, setJobFilterQuery] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [searchLocation, setSearchLocation] = useState('');
    const [workArrangementFilter, setWorkArrangementFilter] = useState<'all' | WorkArrangement>('all');
    const [tenureFilter, setTenureFilter] = useState<'all' | JobTenureType>('all');
    const [scheduleFilter, setScheduleFilter] = useState<'all' | JobScheduleType>('all');
    const [seniorityFilter, setSeniorityFilter] = useState<'all' | JobSeniorityLevel>('all');
    const [experienceYearsFilter, setExperienceYearsFilter] = useState<string>('');
    const [experienceMonthsFilter, setExperienceMonthsFilter] = useState<string>('');
    const [searchProvider, setSearchProvider] = useState<'auto' | 'JSearch' | 'Google Jobs'>('auto');
    const [isScouting, setIsScouting] = useState(false);

    // Resume file content & multi-resume slot state
    const [resumeContent, setResumeContent] = useState<string>('');
    const [resumeDraft, setResumeDraft] = useState<string>('');
    const [isEditingResume, setIsEditingResume] = useState(false);
    const [isCreatingNewResume, setIsCreatingNewResume] = useState(false);
    const [newResumeFileName, setNewResumeFileName] = useState<string>('Resume.md');
    const resumeUploadInputRef = useRef<HTMLInputElement | null>(null);

    // Custom manual job creation state
    const [showCustomJobForm, setShowCustomJobForm] = useState(false);
    const [customTitle, setCustomTitle] = useState('');
    const [customOrganization, setCustomOrganization] = useState('');
    const [customLocation, setCustomLocation] = useState('');
    const [customWorkArrangement, setCustomWorkArrangement] = useState<WorkArrangement>('remote');
    const [customTenureType, setCustomTenureType] = useState<JobTenureType>('permanent');
    const [customScheduleType, setCustomScheduleType] = useState<JobScheduleType>('full-time');
    const [customSeniorityLevel, setCustomSeniorityLevel] = useState<JobSeniorityLevel>('mid');
    const [customExperienceYears, setCustomExperienceYears] = useState<string>('0');
    const [customExperienceMonths, setCustomExperienceMonths] = useState<string>('0');
    const [customCompensationAmount, setCustomCompensationAmount] = useState('');
    const [customCompensationCurrency, setCustomCompensationCurrency] = useState('');
    const [customWorkAmount, setCustomWorkAmount] = useState('');
    const [customWorkMetric, setCustomWorkMetric] = useState('');
    const [customApplyUrl, setCustomApplyUrl] = useState('');
    const [customDescription, setCustomDescription] = useState('');
    const [customOrganizationInfo, setCustomOrganizationInfo] = useState('');
    const [customBackgroundChecks, setCustomBackgroundChecks] = useState<JobBackgroundChecks>(
        () => createDefaultBackgroundChecks(),
    );

    // Mock Interview configuration state
    const [mockFocusMode, setMockFocusMode] = useState<InterviewFocusModeId>('overlap');
    const [mockQuestionCount, setMockQuestionCount] = useState<number>(3);

    const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);

    // Reset all local JobBrowserView state whenever a new InteractionData is created or switched
    const prevInteractionIdRef = useRef<string | undefined>(interactionData?.id);
    useEffect(() => {
        if (prevInteractionIdRef.current !== interactionData?.id) {
            prevInteractionIdRef.current = interactionData?.id;
            setActiveTab('scouted');
            setActiveModal(null);
            setSelectedJobId(null);
            setSelectedRecruiterKey(null);
            setIsAnalyzingJobId(null);
            setIsBatchAnalyzing(false);
            setOverlapCategoryFilter('all');
            setIsSpeechBubbleHidden(false);
            setJobFilterQuery('');
            setResumeContent('');
            setResumeDraft('');
            setIsEditingResume(false);
            setIsCreatingNewResume(false);
            setNewResumeFileName('Resume.md');
            setShowCustomJobForm(false);
            setCustomTitle('');
            setCustomOrganization('');
            setCustomLocation('');
            setCustomWorkArrangement('remote');
            setCustomTenureType('permanent');
            setCustomScheduleType('full-time');
            setCustomSeniorityLevel('mid');
            setCustomExperienceYears('0');
            setCustomExperienceMonths('0');
            setCustomCompensationAmount('');
            setCustomCompensationCurrency('');
            setCustomWorkAmount('');
            setCustomWorkMetric('');
            setCustomApplyUrl('');
            setCustomDescription('');
            setCustomOrganizationInfo('');
            setCustomBackgroundChecks(createDefaultBackgroundChecks());
        }
    }, [interactionData?.id]);

    // Hydrate campaign state from `snapshotInteractionData.fileHistories`
    useEffect(() => {
        let cancelled = false;
        loadPersistedJobCampaign(snapshotInteractionData).then(loaded => {
            if (cancelled) return;
            setCampaign(loaded);
            setSearchQuery(loaded.lastSearchQuery || '');
            setSearchLocation(loaded.lastSearchLocation || '');
            setWorkArrangementFilter(loaded.workArrangementFilter ?? 'all');
            setTenureFilter(loaded.tenureFilter ?? 'all');
            setScheduleFilter(loaded.scheduleFilter ?? 'all');
            setSeniorityFilter(loaded.seniorityFilter ?? 'all');
            setExperienceYearsFilter(
                loaded.experienceYearsFilter !== null && loaded.experienceYearsFilter !== undefined
                    ? String(loaded.experienceYearsFilter)
                    : '',
            );
            setExperienceMonthsFilter(
                loaded.experienceMonthsFilter !== null && loaded.experienceMonthsFilter !== undefined
                    ? String(loaded.experienceMonthsFilter)
                    : '',
            );
        });
        return () => {
            cancelled = true;
        };
    }, [snapshotInteractionData]);

    const persistCampaign = useCallback(
        (nextCampaign: PersistedJobCampaignData, baseDataOverride?: typeof interactionData) => {
            setCampaign(nextCampaign);
            const targetData = baseDataOverride ?? useChatStore.getState().interactionData ?? interactionData;
            if (!targetData) return;
            if (isViewingPastSnapshot) {
                setFocusedMessageId(null);
            }
            const updatedData = savePersistedJobCampaignToHistories(targetData, nextCampaign);
            setInteractionData(updatedData);
            saveRawInteractionData(updatedData).catch(console.warn);
        },
        [interactionData, isViewingPastSnapshot, setFocusedMessageId, setInteractionData],
    );

    // ── Candidate Resumes & Active Resume Content Hydration ────────────
    const candidateResumeFiles = useMemo(
        () => findCandidateResumeFiles(snapshotInteractionData),
        [snapshotInteractionData],
    );

    const campaignFileEntry = useMemo(() => {
        if (!snapshotInteractionData?.fileHistories) return null;
        return getActiveFiles(snapshotInteractionData).find(f => f.path === JOB_CAMPAIGN_STORAGE_PATH) ?? null;
    }, [snapshotInteractionData]);

    const activeResumeFile = useMemo(() => {
        if (isCreatingNewResume || !candidateResumeFiles.length) return null;
        if (campaign?.activeResumeFileIndex) {
            const matched = candidateResumeFiles.find(
                f => f.fileIndex === campaign.activeResumeFileIndex,
            );
            if (matched) return matched;
        }
        return (
            candidateResumeFiles.find(f => /resume|cv/i.test(f.path)) ??
            candidateResumeFiles[0] ??
            null
        );
    }, [isCreatingNewResume, candidateResumeFiles, campaign?.activeResumeFileIndex]);

    useEffect(() => {
        if (isCreatingNewResume || !activeResumeFile) {
            setResumeContent('');
            setResumeDraft('');
            return;
        }
        let cancelled = false;
        readFileContentSafe(activeResumeFile).then(async content => {
            if (cancelled || content === null || content === undefined) return;
            const readable = await extractReadableTextFromStoredResume(
                content,
                activeResumeFile.path,
                activeResumeFile.mimeType,
            );
            if (cancelled) return;
            setResumeContent(readable);
            setResumeDraft(readable);
        });
        return () => {
            cancelled = true;
        };
    }, [isCreatingNewResume, activeResumeFile?.id, activeResumeFile?.path, activeResumeFile?.mimeType]);

    const handleEquipResumeFiles = useCallback(
        async (incomingFiles: File[], forceAddNew = false) => {
            const latestData = useChatStore.getState().interactionData ?? interactionData;
            if (!incomingFiles.length || !latestData) return;

            let workingData = latestData;
            let lastFileIndex: string | null = null;
            let lastReadableText = '';
            let lastFileName = '';
            let replacedExistingSlot = false;
            let seqNow = Date.now();

            const targetReplaceFileIndex =
                !forceAddNew && !isCreatingNewResume && activeResumeFile
                    ? activeResumeFile.fileIndex
                    : undefined;

            const existingPaths = new Set(
                getActiveFiles(workingData).map(f => f.path.toLowerCase()),
            );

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

                    const { updatedData, fileIndex } = upsertFileInHistories(
                        workingData,
                        resolvedPath,
                        storedPayload,
                        fileIndexToReplace,
                        seqNow++,
                    );
                    workingData = updatedData;
                    lastFileIndex = fileIndex;
                    lastReadableText = readableText;
                    lastFileName = getFileBaseName(resolvedPath);

                    if (fileIndexToReplace) {
                        replacedExistingSlot = true;
                    }
                } catch (err) {
                    addToast(`Failed to import "${file.name}": ${(err as Error).message}`, 'error');
                }
            }

            if (!lastFileIndex) return;

            if (isViewingPastSnapshot) {
                setFocusedMessageId(null);
            }

            const activeCampaign = campaign ?? (await loadPersistedJobCampaign(workingData));
            const nextCampaign: PersistedJobCampaignData = {
                ...activeCampaign,
                activeResumeFileIndex: lastFileIndex,
                updatedAt: Date.now(),
            };
            const finalData = savePersistedJobCampaignToHistories(workingData, nextCampaign);

            setIsCreatingNewResume(false);
            setCampaign(nextCampaign);
            setResumeContent(lastReadableText);
            setResumeDraft(lastReadableText);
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

    // Auto-import any file dropped into ChatInput pendingFiles as a resume
    useEffect(() => {
        if (!pendingFiles.length || !interactionData || !setPendingFiles) return;
        const filesToProcess = [...pendingFiles];
        setPendingFiles([]);
        void handleEquipResumeFiles(filesToProcess);
    }, [pendingFiles, interactionData, setPendingFiles, handleEquipResumeFiles]);

    const handleUploadResumeFile = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            if (files.length > 0) {
                await handleEquipResumeFiles(files);
            }
            if (resumeUploadInputRef.current) {
                resumeUploadInputRef.current.value = '';
            }
        },
        [handleEquipResumeFiles],
    );

    const handleStartCreateNewResumeSlot = useCallback(() => {
        const nextNum = candidateResumeFiles.length + 1;
        setIsCreatingNewResume(true);
        setNewResumeFileName(`Resume_${nextNum}.md`);
        setResumeContent('');
        setResumeDraft('');
        setIsEditingResume(true);
    }, [candidateResumeFiles.length]);

    const handleSaveResumeDraft = useCallback(async () => {
        const latestData = useChatStore.getState().interactionData ?? interactionData;
        if (!latestData) return;

        const activeCampaign = campaign ?? (await loadPersistedJobCampaign(latestData));
        const existingPaths = new Set(
            getActiveFiles(latestData).map(f => f.path.toLowerCase()),
        );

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
        setCampaign(nextCampaign);
        setResumeContent(resumeDraft);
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
        const threshold = campaign?.lockThresholdPercent ?? 50;
        const indexedList = jobs.map((job, originalIdx) => ({
            match: computeJobMatch(job, threshold),
            originalIdx,
        }));

        indexedList.sort((a, b) => {
            if (a.match.isAnalyzed !== b.match.isAnalyzed) {
                return a.match.isAnalyzed ? -1 : 1;
            }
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

        return indexedList.map(item => item.match);
    }, [campaign?.jobs, campaign?.lockThresholdPercent]);

    const analyzedJobsCount = useMemo(
        () => computedMatches.filter(m => m.isAnalyzed).length,
        [computedMatches],
    );

    const filteredMatchesForTab = useMemo(() => {
        const byTab = computedMatches.filter(m => m.job.status === activeTab);
        const q = jobFilterQuery.trim().toLowerCase();
        if (!q) return byTab;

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

            return haystack.includes(q);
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

    // ── Protagonist Roleplay Location (Strictly for Visual Backdrop & Co-Located Recruiter) ──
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

    const protagonistLocation = useMemo(() => {
        if (!interactionData || !protagonistChar) return undefined;
        const protagMaxTimeline = getMaxCharacterTimelineId(interactionData, protagonistChar.id);
        return getCurrentLocation(interactionData, protagonistChar, protagMaxTimeline);
    }, [interactionData, protagonistChar]);

    const resolvedLocationBackgroundUrl = useMemo(() => {
        if (locationBackgroundUrl) return locationBackgroundUrl;
        if (!protagonistLocation || !protagonistLocation.images?.length) return null;

        const weights = protagonistLocation.backgroundImageWeights || {};
        const weightedIdx = protagonistLocation.images.findIndex(
            (_, idx) => (weights[idx] ?? 1) > 0,
        );
        const chosenImage =
            protagonistLocation.images[weightedIdx !== -1 ? weightedIdx : 0];
        if (!chosenImage) return null;

        return getLocationImageUrl(protagonistLocation.id, chosenImage);
    }, [locationBackgroundUrl, protagonistLocation]);

    const nameOf = useCallback(
        (character: Character, timelineId: number | undefined, index: number) =>
            displayNameCache
                ? resolveDelayedDisplayNameFromCache(displayNameCache, index, character.id, timelineId)
                : character.name,
        [displayNameCache],
    );

    const recruiters = useMemo(() => {
        if (!interactionData) return [];

        const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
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
                    m.messageType !== 'narration' &&
                    m.character &&
                    getCharacterTimelineKey(m.character.id, m.timelineId) === key,
            ) as TextMessage | undefined;

            const url =
                (last ? portraitUrlCache.get(last.id) : null) ??
                portraitUrlCache.get(key) ??
                portraitUrlCache.get(`${i.character.id}`) ??
                getCharacterImageUrl(i.character.id, 'neutral');

            return {
                ...i,
                key,
                url,
                name: nameOf(i.character, i.timelineId, currentIndex),
            };
        });
    }, [
        interactionData,
        protagonistId,
        protagonistLocation?.id,
        displayMessages,
        currentIndex,
        portraitUrlCache,
        nameOf,
    ]);

    const lastRecruiterMessage = useMemo(() => {
        const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
        return [...sliceUpToView].reverse().find(
            m => m.messageType !== 'narration' && m.character && m.character.id !== protagonistId,
        ) as TextMessage | undefined;
    }, [displayMessages, currentIndex, protagonistId]);

    // Auto-open the speech bubble when a completed message arrives from another character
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
            const streamingMatch = recruiters.find(r => r.character.id === streamingCharacter.id);
            if (streamingMatch) return streamingMatch;
        }

        if (selectedRecruiterKey) {
            const manual = recruiters.find(r => r.key === selectedRecruiterKey);
            if (manual) return manual;
        }

        if (lastRecruiterMessage) {
            const lastMatch = recruiters.find(r => r.character.id === lastRecruiterMessage.character.id);
            if (lastMatch) return lastMatch;
        }

        return recruiters[0];
    }, [recruiters, isViewingPastSnapshot, isLoading, streamingCharacter, selectedRecruiterKey, lastRecruiterMessage]);

    const isNarration = displayedMessage?.messageType === 'narration';
    const compiledMsgText = useCompiledMessageText(
        isNarration ? null : (lastRecruiterMessage ?? (displayedMessage as TextMessage | undefined)),
    );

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
            const participant = interactionData?.participants.find(p => p.id === charId);
            const compiledVerdict = compileMessageDisplayText(verdict, participant);
            entries.push({
                characterId: charId,
                characterName: participant?.name || charId,
                compiledVerdict,
            });
        }
        return entries;
    }, [selectedJobMatch?.job.characterVerdicts, activeRecruiter?.character.id, interactionData?.participants]);

    const speechBubbleText = useMemo(() => {
        if (!isViewingPastSnapshot && isLoading) {
            return '';
        }
        if (compiledMsgText && compiledMsgText.trim()) {
            return compiledMsgText;
        }
        if (compiledActiveRecruiterVerdict && compiledActiveRecruiterVerdict.trim()) {
            return compiledActiveRecruiterVerdict;
        }
        return '';
    }, [
        isViewingPastSnapshot,
        isLoading,
        compiledMsgText,
        compiledActiveRecruiterVerdict,
    ]);

    const hasSpeechBubbleContent = !isLoading && Boolean(speechBubbleText && speechBubbleText.trim());

    const isStemDisplayed = Boolean(
        displayedMessage &&
            interactionData?.parentMessageId &&
            displayedMessage.id === interactionData.parentMessageId,
    );

    const isMassDeletingDisplayed = Boolean(
        displayedMessage && massDeleteId === displayedMessage.id,
    );

    const canDeleteDisplayed =
        canDelete &&
        Boolean(displayedMessage) &&
        !isStemDisplayed;

    // Pixel-accurate sprite click detection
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
            } catch {
                // Geometric fallback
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
            onAvatarClick(
                e,
                activeRecruiter.key,
                activeRecruiter.character,
                activeRecruiter.timelineId,
            );
        },
        [activeRecruiter, isPointOnCharacter, onAvatarClick],
    );

    // ── On-Demand Analysis & AI Recruiter Actions (Option B + Option A) ──
    const dispatchRecruiterPrompt = useCallback(
        async (promptText: string) => {
            if (!interactionData) return;

            const protag =
                protagonistChar ||
                interactionData.participants.find(p =>
                    interactionData.protagonistIds?.includes(p.id),
                ) ||
                interactionData.participants[0];

            if (!protag) {
                addToast('Add a protagonist character to interact with your AI Recruiter.', 'error');
                return;
            }

            setIsSpeechBubbleHidden(false);

            if (activeRecruiter) {
                await chatSessionCoordinator.sendDirectedAction(
                    promptText,
                    activeRecruiter.character,
                    protag,
                    undefined,
                    activeRecruiter.timelineId,
                );
            } else {
                await chatSessionCoordinator.sendMessage(promptText);
            }
        },
        [interactionData, protagonistChar, activeRecruiter, addToast],
    );

    const handleAnalyzeSingleJob = useCallback(
        async (targetJob: JobItem, recordVerdict = false) => {
            const latestData = useChatStore.getState().interactionData ?? interactionData;
            if (!latestData) return;

            setIsAnalyzingJobId(targetJob.id);
            try {
                const latestCampaign = await loadPersistedJobCampaign(latestData);
                const currentJob =
                    latestCampaign.jobs.find(j => j.id === targetJob.id) ?? targetJob;

                const analyzedJob = await analyzeJob({
                    job: currentJob,
                    resumeText: resumeContent,
                    interactionData: latestData,
                    recruiterCharacter: activeRecruiter?.character ?? null,
                    recruiterTimelineId: activeRecruiter?.timelineId,
                    recordRecruiterVerdict: recordVerdict,
                    lockThresholdPercent: latestCampaign.lockThresholdPercent,
                });

                const updatedJobs = latestCampaign.jobs.map(j =>
                    j.id === analyzedJob.id ? analyzedJob : j,
                );

                persistCampaign(
                    {
                        ...latestCampaign,
                        jobs: updatedJobs,
                        updatedAt: Date.now(),
                    },
                    latestData,
                );

                addToast(
                    `Analyzed "${analyzedJob.title}": ${analyzedJob.matchScore ?? 0}% Match!`,
                    'success',
                );
            } catch (err) {
                addToast(`Analysis failed: ${(err as Error).message}`, 'error');
            } finally {
                setIsAnalyzingJobId(null);
            }
        },
        [interactionData, resumeContent, activeRecruiter, persistCampaign, addToast],
    );

    const handleAnalyzeAllJobs = useCallback(async () => {
        const latestData = useChatStore.getState().interactionData ?? interactionData;
        if (!latestData || !campaign) return;

        setIsBatchAnalyzing(true);
        try {
            const latestCampaign = await loadPersistedJobCampaign(latestData);
            const updatedJobs: JobItem[] = [];

            for (const job of latestCampaign.jobs) {
                const analyzed = await analyzeJob({
                    job,
                    resumeText: resumeContent,
                    interactionData: latestData,
                    recruiterCharacter: activeRecruiter?.character ?? null,
                    recruiterTimelineId: activeRecruiter?.timelineId,
                    recordRecruiterVerdict: false,
                    lockThresholdPercent: latestCampaign.lockThresholdPercent,
                });
                updatedJobs.push(analyzed);
            }

            persistCampaign(
                {
                    ...latestCampaign,
                    jobs: updatedJobs,
                    updatedAt: Date.now(),
                },
                latestData,
            );
            addToast(`Analyzed all ${updatedJobs.length} jobs!`, 'success');
        } catch (err) {
            addToast(`Batch analysis failed: ${(err as Error).message}`, 'error');
        } finally {
            setIsBatchAnalyzing(false);
        }
    }, [interactionData, campaign, resumeContent, activeRecruiter, persistCampaign, addToast]);

    const handleUnlockOrEnterJob = useCallback(
        (match: ComputedJobMatch) => {
            if (!campaign) return;
            if (match.isLockedJob) {
                const updatedJobs = campaign.jobs.map(j =>
                    j.id === match.job.id
                        ? { ...j, isUnlocked: true, lastUpdatedTimestamp: Date.now() }
                        : j,
                );
                persistCampaign({
                    ...campaign,
                    jobs: updatedJobs,
                });
                addToast(
                    `Unlocked Job "${match.job.title}" (${match.matchScore ?? 0}% Match) for inspection!`,
                    'info',
                );
            }
            setSelectedJobId(match.job.id);
            setActiveModal('briefing');
        },
        [campaign, persistCampaign, addToast],
    );

    const handleMoveJobToTab = useCallback(
        (jobId: string, targetTab: JobTab) => {
            if (!campaign) return;
            const updatedJobs = campaign.jobs.map(j =>
                j.id === jobId
                    ? {
                          ...j,
                          status: targetTab,
                          isUnlocked: true,
                          isAiRecommended: targetTab === 'suggested' ? true : j.isAiRecommended,
                          lastUpdatedTimestamp: Date.now(),
                      }
                    : j,
            );
            persistCampaign({
                ...campaign,
                jobs: updatedJobs,
            });
        },
        [campaign, persistCampaign],
    );

    const handleDeleteJob = useCallback(
        (jobId: string) => {
            if (!campaign) return;
            const updatedJobs = campaign.jobs.filter(j => j.id !== jobId);
            persistCampaign({
                ...campaign,
                jobs: updatedJobs,
            });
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

            const prompt = [
                `*[Job Briefing Evaluation Request — Job ID: "${match.job.id}"]*`,
                `Please act as my personal recruiter and evaluate whether I should apply to this role based on ${resumeRef} and our conversation:`,
                `- **Job ID**: \`${match.job.id}\` (in ${campaignRef})`,
                `- **Role**: ${match.job.title}`,
                `- **Organization**: ${match.job.organization}`,
                `- **Location & Classification**: 📍 ${match.job.location} • ${formatWorkArrangementBadge(match.job.workArrangement)} • ${formatTenureBadge(match.job.tenureType)} • ${formatScheduleBadge(match.job.scheduleType)} • ${formatSeniorityBadge(match.job.seniorityLevel)} • ${formatWorkExperienceBadge(match.job.experienceYears, match.job.experienceMonths)}`,
                compSummary ? `- **Compensation & Work Basis**: 💰 ${compSummary}` : '',
                `- **Current Match Score**: ${match.isAnalyzed && match.matchScore !== null ? `${match.matchScore}%` : '--%'}`,
                matchedSummary ? `- **Matched Competencies**: ${matchedSummary}` : '',
                missingSummary ? `- **Missing / Stretch Competencies**: ${missingSummary}` : '',
                confirmedChecksList.length > 0
                    ? `- **Present Background Checks**: ${confirmedChecksList.join(', ')}`
                    : '',
                `- **Job Description**: ${match.job.description.slice(0, 900)}`,
                match.job.organizationInfo ? `- **Organization Info**: ${match.job.organizationInfo.slice(0, 400)}` : '',
                `Give me your honest in-character recruiter verdict: Is this a strong match for me, what background checks or requirements should I watch out for, and how should we position my resume? (If you edit ${campaignRef}, store your verdict under \`characterVerdicts["${recruiterCharId}"]\` and update \`matchScore\`, \`matchedCompetencies\`, \`missingCompetencies\`, and \`backgroundChecks\` for job \`${match.job.id}\`.)`,
            ]
                .filter(Boolean)
                .join('\n');

            setActiveModal(null);
            await dispatchRecruiterPrompt(prompt);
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

            const prompt = [
                `*[Resume Tailoring Request for ${match.job.title} @ ${match.job.organization}]*`,
                `Please review my resume in [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path}) against this job:`,
                `- **Role**: ${match.job.title} at ${match.job.organization} (${match.job.location} • ${match.job.workArrangement} • ${match.job.tenureType} • ${match.job.scheduleType} • ${formatSeniorityBadge(match.job.seniorityLevel)} • ${formatWorkExperienceBadge(match.job.experienceYears, match.job.experienceMonths)})`,
                `- **Matched Competencies**: ${matchedSummary || 'Analyze from description'}`,
                `- **Missing Competencies to Weave In (Truthfully)**: ${missingSummary || 'Analyze from description'}`,
                `- **Job Description**: ${match.job.description.slice(0, 700)}`,
                `Suggest targeted bullet-point improvements (or apply difference commands to File #${activeResumeFile.fileIndex}) to highlight my overlapping technical, tool, methodology, and soft-skill experience without fabricating any credentials.`,
            ].join('\n');

            setActiveModal(null);
            await dispatchRecruiterPrompt(prompt);
            await handleAnalyzeSingleJob(match.job, false);
        },
        [activeResumeFile, addToast, dispatchRecruiterPrompt, handleAnalyzeSingleJob],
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

            let prompt = '';
            if (mockFocusMode === 'job_specific' && targetJobMatch) {
                prompt = [
                    `*[🎤 Mock Interview Battle — Job: ${targetJobMatch.job.title} @ ${targetJobMatch.job.organization}]*`,
                    `Act as my interviewer and personal recruiter for **${targetJobMatch.job.title}** at **${targetJobMatch.job.organization}** (${targetJobMatch.job.location} • ${targetJobMatch.job.workArrangement} • ${targetJobMatch.job.tenureType} • ${targetJobMatch.job.scheduleType} • ${formatSeniorityBadge(targetJobMatch.job.seniorityLevel)} • ${formatWorkExperienceBadge(targetJobMatch.job.experienceYears, targetJobMatch.job.experienceMonths)}).`,
                    `- **Candidate Resume**: ${resumeRef}`,
                    `- **Overlapping Competencies**: ${targetJobMatch.allMatchedLabels.join(', ') || topOverlapNames}`,
                    `- **Gap / Stretch Competencies**: ${targetJobMatch.allMissingLabels.join(', ') || topGapNames}`,
                    `- **Job Description**: ${targetJobMatch.job.description.slice(0, 650)}`,
                    `Conduct a ${mockQuestionCount}-question mock interview with me one question at a time. Start with Question 1 right now, wait for my response, and critique my answer after each turn!`,
                ].join('\n');
            } else if (mockFocusMode === 'gap_defense') {
                prompt = [
                    `*[🎤 Mock Interview Battle — Competency Gap Defense Mode]*`,
                    `Based on my resume (${resumeRef}) and the jobs I'm targeting, my strongest overlapping competencies are **${topOverlapNames}**, while the most common missing competencies in job descriptions are **${topGapNames}**.`,
                    `Conduct a ${mockQuestionCount}-question mock interview where you challenge me on how I would handle or quickly ramp up on **${topGapNames}** by leveraging my existing experience in **${topOverlapNames}**. Ask Question 1 now!`,
                ].join('\n');
            } else if (mockFocusMode === 'behavioral_star') {
                prompt = [
                    `*[🎤 Mock Interview Battle — Behavioral, Soft Skills & Architecture STAR Mode]*`,
                    `Based on my resume (${resumeRef}) and core competencies (**${topOverlapNames}**), conduct a ${mockQuestionCount}-question behavioral, leadership, and architectural deep-dive interview using the STAR method (Situation, Task, Action, Result). Ask Question 1 now!`,
                ].join('\n');
            } else {
                prompt = [
                    `*[🎤 Mock Interview Battle — Top Overlapping Competencies]*`,
                    `Based on my resume (${resumeRef}) and analyzed job listings, the most common overlapping competencies are: **${topOverlapNames}**.`,
                    `Act as my personal recruiter and technical interviewer. Conduct a ${mockQuestionCount}-question mock interview focused specifically on **${topOverlapNames}** one question at a time. Ask Question 1 now!`,
                ].join('\n');
            }

            if (targetJobMatch && campaign) {
                const updatedJobs = campaign.jobs.map(j =>
                    j.id === targetJobMatch.job.id
                        ? {
                              ...j,
                              isUnlocked: true,
                              mockInterviewCleared: true,
                              mockQuestionsPracticed: (j.mockQuestionsPracticed || 0) + mockQuestionCount,
                              lastUpdatedTimestamp: Date.now(),
                          }
                        : j,
                );
                persistCampaign({ ...campaign, jobs: updatedJobs });
            }

            setActiveModal(null);
            await dispatchRecruiterPrompt(prompt);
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
                window.open(match.job.applyUrl, '_blank', 'noopener,noreferrer');
            }
            handleMoveJobToTab(match.job.id, 'applied');
            addToast(`Marked "${match.job.title}" at ${match.job.organization} as Applied!`, 'success');
        },
        [handleMoveJobToTab, addToast],
    );

    // ── Live API Scouting & Manual Job Creation ────────────────────────
    const handleRunApiScout = useCallback(async () => {
        if (!campaign) return;
        setIsScouting(true);

        const parsedYearsFilter =
            experienceYearsFilter.trim() !== ''
                ? Math.max(0, Number.parseInt(experienceYearsFilter, 10) || 0)
                : null;
        const parsedMonthsFilter =
            experienceMonthsFilter.trim() !== ''
                ? Math.max(0, Math.min(11, Number.parseInt(experienceMonthsFilter, 10) || 0))
                : null;

        try {
            const { jobs: fetchedJobs, usedProviders, warnings } = await searchJobsFromApis({
                query: searchQuery,
                location: searchLocation,
                workArrangementFilter,
                tenureFilter,
                scheduleFilter,
                seniorityFilter,
                experienceYearsFilter: parsedYearsFilter,
                experienceMonthsFilter: parsedMonthsFilter,
                provider: searchProvider,
                apiKeyContainer: selectedApiKeyContainer,
            });

            if (warnings.length > 0) {
                addToast(warnings[0], fetchedJobs.length > 0 ? 'info' : 'error');
            }

            if (fetchedJobs.length > 0) {
                const existingIds = new Set(campaign.jobs.map(j => j.id));
                const dedupedNew = fetchedJobs.filter(j => !existingIds.has(j.id));
                const mergedJobs = [...dedupedNew, ...campaign.jobs];

                const nextCampaign: PersistedJobCampaignData = {
                    ...campaign,
                    campaignTitle: searchQuery.trim() || campaign.campaignTitle,
                    lastSearchQuery: searchQuery,
                    lastSearchLocation: searchLocation,
                    workArrangementFilter,
                    tenureFilter,
                    scheduleFilter,
                    seniorityFilter,
                    experienceYearsFilter: parsedYearsFilter,
                    experienceMonthsFilter: parsedMonthsFilter,
                    jobs: mergedJobs,
                    updatedAt: Date.now(),
                };

                persistCampaign(nextCampaign);
                addToast(
                    `Scouted ${dedupedNew.length} new jobs via ${usedProviders.join(' & ')}!`,
                    'success',
                );
                setActiveModal(null);
            }
        } finally {
            setIsScouting(false);
        }
    }, [
        campaign,
        searchQuery,
        searchLocation,
        workArrangementFilter,
        tenureFilter,
        scheduleFilter,
        seniorityFilter,
        experienceYearsFilter,
        experienceMonthsFilter,
        searchProvider,
        selectedApiKeyContainer,
        persistCampaign,
        addToast,
    ]);

    const handleAddCustomJob = useCallback(() => {
        if (!campaign || !customTitle.trim() || !customOrganization.trim()) {
            addToast('Please enter both a Job Title and Organization Name.', 'error');
            return;
        }

        const now = Date.now();
        const descText = customDescription.trim() || 'Custom job added by user.';
        const mergedChecks = inferBackgroundChecksFromText(
            `${customTitle} ${descText} ${customOrganizationInfo}`,
            customBackgroundChecks,
        );

        const parsedYears = Math.max(0, Number.parseInt(customExperienceYears, 10) || 0);
        const parsedMonths = Math.max(0, Math.min(11, Number.parseInt(customExperienceMonths, 10) || 0));

        const cleanCompAmount = customCompensationAmount.trim() || undefined;
        const cleanCompCurrency = customCompensationCurrency.trim() || undefined;
        const cleanWorkMetric = normalizeWorkMetric(customWorkMetric) || customWorkMetric.trim() || undefined;
        const cleanWorkAmount =
            customWorkAmount.trim() || (cleanWorkMetric ? '1' : undefined);

        const newJob: JobItem = {
            id: `custom-${uuidv4()}`,
            title: customTitle.trim(),
            organization: customOrganization.trim(),
            location: normalizeJobLocation(customLocation, searchLocation),
            workArrangement: customWorkArrangement,
            tenureType: customTenureType,
            scheduleType: customScheduleType,
            seniorityLevel: customSeniorityLevel,
            experienceYears: parsedYears,
            experienceMonths: parsedMonths,
            compensationAmount: cleanCompAmount,
            compensationCurrency: cleanCompCurrency,
            workAmount: cleanWorkAmount,
            workMetric: cleanWorkMetric,
            postedAt: 'Custom Job',
            applyUrl:
                customApplyUrl.trim() ||
                `https://www.google.com/search?q=${encodeURIComponent(`${customTitle} ${customOrganization} careers`)}`,
            description: descText,
            organizationInfo: customOrganizationInfo.trim() || undefined,
            source: 'Manual',
            status: 'scouted',
            backgroundChecks: mergedChecks,
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        };

        const nextCampaign: PersistedJobCampaignData = {
            ...campaign,
            jobs: [newJob, ...campaign.jobs],
            updatedAt: now,
        };

        persistCampaign(nextCampaign);

        setCustomTitle('');
        setCustomOrganization('');
        setCustomLocation('');
        setCustomSeniorityLevel('mid');
        setCustomExperienceYears('0');
        setCustomExperienceMonths('0');
        setCustomCompensationAmount('');
        setCustomCompensationCurrency('');
        setCustomWorkAmount('');
        setCustomWorkMetric('');
        setCustomApplyUrl('');
        setCustomDescription('');
        setCustomOrganizationInfo('');
        setCustomBackgroundChecks(createDefaultBackgroundChecks());

        setShowCustomJobForm(false);
        setActiveModal(null);
        setActiveTab('scouted');

        addToast(`Added Job "${newJob.title}" at ${newJob.organization}!`, 'success');
    }, [
        campaign,
        customTitle,
        customOrganization,
        customLocation,
        searchLocation,
        customWorkArrangement,
        customTenureType,
        customScheduleType,
        customSeniorityLevel,
        customExperienceYears,
        customExperienceMonths,
        customCompensationAmount,
        customCompensationCurrency,
        customWorkAmount,
        customWorkMetric,
        customApplyUrl,
        customDescription,
        customOrganizationInfo,
        customBackgroundChecks,
        persistCampaign,
        addToast,
    ]);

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
        const nonEmptyCategories = COMPETENCY_CATEGORY_ORDER.filter(
            cat => competencies[cat].length > 0,
        );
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
                            <div
                                style={{
                                    fontSize: '0.72rem',
                                    fontWeight: 600,
                                    opacity: 0.85,
                                    marginBottom: '4px',
                                }}
                            >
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
                                        {item.requirement === 'preferred' && <span className="jb-chip-req-badge">★</span>}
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
            {/* Decorative Halftone & Angled Glass Ribbons */}
            <div className="jb-deco-grid" aria-hidden />
            <div className="jb-deco-stripe" aria-hidden />

            {/* Hidden File Input for Direct Resume Upload (Accepts PDF, Word, RTF, ODT, Markdown, Text, etc.) */}
            <input
                ref={resumeUploadInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.rtf,.odt,.txt,.md,.json,.csv,.tex,.html,.log,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                style={{ display: 'none' }}
                onChange={handleUploadResumeFile}
            />

            {/* ─── MAIN SPLIT VIEW: LEFT (RECRUITER SHOWCASE) + RIGHT (JOB BOARD) ─── */}
            <div className="jb-main-grid">
                {/* ═══ LEFT PANEL: Top Pills + Timeline Snapshot Bar + Centered AI Recruiter Sprite + Speech Bubble + 3-Button Dock ═══ */}
                <div className="jb-left-showcase">
                    {/* Top-Left Non-Redundant Action Pills + Full Timeline Snapshot Bar */}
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

                        {/* Workspace Snapshot Timeline Group */}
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
                                <button
                                    type="button"
                                    className="jb-step-btn"
                                    disabled={!canGoBack}
                                    onClick={handleSkipToFirst}
                                    title="First workspace turn (⏮)"
                                >
                                    ⏮
                                </button>
                                <button
                                    type="button"
                                    className="jb-step-btn"
                                    disabled={!canGoBack}
                                    onClick={handleGoBack}
                                    title="Previous workspace turn (◀)"
                                >
                                    ◀
                                </button>
                                <span className={`jb-turn-counter ${isViewingPastSnapshot ? 'is-past' : ''}`}>
                                    {displayMessages.length > 0
                                        ? `${currentIndex + 1}/${displayMessages.length}`
                                        : '0/0'}
                                </span>
                                <button
                                    type="button"
                                    className="jb-step-btn"
                                    disabled={!canGoForward}
                                    onClick={handleGoForward}
                                    title="Next workspace turn (▶)"
                                >
                                    ▶
                                </button>
                                <button
                                    type="button"
                                    className="jb-step-btn"
                                    disabled={!canGoForward}
                                    onClick={handleSkipToLatest}
                                    title="Latest workspace turn (⏭)"
                                >
                                    ⏭
                                </button>
                            </div>

                            {displayedMessage && !isStemDisplayed && (
                                <div className="jb-snapshot-actions">
                                    <button
                                        type="button"
                                        className="jb-step-btn"
                                        disabled={isLoading}
                                        onClick={() => {
                                            setFocusedMessageId(null);
                                            void branchChat(displayedMessage.id);
                                        }}
                                        title="Branch Workspace from this Turn (Jobs + Resumes + Characters + Messages)"
                                    >
                                        🌿
                                    </button>
                                    <button
                                        type="button"
                                        className="jb-step-btn"
                                        disabled={isLoading}
                                        onClick={() => {
                                            setFocusedMessageId(null);
                                            void cloneChat(displayedMessage.id);
                                        }}
                                        title="Clone Workspace up to this Turn (Jobs + Resumes + Characters + Messages)"
                                    >
                                        ⑂
                                    </button>
                                    {canDeleteDisplayed && (
                                        <button
                                            type="button"
                                            className="jb-step-btn jb-step-danger"
                                            onClick={() => void deleteMessage(displayedMessage.id)}
                                            title="Delete this Turn"
                                        >
                                            🗑
                                        </button>
                                    )}
                                    {isMassDeletingDisplayed ? (
                                        <>
                                            <button
                                                type="button"
                                                className="jb-step-btn jb-step-confirm"
                                                onClick={onMassDeleteConfirm}
                                                title="Confirm Rollback / Mass Delete from this Turn"
                                            >
                                                ✓
                                            </button>
                                            <button
                                                type="button"
                                                className="jb-step-btn"
                                                onClick={() => setMassDeleteId(null)}
                                                title="Cancel Rollback"
                                            >
                                                ✕
                                            </button>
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

                    {/* Centered Character Sprite + Speech Bubble with 1/10 Overlap */}
                    <div className="jb-character-stage">
                        <div className="jb-character-center-stage">
                            <div className="jb-sprite-anchor">
                                {activeRecruiter?.url ? (
                                    <img
                                        src={activeRecruiter.url}
                                        alt={activeRecruiter.name}
                                        crossOrigin="anonymous"
                                        className={`jb-character-sprite ${
                                            isLoading || isNarrating ? 'is-speaking' : ''
                                        }`}
                                        onClick={handleSpriteClick}
                                        title={`Click ${activeRecruiter.name} to interact`}
                                    />
                                ) : (
                                    <div className="jb-character-placeholder">
                                        <span>🕵️‍♀️</span>
                                        <p>Add a Character to act as your Personal Recruiter</p>
                                    </div>
                                )}

                                {/* Emblem Centered Over Character's Lower Torso */}
                                <div className="jb-emblem-stack">
                                    <div className="jb-emblem-logo">
                                        <span className="jb-emblem-sub">LOREREACTOR™ CAREER OPS</span>
                                        <span className="jb-emblem-main">HIRE ME!</span>
                                    </div>
                                </div>

                                {/* Speech Bubble (Only shown when not generating and actual message content exists) */}
                                {hasSpeechBubbleContent && (
                                    !isSpeechBubbleHidden ? (
                                        <div className="jb-speech-bubble">
                                            <div className="jb-speech-bubble-header">
                                                <span className="jb-speech-speaker">
                                                    {activeRecruiter?.name || 'AI Recruiter'}
                                                </span>
                                                <div className="jb-speech-actions">
                                                    {isLoading ? (
                                                        <button
                                                            type="button"
                                                            className="jb-speech-btn jb-speech-btn-stop"
                                                            onClick={stopGeneration}
                                                            title="Stop generation"
                                                        >
                                                            ⏹
                                                        </button>
                                                    ) : (
                                                        <>
                                                            {lastRecruiterMessage && onPlayVoice && (
                                                                <button
                                                                    type="button"
                                                                    className="jb-speech-btn"
                                                                    onClick={() =>
                                                                        onPlayVoice(
                                                                            lastRecruiterMessage.text,
                                                                            lastRecruiterMessage.character,
                                                                        )
                                                                    }
                                                                    title="Play Recruiter Voice"
                                                                >
                                                                    🔊
                                                                </button>
                                                            )}
                                                            {lastRecruiterMessage && (
                                                                <button
                                                                    type="button"
                                                                    className="jb-speech-btn"
                                                                    onClick={() =>
                                                                        onRegenerateFromMessage(
                                                                            lastRecruiterMessage.id,
                                                                            interactionData?.protagonistIds || [],
                                                                        )
                                                                    }
                                                                    title="Regenerate Recruiter Advice"
                                                                >
                                                                    ↻
                                                                </button>
                                                            )}
                                                        </>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="jb-speech-btn"
                                                        onClick={() => setIsSpeechBubbleHidden(true)}
                                                        title="Hide dialogue bubble (automatically re-opens when a new message arrives)"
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
                                            title={`Show ${activeRecruiter?.name || 'AI Recruiter'}'s dialogue bubble`}
                                        >
                                            <span>💬</span>
                                        </button>
                                    )
                                )}
                            </div>
                        </div>

                        {/* Full-Width Schedule / Equipped Resume Strip Above the 3-Button Dock */}
                        <div className="jb-schedule-banner">
                            {activeResumeFile ? (
                                <span>
                                    📄 Equipped (#{activeResumeFile.fileIndex}/{candidateResumeFiles.length}):{' '}
                                    <strong>{getFileBaseName(activeResumeFile.path)}</strong> •{' '}
                                    {extractedResume.totalCount} Competencies (
                                    {resumeBreakdownText || 'Ready'}) •{' '}
                                    {analyzedJobsCount}/{computedMatches.length} Jobs Analyzed
                                </span>
                            ) : (
                                <span>
                                    ⚠️ No Resume Equipped — Click <strong>Resume</strong> below or talk with your Recruiter to analyze jobs!
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Bottom-Left Slanted 3-Button Dock (Resume | Skill Overlap | Mock Interview) */}
                    <div className="jb-bottom-dock">
                        <button
                            type="button"
                            className={`jb-dock-btn ${activeModal === 'resume' ? 'active' : ''}`}
                            onClick={() => setActiveModal('resume')}
                        >
                            <span className="jb-dock-icon">📄</span>
                            <span className="jb-dock-label">Resume</span>
                        </button>
                        <button
                            type="button"
                            className={`jb-dock-btn ${activeModal === 'overlap' ? 'active' : ''}`}
                            onClick={() => setActiveModal('overlap')}
                        >
                            <span className="jb-dock-icon">📊</span>
                            <span className="jb-dock-label">Skill Overlap</span>
                        </button>
                        <button
                            type="button"
                            className={`jb-dock-btn ${activeModal === 'mock' ? 'active' : ''}`}
                            onClick={() => setActiveModal('mock')}
                        >
                            <span className="jb-dock-icon">🎤</span>
                            <span className="jb-dock-label">Mock Interview</span>
                        </button>
                    </div>
                </div>

                {/* ═══ RIGHT PANEL: Single General Search Bar + Slanted-Tab Job List Panel ═══ */}
                <div className="jb-right-job-panel">
                    {/* Single Outside General Search Bar + Action Buttons */}
                    <div className="jb-job-search-bar">
                        <div
                            className="jb-search-input-wrap"
                            title="General search across displayed jobs (title, organization, location, arrangement, tenure, schedule, seniority, experience, compensation, currency, work amount, work metric, competencies, or background checks)"
                        >
                            <span className="jb-search-icon">🔎</span>
                            <input
                                type="text"
                                className="jb-search-input"
                                value={jobFilterQuery}
                                onChange={e => setJobFilterQuery(e.target.value)}
                                onKeyDown={e => e.stopPropagation()}
                                placeholder="Search jobs (title, org, location, seniority, currency, tech/soft skills)..."
                            />
                            {jobFilterQuery && (
                                <button
                                    type="button"
                                    className="jb-search-clear"
                                    onClick={() => setJobFilterQuery('')}
                                    title="Clear search"
                                >
                                    ×
                                </button>
                            )}
                        </div>
                        <div className="jb-quick-scout-wrap">
                            <button
                                type="button"
                                className="jb-quick-scout-btn"
                                disabled={isScouting}
                                onClick={() => setActiveModal('scout')}
                                title="Open detailed Job Scout Radar (Role, Location, Arrangement, Tenure, Schedule, Seniority, Work Experience & API filters)"
                            >
                                {isScouting ? '⏳' : '🛰️ Scout'}
                            </button>
                            <button
                                type="button"
                                className="jb-quick-scout-btn"
                                disabled={isBatchAnalyzing}
                                onClick={() => void handleAnalyzeAllJobs()}
                                title="Run Option B + Option A (Decision Model) analysis across all jobs using your equipped resume and conversation history"
                            >
                                {isBatchAnalyzing ? '⏳' : '⚡ Analyze All'}
                            </button>
                            <button
                                type="button"
                                className="jb-quick-add-btn"
                                onClick={() => {
                                    setShowCustomJobForm(true);
                                    setActiveModal('scout');
                                }}
                                title="Add or paste a custom job"
                            >
                                ＋
                            </button>
                        </div>
                    </div>

                    {/* 3 Slanted Parallelogram Tabs: Scouted | Suggested | Applied */}
                    <div className="jb-job-tabs">
                        <button
                            type="button"
                            className={`jb-job-tab ${activeTab === 'scouted' ? 'active' : ''}`}
                            onClick={() => setActiveTab('scouted')}
                        >
                            <span className="jb-job-tab-text">
                                Scouted <small>({tabCounts.scouted})</small>
                            </span>
                        </button>
                        <button
                            type="button"
                            className={`jb-job-tab ${activeTab === 'suggested' ? 'active' : ''}`}
                            onClick={() => setActiveTab('suggested')}
                        >
                            <span className="jb-job-tab-text">
                                Suggested <small>({tabCounts.suggested})</small>
                            </span>
                        </button>
                        <button
                            type="button"
                            className={`jb-job-tab ${activeTab === 'applied' ? 'active' : ''}`}
                            onClick={() => setActiveTab('applied')}
                        >
                            <span className="jb-job-tab-text">
                                Applied <small>({tabCounts.applied})</small>
                            </span>
                        </button>
                    </div>

                    {/* Numbered Job List */}
                    <div className="jb-job-list">
                        {filteredMatchesForTab.map((match, idx) => {
                            const jobNumber = String(idx + 1).padStart(2, '0');
                            const {
                                job,
                                isAnalyzed,
                                matchScore,
                                allMatchedItems,
                                allMissingItems,
                                isLockedJob,
                            } = match;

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
                                <div
                                    key={job.id}
                                    className={`jb-job-card ${isLockedJob ? 'is-locked' : ''}`}
                                >
                                    {/* Left Job Number Block */}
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

                                    {/* Center Job Info */}
                                    <div className="jb-job-info-col">
                                        <div className="jb-job-title-row">
                                            <span className="jb-job-title">{job.title}</span>
                                        </div>
                                        <div className="jb-job-meta-row">
                                            <span className="jb-job-organization-tag">
                                                🏛️ {job.organization}
                                            </span>
                                            <span className="jb-job-loc-tag">
                                                📍 {job.location}
                                            </span>
                                            <span className="jb-job-arrangement-tag">
                                                {formatWorkArrangementBadge(job.workArrangement)}
                                            </span>
                                            <span className="jb-job-tenure-tag">
                                                {formatTenureBadge(job.tenureType)}
                                            </span>
                                            <span className="jb-job-schedule-tag">
                                                {formatScheduleBadge(job.scheduleType)}
                                            </span>
                                            <span className="jb-job-arrangement-tag">
                                                {formatSeniorityBadge(job.seniorityLevel)}
                                            </span>
                                            <span className="jb-job-tenure-tag">
                                                {formatWorkExperienceBadge(job.experienceYears, job.experienceMonths)}
                                            </span>
                                            {compBadge && (
                                                <span className="jb-job-salary-tag">
                                                    💰 {compBadge}
                                                </span>
                                            )}
                                            {confirmedYesCheckCount > 0 && (
                                                <span
                                                    className="jb-job-mock-tag"
                                                    title="Present Background Checks required for this job"
                                                >
                                                    ⚖️ {confirmedYesCheckCount} Check{confirmedYesCheckCount > 1 ? 's' : ''}
                                                </span>
                                            )}
                                            {hasCurrentRecruiterVerdict && (
                                                <span className="jb-job-mock-tag">
                                                    💬 {activeRecruiter?.name} Verdict
                                                </span>
                                            )}
                                            {job.mockInterviewCleared && (
                                                <span className="jb-job-mock-tag">
                                                    🎤 Mock Drilled
                                                </span>
                                            )}
                                        </div>

                                        {/* Mini Competency Overlap Chips (Ordered by priority: Technical -> Tools -> Certs -> Methods -> Soft -> Languages) */}
                                        {isAnalyzed && (allMatchedItems.length > 0 || allMissingItems.length > 0) && (
                                            <div className="jb-job-skills-row">
                                                {allMatchedItems.slice(0, 4).map(item => {
                                                    const catIcon =
                                                        COMPETENCY_CATEGORY_META[
                                                            getCompetencyCategoryByLabel(item.label)
                                                        ].icon;
                                                    return (
                                                        <span key={item.label} className={`jb-skill-chip matched ${item.requirement}`} title={item.requirement === 'preferred' ? 'Preferred' : 'Required'}>
                                                            ✓ {catIcon} {item.label}
                                                            {item.requirement === 'preferred' && <span className="jb-chip-req-badge">★</span>}
                                                        </span>
                                                    );
                                                })}
                                                {allMissingItems.slice(0, 2).map(item => {
                                                    const catIcon =
                                                        COMPETENCY_CATEGORY_META[
                                                            getCompetencyCategoryByLabel(item.label)
                                                        ].icon;
                                                    return (
                                                        <span key={item.label} className={`jb-skill-chip missing ${item.requirement}`} title={item.requirement === 'preferred' ? 'Preferred' : 'Required'}>
                                                            + {catIcon} {item.label}
                                                            {item.requirement === 'preferred' && <span className="jb-chip-req-badge">★</span>}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>

                                    {/* Right Slanted Action Button */}
                                    <div className="jb-job-action-col">
                                        {isLockedJob ? (
                                            <button
                                                type="button"
                                                className="jb-enter-btn locked"
                                                onClick={() => handleUnlockOrEnterJob(match)}
                                                title="Low Match (<50%) — Click to unlock and inspect job!"
                                            >
                                                <span className="jb-enter-btn-bg">Enter</span>
                                                <span className="jb-lock-overlay">🔒</span>
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                className="jb-enter-btn"
                                                onClick={() => handleUnlockOrEnterJob(match)}
                                                title="Enter Job Briefing"
                                            >
                                                <span>Enter</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        {filteredMatchesForTab.length === 0 && (
                            <div className="jb-empty-jobs">
                                <span className="jb-empty-icon">
                                    {jobFilterQuery
                                        ? '🔎'
                                        : activeTab === 'applied'
                                          ? '🏆'
                                          : '🛰️'}
                                </span>
                                <p>
                                    {jobFilterQuery ? (
                                        `No jobs in "${activeTab}" match "${jobFilterQuery}".`
                                    ) : (
                                        <>
                                            {activeTab === 'scouted' &&
                                                'No scouted jobs in this tab. Click "🛰️ Scout" in the top bar to scout new listings!'}
                                            {activeTab === 'suggested' &&
                                                'No Suggested jobs yet. Analyze jobs or ask your AI Recruiter to evaluate a job!'}
                                            {activeTab === 'applied' &&
                                                'You have not applied to any jobs yet. Enter a job and click Apply Now!'}
                                        </>
                                    )}
                                </p>
                                {jobFilterQuery ? (
                                    <button
                                        type="button"
                                        className="jb-cta-btn"
                                        onClick={() => setJobFilterQuery('')}
                                    >
                                        Clear Search Filter
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="jb-cta-btn"
                                        onClick={() =>
                                            setActiveModal(activeTab === 'applied' ? 'overlap' : 'scout')
                                        }
                                    >
                                        {activeTab === 'applied'
                                            ? '📊 View Skill Overlap'
                                            : '🛰️ Scout New Jobs'}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* ═══════════════════════════════════════════════════════════════════════
                PORTAL MODALS
            ════════════════════════════════════════════════════════════════════════ */}

            {/* MODAL 0: CAMPAIGN PLAY GUIDE */}
            {activeModal === 'guide' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">CAMPAIGN PLAY GUIDE</span>
                                    <h2>ℹ️ How the Career Ops Campaign Works</h2>
                                </div>
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        1. 📄 Equip Your Resume & Talk with Your Recruiter
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Drop or upload your resumes (PDF, Word, RTF, Markdown, or Text) in <code>interactionData.fileHistories</code> and converse with your AI Recruiter. Selecting an existing resume and uploading a file replaces that resume, or choose <strong>＋ Add New Resume...</strong> to add another resume!
                                    </p>
                                </div>
                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        2. ⚡ Multi-Category Competency Analysis (Option B + Option A Decision Model)
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        All scouted jobs start unanalyzed (<code>--%</code>). Click <strong>⚡ Analyze Job</strong>, <strong>⚡ Analyze All</strong>, or <strong>🔍 Ask Recruiter Verdict</strong> to compute weighted overlap across 12 categories (⚙️ Technical, 🧰 Tools, 🏅 Certifications, 🏗️ Methodologies, 👑 Leadership, 🤝 Collaboration, 🧠 Cognitive, 🚀 Execution, 🌱 Adaptability, ✍️ Written, 🗣️ Verbal, 🌐 Languages), infer background checks, and—when a Decision Model is active—evaluate your fit score!
                                    </p>
                                </div>
                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        3. ⚖️ Background Check Intelligence (Present / Unknown / Not-Present)
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Every job briefing displays a read-only readout of 17 ordered background check categories (ordered from highest real-world likelihood to lowest): <strong>Present</strong>, <strong>Unknown</strong>, and <strong>Not-Present</strong>, inferred from the job intelligence and recruiter analysis.
                                    </p>
                                </div>
                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        4. 👤 Per-Character Recruiter Verdicts & 🎤 Mock Interviews
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Each AI Character stores their own independent verdict on every job under <code>characterVerdicts[characterId]</code> in <code>.lorereactor/job_campaign.json</code>. Launch a <strong>Mock Interview</strong> to drill your top overlapping competencies!
                                    </p>
                                </div>
                            </div>
                            <div className="jb-modal-footer">
                                <button
                                    type="button"
                                    className="jb-action-btn primary"
                                    onClick={() => setActiveModal(null)}
                                >
                                    Got It, Sensei!
                                </button>
                            </div>
                        </div>
                    </div>,
                )}

            {/* MODAL 1: JOB BRIEFING DOSSIER MODAL (READ-ONLY INTELLIGENCE DOSSIER) */}
            {activeModal === 'briefing' &&
                selectedJobMatch &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card jb-briefing-modal"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">JOB BRIEFING</span>
                                    <h2>{selectedJobMatch.job.title}</h2>
                                    <p className="jb-modal-sub">
                                        🏛️ <strong>{selectedJobMatch.job.organization}</strong> • 📍{' '}
                                        {selectedJobMatch.job.location} •{' '}
                                        {formatWorkArrangementBadge(selectedJobMatch.job.workArrangement)} •{' '}
                                        {formatTenureBadge(selectedJobMatch.job.tenureType)} •{' '}
                                        {formatScheduleBadge(selectedJobMatch.job.scheduleType)} •{' '}
                                        {formatSeniorityBadge(selectedJobMatch.job.seniorityLevel)} •{' '}
                                        {formatWorkExperienceBadge(
                                            selectedJobMatch.job.experienceYears,
                                            selectedJobMatch.job.experienceMonths,
                                        )}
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
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                <div className="jb-job-status-bar">
                                    <span className="jb-status-label">
                                        Job Status:{' '}
                                        <strong>
                                            {formatJobStatusBadge(selectedJobMatch.job.status)}
                                        </strong>
                                    </span>
                                    <div className="jb-status-pills">
                                        <button
                                            type="button"
                                            className="jb-status-pill"
                                            disabled={isAnalyzingJobId === selectedJobMatch.job.id}
                                            onClick={() =>
                                                void handleAnalyzeSingleJob(selectedJobMatch.job, false)
                                            }
                                            title="Analyze this job using your resume, conversation history, and Decision Model"
                                        >
                                            {isAnalyzingJobId === selectedJobMatch.job.id
                                                ? '⏳ Analyzing...'
                                                : '⚡ Analyze Job'}
                                        </button>
                                        <button
                                            type="button"
                                            className="jb-status-pill danger"
                                            onClick={() =>
                                                handleDeleteJob(selectedJobMatch.job.id)
                                            }
                                            title="Delete this job"
                                        >
                                            🗑 Delete
                                        </button>
                                    </div>
                                </div>

                                <div className="jb-briefing-grid">
                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            🟢 Overlapping Strengths (
                                            {selectedJobMatch.allMatchedLabels.length})
                                        </span>
                                        {renderCategorizedCompetencyBlocks(
                                            selectedJobMatch.matchedCompetencies,
                                            'matched',
                                        )}
                                    </div>
                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            🟡 Missing / Stretch Requirements (
                                            {selectedJobMatch.allMissingLabels.length})
                                        </span>
                                        {renderCategorizedCompetencyBlocks(
                                            selectedJobMatch.missingCompetencies,
                                            'missing',
                                        )}
                                    </div>
                                </div>

                                {/* Read-Only Ordered Background Check Intelligence Panel */}
                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        🛡️ Background Check Intelligence
                                    </span>
                                    <div className="jb-bg-check-grid">
                                        {BACKGROUND_CHECK_DEFINITIONS.map((def, orderIdx) => {
                                            const val: tristateInteger =
                                                selectedJobMatch.job.backgroundChecks?.[def.key] ?? 0;
                                            const stateClass =
                                                val === 1
                                                    ? 'is-yes'
                                                    : val === -1
                                                      ? 'is-no'
                                                      : 'is-unknown';
                                            return (
                                                <div
                                                    key={def.key}
                                                    className={`jb-bg-check-chip is-readonly ${stateClass}`}
                                                    title={`${orderIdx + 1}. ${def.label}: ${def.description} (${formatTristateStatusLabel(val)})`}
                                                >
                                                    <span>
                                                        {def.icon} {def.shortLabel}
                                                    </span>
                                                    <span className="jb-bg-check-state">
                                                        {formatTristateStatusLabel(val)}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {compiledActiveRecruiterVerdict && (
                                    <div className="jb-recruiter-note-box">
                                        <span className="jb-section-title">
                                            💬 {activeRecruiter?.name || 'AI Recruiter'}&apos;s Verdict
                                        </span>
                                        <div className="jb-recruiter-verdict-body message-text">
                                            {formatDisplayMessageText(compiledActiveRecruiterVerdict)}
                                        </div>
                                    </div>
                                )}

                                {otherCharacterVerdictsForSelectedJob.map(entry => (
                                    <div key={entry.characterId} className="jb-recruiter-note-box">
                                        <span className="jb-section-title">
                                            💬 {entry.characterName}&apos;s Verdict
                                        </span>
                                        <div className="jb-recruiter-verdict-body message-text">
                                            {formatDisplayMessageText(entry.compiledVerdict)}
                                        </div>
                                    </div>
                                ))}

                                {selectedJobMatch.job.organizationInfo && (
                                    <div className="jb-briefing-section">
                                        <span className="jb-section-title">
                                            🏛️ Organization Intelligence
                                        </span>
                                        <div className="jb-description-box">
                                            {selectedJobMatch.job.organizationInfo}
                                        </div>
                                    </div>
                                )}

                                <div className="jb-briefing-section">
                                    <span className="jb-section-title">📋 Job Description</span>
                                    <div className="jb-description-box">
                                        {selectedJobMatch.job.description}
                                    </div>
                                </div>
                            </div>
                            <div className="jb-modal-footer jb-briefing-footer">
                                <div className="jb-briefing-footer-row">
                                    <button
                                        type="button"
                                        className="jb-action-btn secondary"
                                        onClick={() => void handleAskRecruiterToEvaluateJob(selectedJobMatch)}
                                    >
                                        <span>🔍 Ask {activeRecruiter?.name || 'Recruiter'} Verdict</span>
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

            {/* MODAL 2: SCOUT JOBS RADAR */}
            {activeModal === 'scout' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">JOB SCOUT RADAR</span>
                                    <h2>🔍 Scout Jobs</h2>
                                </div>
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                <div className="jb-briefing-section">
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label">
                                                Target Role / Tech Stack
                                            </label>
                                            <input
                                                type="text"
                                                className="editor-input"
                                                value={searchQuery}
                                                onChange={e => setSearchQuery(e.target.value)}
                                                placeholder="e.g. Machine Learning Engineer TypeScript"
                                            />
                                        </div>
                                        <div>
                                            <label className="editor-label">Geographic Location</label>
                                            <input
                                                type="text"
                                                className="editor-input"
                                                value={searchLocation}
                                                onChange={e => setSearchLocation(e.target.value)}
                                                placeholder="e.g. Kuala Lumpur, Singapore, Tokyo"
                                            />
                                        </div>
                                    </div>
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label">Work Arrangement</label>
                                            <select
                                                className="editor-select"
                                                value={workArrangementFilter}
                                                onChange={e =>
                                                    setWorkArrangementFilter(
                                                        e.target.value as 'all' | WorkArrangement,
                                                    )
                                                }
                                            >
                                                <option value="all">All Arrangements</option>
                                                <option value="remote">🌐 Remote</option>
                                                <option value="hybrid">🔄 Hybrid</option>
                                                <option value="onsite">🏢 On-Site</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="editor-label">Tenure Category</label>
                                            <select
                                                className="editor-select"
                                                value={tenureFilter}
                                                onChange={e =>
                                                    setTenureFilter(
                                                        e.target.value as 'all' | JobTenureType,
                                                    )
                                                }
                                            >
                                                <option value="all">All Tenures</option>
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
                                                value={scheduleFilter}
                                                onChange={e =>
                                                    setScheduleFilter(
                                                        e.target.value as 'all' | JobScheduleType,
                                                    )
                                                }
                                            >
                                                <option value="all">All Schedules</option>
                                                <option value="full-time">⏱️ Full-Time</option>
                                                <option value="part-time">⏳ Part-Time</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="editor-label">Seniority Level</label>
                                            <select
                                                className="editor-select"
                                                value={seniorityFilter}
                                                onChange={e =>
                                                    setSeniorityFilter(
                                                        e.target.value as 'all' | JobSeniorityLevel,
                                                    )
                                                }
                                            >
                                                <option value="all">All Seniority Levels</option>
                                                <option value="junior">🌱 Junior</option>
                                                <option value="mid">⚡ Mid</option>
                                                <option value="senior">👑 Senior</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label">
                                                Work Experience — Number Of Years
                                            </label>
                                            <input
                                                type="number"
                                                min={0}
                                                max={50}
                                                className="editor-input"
                                                value={experienceYearsFilter}
                                                onChange={e => setExperienceYearsFilter(e.target.value)}
                                                placeholder="Any Years (e.g. 2)"
                                            />
                                        </div>
                                        <div>
                                            <label className="editor-label">
                                                Work Experience — Number Of Months
                                            </label>
                                            <input
                                                type="number"
                                                min={0}
                                                max={11}
                                                className="editor-input"
                                                value={experienceMonthsFilter}
                                                onChange={e => setExperienceMonthsFilter(e.target.value)}
                                                placeholder="Any Months (0 – 11)"
                                            />
                                        </div>
                                    </div>
                                    <div className="editor-row-full">
                                        <div>
                                            <label className="editor-label">API Provider</label>
                                            <select
                                                className="editor-select"
                                                value={searchProvider}
                                                onChange={e =>
                                                    setSearchProvider(
                                                        e.target.value as
                                                            | 'auto'
                                                            | 'JSearch'
                                                            | 'Google Jobs',
                                                    )
                                                }
                                            >
                                                <option value="auto">
                                                    Auto (JSearch + Google Jobs)
                                                </option>
                                                <option value="JSearch">
                                                    OpenWeb Ninja (JSearch API)
                                                </option>
                                                <option value="Google Jobs">
                                                    SerpApi (Google Jobs API)
                                                </option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="jb-api-status-strip">
                                        <span>
                                            🔑 Active API Key Container:{' '}
                                            <strong>
                                                {selectedApiKeyContainer?.name || 'None Selected'}
                                            </strong>
                                        </span>
                                        <button
                                            type="button"
                                            className="jb-inline-link-btn"
                                            onClick={() => {
                                                setActiveModal(null);
                                                modals.applicationProgrammingInterfaceKeyContainerList?.onOpen();
                                            }}
                                        >
                                            Configure
                                        </button>
                                    </div>
                                    <div className="jb-scout-actions-row">
                                        <button
                                            type="button"
                                            className="jb-action-btn primary"
                                            disabled={isScouting}
                                            onClick={handleRunApiScout}
                                        >
                                            {isScouting
                                                ? '⏳ Scouting APIs...'
                                                : '🛰️ Fetch Live Jobs'}
                                        </button>
                                        <button
                                            type="button"
                                            className="jb-action-btn secondary"
                                            onClick={() => setShowCustomJobForm(v => !v)}
                                        >
                                            {showCustomJobForm
                                                ? '▾ Hide Custom Job Form'
                                                : '＋ Paste / Add Custom Job'}
                                        </button>
                                    </div>
                                </div>

                                {showCustomJobForm && (
                                    <div className="jb-custom-job-form">
                                        <span className="jb-section-title">
                                            ＋ Create Custom Job
                                        </span>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">Job Title *</label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customTitle}
                                                    onChange={e => setCustomTitle(e.target.value)}
                                                    placeholder="e.g. Endministrator / AI Research Engineer"
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">
                                                    Organization Name *
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customOrganization}
                                                    onChange={e => setCustomOrganization(e.target.value)}
                                                    placeholder="e.g. Endfield Industries / S.C.H.A.L.E"
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">Geographic Location</label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customLocation}
                                                    onChange={e => setCustomLocation(e.target.value)}
                                                    placeholder="e.g. Kuala Lumpur, Malaysia (defaults to Unknown Location)"
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">Application URL</label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customApplyUrl}
                                                    onChange={e => setCustomApplyUrl(e.target.value)}
                                                    placeholder="https://..."
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">Work Arrangement</label>
                                                <select
                                                    className="editor-select"
                                                    value={customWorkArrangement}
                                                    onChange={e =>
                                                        setCustomWorkArrangement(
                                                            e.target.value as WorkArrangement,
                                                        )
                                                    }
                                                >
                                                    <option value="remote">🌐 Remote</option>
                                                    <option value="hybrid">🔄 Hybrid</option>
                                                    <option value="onsite">🏢 On-Site</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="editor-label">Tenure Category</label>
                                                <select
                                                    className="editor-select"
                                                    value={customTenureType}
                                                    onChange={e =>
                                                        setCustomTenureType(
                                                            e.target.value as JobTenureType,
                                                        )
                                                    }
                                                >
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
                                                    value={customScheduleType}
                                                    onChange={e =>
                                                        setCustomScheduleType(
                                                            e.target.value as JobScheduleType,
                                                        )
                                                    }
                                                >
                                                    <option value="full-time">⏱️ Full-Time</option>
                                                    <option value="part-time">⏳ Part-Time</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="editor-label">Seniority Level</label>
                                                <select
                                                    className="editor-select"
                                                    value={customSeniorityLevel}
                                                    onChange={e =>
                                                        setCustomSeniorityLevel(
                                                            e.target.value as JobSeniorityLevel,
                                                        )
                                                    }
                                                >
                                                    <option value="junior">🌱 Junior</option>
                                                    <option value="mid">⚡ Mid</option>
                                                    <option value="senior">👑 Senior</option>
                                                </select>
                                            </div>
                                        </div>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">
                                                    Work Experience — Number Of Years
                                                </label>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={50}
                                                    className="editor-input"
                                                    value={customExperienceYears}
                                                    onChange={e => setCustomExperienceYears(e.target.value)}
                                                    placeholder="0"
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">
                                                    Work Experience — Number Of Months
                                                </label>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={11}
                                                    className="editor-input"
                                                    value={customExperienceMonths}
                                                    onChange={e => setCustomExperienceMonths(e.target.value)}
                                                    placeholder="0"
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">
                                                    Compensation Amount (Optional)
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customCompensationAmount}
                                                    onChange={e => setCustomCompensationAmount(e.target.value)}
                                                    placeholder="e.g. 250,000, 120,000 – 150,000, 500"
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">
                                                    Compensation Currency (Optional)
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customCompensationCurrency}
                                                    onChange={e => setCustomCompensationCurrency(e.target.value)}
                                                    placeholder="e.g. T-Creds, Gold Coins, USD, RM, Pyroxenes"
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row">
                                            <div>
                                                <label className="editor-label">
                                                    Work Amount (Optional)
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customWorkAmount}
                                                    onChange={e => setCustomWorkAmount(e.target.value)}
                                                    placeholder="e.g. 1, 10, 40"
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">
                                                    Work Metric (Optional)
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customWorkMetric}
                                                    onChange={e => setCustomWorkMetric(e.target.value)}
                                                    placeholder="e.g. year, month, hour, quest, task, object, person"
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row-full">
                                            <label className="editor-label">
                                                Job Description & Requirements
                                            </label>
                                            <textarea
                                                className="editor-textarea"
                                                rows={4}
                                                value={customDescription}
                                                onChange={e => setCustomDescription(e.target.value)}
                                                placeholder="Paste full job description here so your AI Recruiter can analyze competency overlap and background checks..."
                                            />
                                        </div>
                                        <div className="editor-row-full">
                                            <label className="editor-label">
                                                Organization Info (Optional)
                                            </label>
                                            <textarea
                                                className="editor-textarea"
                                                rows={2}
                                                value={customOrganizationInfo}
                                                onChange={e => setCustomOrganizationInfo(e.target.value)}
                                                placeholder="Organization overview, lore, or background notes..."
                                            />
                                        </div>
                                        <div className="editor-row-full">
                                            <label className="editor-label">
                                                Background Checks
                                            </label>
                                            <div className="jb-bg-check-grid">
                                                {BACKGROUND_CHECK_DEFINITIONS.map((def, orderIdx) => {
                                                    const val: tristateInteger =
                                                        customBackgroundChecks[def.key] ?? 0;
                                                    const stateClass =
                                                        val === 1
                                                            ? 'is-yes'
                                                            : val === -1
                                                              ? 'is-no'
                                                              : 'is-unknown';
                                                    return (
                                                        <button
                                                            key={def.key}
                                                            type="button"
                                                            className={`jb-bg-check-chip ${stateClass}`}
                                                            onClick={() =>
                                                                setCustomBackgroundChecks(prev => ({
                                                                    ...prev,
                                                                    [def.key]: cycleTristateInteger(
                                                                        prev[def.key] ?? 0,
                                                                    ),
                                                                }))
                                                            }
                                                            title={`${orderIdx + 1}. ${def.label}: ${def.description} (${formatTristateStatusLabel(val)})`}
                                                        >
                                                            <span>
                                                                {def.icon} {def.shortLabel}
                                                            </span>
                                                            <span className="jb-bg-check-state">
                                                                {formatTristateStatusLabel(val)}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            className="jb-action-btn accent"
                                            style={{ width: '100%', marginTop: '8px' }}
                                            onClick={handleAddCustomJob}
                                        >
                                            ✓ Add Job to Board
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>,
                )}

            {/* MODAL 3: RESUME LOADOUT & EDITOR */}
            {activeModal === 'resume' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card jb-briefing-modal"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <FileDropArea
                                onDropFiles={files => {
                                    void handleEquipResumeFiles(files);
                                }}
                                acceptedTypes={RESUME_ACCEPTED_FILE_CATEGORIES}
                                overlayTitle={
                                    !isCreatingNewResume && activeResumeFile
                                        ? `Drop File to Replace #${activeResumeFile.fileIndex} (${getFileBaseName(activeResumeFile.path)})`
                                        : 'Drop File to Add New Resume'
                                }
                                overlaySubtitle="Supports PDF, Word (.docx, .doc), RTF, ODT, Markdown, Text & Code files"
                                style={{ height: 'auto', maxHeight: 'inherit' }}
                            >
                                <div className="jb-modal-header">
                                    <div className="jb-modal-header-title">
                                        <span className="jb-modal-tag">RESUME LOADOUT</span>
                                        <h2>📄 Equip & Tailor Your Resumes</h2>
                                        <p className="jb-modal-sub">
                                            Select an existing resume to replace it when uploading/dropping a file, or select <strong>＋ Add New Resume...</strong> to add another resume to <code>interactionData.fileHistories</code>!
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        className="close-button"
                                        onClick={() => setActiveModal(null)}
                                    >
                                        ×
                                    </button>
                                </div>
                                <div className="modal-body jb-modal-body">
                                    <div className="jb-resume-toolbar">
                                        <div className="jb-resume-selector-group">
                                            <label className="editor-label">
                                                Selected Resume Slot ({candidateResumeFiles.length} in workspace):
                                            </label>
                                            <select
                                                className="editor-select"
                                                value={
                                                    isCreatingNewResume || !activeResumeFile
                                                        ? NEW_RESUME_SELECT_VALUE
                                                        : activeResumeFile.fileIndex
                                                }
                                                onChange={e => {
                                                    const val = e.target.value;
                                                    if (val === NEW_RESUME_SELECT_VALUE) {
                                                        handleStartCreateNewResumeSlot();
                                                        return;
                                                    }
                                                    setIsCreatingNewResume(false);
                                                    if (!campaign) return;
                                                    persistCampaign({
                                                        ...campaign,
                                                        activeResumeFileIndex: val || null,
                                                    });
                                                }}
                                            >
                                                {candidateResumeFiles.map(f => (
                                                    <option key={f.fileIndex} value={f.fileIndex}>
                                                        #{f.fileIndex} — {f.path}
                                                    </option>
                                                ))}
                                                <option value={NEW_RESUME_SELECT_VALUE}>
                                                    ＋ Add New Resume...
                                                </option>
                                            </select>
                                        </div>
                                        <div className="jb-resume-upload-btns">
                                            <button
                                                type="button"
                                                className="jb-action-btn secondary"
                                                onClick={handleStartCreateNewResumeSlot}
                                                title="Switch to a new resume slot so your next upload or save adds a new resume"
                                            >
                                                ＋ New Resume
                                            </button>
                                            <button
                                                type="button"
                                                className="jb-action-btn secondary"
                                                onClick={() => resumeUploadInputRef.current?.click()}
                                                title={
                                                    !isCreatingNewResume && activeResumeFile
                                                        ? `Upload PDF, Word, or Text file to replace #${activeResumeFile.fileIndex} (${activeResumeFile.path})`
                                                        : 'Upload PDF, Word (.docx/.doc), RTF, ODT, Markdown, or Text file as a new resume'
                                                }
                                            >
                                                {!isCreatingNewResume && activeResumeFile
                                                    ? `📤 Upload to Replace #${activeResumeFile.fileIndex}`
                                                    : '📤 Upload New Resume'}
                                            </button>
                                            <button
                                                type="button"
                                                className="jb-action-btn accent"
                                                onClick={() => setIsEditingResume(v => !v)}
                                            >
                                                {isEditingResume
                                                    ? '👁️ Preview Competencies'
                                                    : '✎ Edit Resume Text'}
                                            </button>
                                        </div>
                                    </div>

                                    {isCreatingNewResume && (
                                        <div className="editor-row-full">
                                            <label className="editor-label">
                                                New Resume Filename (for manual text save):
                                            </label>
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

                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            ⚡ Detected Resume Competencies ({extractedResume.totalCount})
                                        </span>
                                        {extractedResume.totalCount > 0 ? (
                                            renderCategorizedCompetencyBlocks(
                                                extractedResume.byCategory,
                                                'matched',
                                            )
                                        ) : (
                                            <span className="jb-muted-hint">
                                                {!isCreatingNewResume && activeResumeFile
                                                    ? `Drag & drop a file anywhere here to replace #${activeResumeFile.fileIndex} (${getFileBaseName(activeResumeFile.path)}), or edit below!`
                                                    : 'Drag & drop a PDF, Word, or text resume anywhere into this modal, or paste below, to add a new resume!'}
                                            </span>
                                        )}
                                    </div>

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
                                            placeholder="Drag & drop a PDF, Word (.docx), or Markdown resume anywhere in this window, or paste your resume text here..."
                                        />
                                    </div>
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
                                            setActiveModal(null);
                                            await dispatchRecruiterPrompt(
                                                `Please review my resume in [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path}) and critique its technical, tool, methodology, certification, and soft-skill strengths, weak spots, and which of our scouted jobs in ${JOB_CAMPAIGN_STORAGE_PATH} I should prioritize!`,
                                            );
                                        }}
                                    >
                                        💬 Ask AI Recruiter to Critique Resume
                                    </button>
                                    <button
                                        type="button"
                                        className="jb-action-btn primary"
                                        onClick={handleSaveResumeDraft}
                                    >
                                        {!isCreatingNewResume && activeResumeFile
                                            ? `💾 Save & Replace #${activeResumeFile.fileIndex}`
                                            : '💾 Save & Add New Resume'}
                                    </button>
                                </div>
                            </FileDropArea>
                        </div>
                    </div>,
                )}

            {/* MODAL 4: MARKET COMPETENCY OVERLAP MATRIX */}
            {activeModal === 'overlap' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card jb-briefing-modal"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">COMPETENCY OVERLAP INTELLIGENCE</span>
                                    <h2>📊 Most Common & Overlapping Competencies</h2>
                                    <p className="jb-modal-sub">
                                        Aggregated across {analyzedJobsCount} analyzed job(s)
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                {analyzedJobsCount === 0 ? (
                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            ⚡ No Jobs Analyzed Yet
                                        </span>
                                        <p className="jb-muted-hint" style={{ marginBottom: '12px' }}>
                                            Competency overlap is computed strictly from analyzed jobs. Click below to analyze all current jobs using your equipped resume, conversation history, and Decision Model!
                                        </p>
                                        <button
                                            type="button"
                                            className="jb-action-btn accent"
                                            disabled={isBatchAnalyzing}
                                            onClick={() => void handleAnalyzeAllJobs()}
                                        >
                                            {isBatchAnalyzing ? '⏳ Analyzing All Jobs...' : '⚡ Analyze All Jobs Now'}
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        {/* Category Filter Pills */}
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
                                                const catCount = fullMarketOverlapList.filter(
                                                    item => item.category === cat,
                                                ).length;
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
                                                <span className="jb-section-title">
                                                    🟢 Your Top Overlapping Strengths
                                                </span>
                                                <div className="jb-overlap-bars">
                                                    {topOverlappingSkills.length > 0 ? (
                                                        topOverlappingSkills.map(item => (
                                                            <div key={item.skill} className="jb-overlap-row">
                                                                <div className="jb-overlap-row-top">
                                                                    <strong>
                                                                        ✓ {item.categoryIcon} {item.skill}
                                                                    </strong>
                                                                    <span>
                                                                        {item.jobCount}/{analyzedJobsCount}{' '}
                                                                        analyzed jobs ({item.requiredJobCount} Req, {item.preferredJobCount} Pref)
                                                                    </span>
                                                                </div>
                                                                <div className="jb-overlap-track">
                                                                    <div
                                                                        className={`jb-overlap-fill ${item.inResume ? 'required' : 'missing required'}`}
                                                                        style={{
                                                                            width: `${analyzedJobsCount > 0 ? (item.requiredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                                                            display: 'inline-block'
                                                                        }}
                                                                    />
                                                                    <div
                                                                        className={`jb-overlap-fill ${item.inResume ? 'preferred' : 'missing preferred'}`}
                                                                        style={{
                                                                            width: `${analyzedJobsCount > 0 ? (item.preferredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                                                            display: 'inline-block'
                                                                        }}
                                                                    />
                                                                </div>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <p className="jb-muted-hint">
                                                            No overlapping competencies matched yet in this category.
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="jb-briefing-card">
                                                <span className="jb-section-title">
                                                    🟡 Most Frequent Missing Competencies
                                                </span>
                                                <div className="jb-overlap-bars">
                                                    {topMissingSkills.length > 0 ? (
                                                        topMissingSkills.map(item => (
                                                            <div key={item.skill} className="jb-overlap-row">
                                                                <div className="jb-overlap-row-top">
                                                                    <strong>
                                                                        + {item.categoryIcon} {item.skill}
                                                                    </strong>
                                                                    <span>
                                                                        {item.jobCount}/{analyzedJobsCount}{' '}
                                                                        analyzed jobs ({item.requiredJobCount} Req, {item.preferredJobCount} Pref)
                                                                    </span>
                                                                </div>
                                                                <div className="jb-overlap-track">
                                                                    <div
                                                                        className={`jb-overlap-fill ${item.inResume ? 'required' : 'missing required'}`}
                                                                        style={{
                                                                            width: `${analyzedJobsCount > 0 ? (item.requiredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                                                            display: 'inline-block'
                                                                        }}
                                                                    />
                                                                    <div
                                                                        className={`jb-overlap-fill ${item.inResume ? 'preferred' : 'missing preferred'}`}
                                                                        style={{
                                                                            width: `${analyzedJobsCount > 0 ? (item.preferredJobCount / analyzedJobsCount) * 100 : 0}%`,
                                                                            display: 'inline-block'
                                                                        }}
                                                                    />
                                                                </div>
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <p className="jb-muted-hint">
                                                            No missing competencies detected in this category!
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>
                            <div className="jb-modal-footer">
                                <button
                                    type="button"
                                    className="jb-action-btn secondary"
                                    disabled={isBatchAnalyzing}
                                    onClick={() => void handleAnalyzeAllJobs()}
                                >
                                    {isBatchAnalyzing ? '⏳ Re-Analyzing...' : '⚡ Re-Analyze All Jobs'}
                                </button>
                                <button
                                    type="button"
                                    className="jb-action-btn primary"
                                    onClick={() => setActiveModal('mock')}
                                >
                                    🎤 Launch Mock Interview on Top Overlapping Competencies →
                                </button>
                            </div>
                        </div>
                    </div>,
                )}

            {/* MODAL 5: MOCK INTERVIEW ARENA LAUNCHER */}
            {activeModal === 'mock' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">MOCK INTERVIEW ARENA</span>
                                    <h2>
                                        🎤 Practice with{' '}
                                        {activeRecruiter?.name || 'Your AI Recruiter'}
                                    </h2>
                                </div>
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                <span className="jb-section-title">
                                    1. Select Mock Interview Mode
                                </span>
                                <div className="jb-mock-modes-grid">
                                    {INTERVIEW_FOCUS_MODES.map(mode => (
                                        <button
                                            key={mode.id}
                                            type="button"
                                            className={`jb-mock-mode-card ${
                                                mockFocusMode === mode.id ? 'active' : ''
                                            }`}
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
                                    <div
                                        className="jb-briefing-section"
                                        style={{ marginTop: '12px' }}
                                    >
                                        <label className="editor-label">Target Job:</label>
                                        <select
                                            className="editor-select"
                                            value={selectedJobMatch?.job.id || ''}
                                            onChange={e => setSelectedJobId(e.target.value)}
                                        >
                                            {computedMatches.map(m => (
                                                <option key={m.job.id} value={m.job.id}>
                                                    [{m.isAnalyzed && m.matchScore !== null ? `${m.matchScore}%` : '--%'}] {m.job.title} —{' '}
                                                    {m.job.organization} ({m.job.location})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                )}

                                <div
                                    className="jb-briefing-section"
                                    style={{ marginTop: '12px' }}
                                >
                                    <label className="editor-label">
                                        Number of Interview Questions ({mockQuestionCount})
                                    </label>
                                    <div className="jb-status-pills">
                                        {[3, 5, 8].map(n => (
                                            <button
                                                key={n}
                                                type="button"
                                                className={`jb-status-pill ${
                                                    mockQuestionCount === n ? 'active' : ''
                                                }`}
                                                onClick={() => setMockQuestionCount(n)}
                                            >
                                                {n} Questions
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div
                                    className="jb-briefing-card"
                                    style={{ marginTop: '12px' }}
                                >
                                    <span className="jb-section-title">
                                        🎯 Overlapping Focus Stack for This Session
                                    </span>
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

            {/* MODAL 6: ACTIVE RECRUITERS SELECTOR */}
            {activeModal === 'recruiter-select' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card"
                            onClick={e => e.stopPropagation()}
                            onKeyDown={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">ACTIVE RECRUITERS</span>
                                    <h2>👤 Select Active Personal Recruiter</h2>
                                </div>
                                <button
                                    type="button"
                                    className="close-button"
                                    onClick={() => setActiveModal(null)}
                                >
                                    ×
                                </button>
                            </div>
                            <div className="modal-body jb-modal-body">
                                <div className="jb-recruiter-list">
                                    {recruiters.map(r => (
                                        <button
                                            key={r.key}
                                            type="button"
                                            className={`jb-recruiter-row ${
                                                activeRecruiter?.key === r.key ? 'active' : ''
                                            }`}
                                            onClick={() => {
                                                setSelectedRecruiterKey(r.key);
                                                setActiveModal(null);
                                            }}
                                        >
                                            {r.url && (
                                                <img
                                                    src={r.url}
                                                    alt={r.name}
                                                    className="jb-recruiter-thumb"
                                                />
                                            )}
                                            <div className="jb-recruiter-row-info">
                                                <strong>{r.name}</strong>
                                                <span>
                                                    {r.character.description ||
                                                        'Personal AI Recruiter & Mock Interview Coach'}
                                                </span>
                                            </div>
                                            {activeRecruiter?.key === r.key && (
                                                <span className="jb-skill-chip matched">ACTIVE</span>
                                            )}
                                        </button>
                                    ))}
                                    {recruiters.length === 0 && (
                                        <p className="jb-muted-hint">
                                            No non-protagonist characters are in the current session yet.
                                        </p>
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