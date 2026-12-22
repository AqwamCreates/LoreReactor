// src/frontend_src/components/views/JobBrowserView.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { v4 as uuidv4 } from 'uuid';
import type { ViewModeProps } from './types';
import type {
    Character,
    TextMessage,
} from '../../types';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useEntitiesStore } from '../../hooks/useEntitiesStore';
import { useToast } from '../../contexts/ToastContext';
import { chatSessionCoordinator } from '../../services/ChatSessionCoordinator';
import {
    getCharacterImageUrl,
    getLocationImageUrl,
    loadRawFileContent,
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
import {
    getFileBaseName,
    sliceFileHistoriesUpToTimestamp,
    upsertFileInHistories,
} from '../../utilities/fileHistoryLogic';
import {
    type ComputedJobMatch,
    type JobMissionItem,
    type JobMissionTab,
    type PersistedJobCampaignData,
    computeJobMatch,
    computeMarketSkillOverlap,
    extractSkillsFromText,
    findCandidateResumeFiles,
    loadPersistedJobCampaign,
    savePersistedJobCampaignToHistories,
    searchJobsFromApis,
} from '../../utilities/jobBrowserLogic';
import { MemoizedMessageText } from '../MemoizedMessageText';

type ActiveOverlayModal =
    | 'guide'
    | 'briefing'
    | 'scout'
    | 'resume'
    | 'overlap'
    | 'mock'
    | 'recruiter-select'
    | null;

const INTERVIEW_FOCUS_MODES = [
    {
        id: 'overlap',
        icon: '⚡',
        label: 'Top Overlapping Tech & Skills',
        desc: 'Drills you on the most common overlapping skills between your resume and scouted jobs.',
    },
    {
        id: 'job_specific',
        icon: '🎯',
        label: 'Selected Job Stage Deep-Dive',
        desc: 'Role-specific technical, architecture, and organization fit questions for the selected mission.',
    },
    {
        id: 'gap_defense',
        icon: '🛡️',
        label: 'Missing Skill / Gap Defense',
        desc: 'Practices how to pivot and defend missing job requirements using your transferable projects.',
    },
    {
        id: 'behavioral_star',
        icon: '🌟',
        label: 'Behavioral & Project Architecture (STAR)',
        desc: 'Grills your past engineering decisions, trade-offs, and leadership under pressure.',
    },
] as const;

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
        isMultiplayerClient,
        massDeleteId,
        setMassDeleteId,
        onMassDeleteConfirm,
        deleteMessage,
        branchChat,
        cloneChat,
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
    const modals = useEntitiesStore(s => s.modals);

    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingText = useGenerationStore(s => s.streamingText);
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

    // ── Blue Archive Event Campaign State ──────────────────────────────
    const [campaign, setCampaign] = useState<PersistedJobCampaignData | null>(null);
    const [activeTab, setActiveTab] = useState<JobMissionTab>('scouted');
    const [activeModal, setActiveModal] = useState<ActiveOverlayModal>(null);
    const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
    const [selectedRecruiterKey, setSelectedRecruiterKey] = useState<string | null>(null);
    const [justClearedJobId, setJustClearedJobId] = useState<string | null>(null);

    // Collapsible Speech Bubble State (Auto-Reopens on New Character Messages)
    const [isSpeechBubbleHidden, setIsSpeechBubbleHidden] = useState(false);

    // Inline stage filter & Scout / Search state
    const [stageFilterQuery, setStageFilterQuery] = useState('');
    const [searchQuery, setSearchQuery] = useState('Machine Learning Engineer TypeScript');
    const [searchLocation, setSearchLocation] = useState('Remote');
    const [searchRemoteOnly, setSearchRemoteOnly] = useState(true);
    const [searchProvider, setSearchProvider] = useState<'auto' | 'JSearch' | 'Google Jobs'>('auto');
    const [isScouting, setIsScouting] = useState(false);

    // Resume file content state
    const [resumeContent, setResumeContent] = useState<string>('');
    const [resumeDraft, setResumeDraft] = useState<string>('');
    const [isEditingResume, setIsEditingResume] = useState(false);
    const resumeUploadInputRef = useRef<HTMLInputElement | null>(null);

    // Custom manual job creation state (Status-agnostic / Brand-agnostic `organization`)
    const [showCustomJobForm, setShowCustomJobForm] = useState(false);
    const [customTitle, setCustomTitle] = useState('');
    const [customOrganization, setCustomOrganization] = useState('');
    const [customLocation, setCustomLocation] = useState('Remote');
    const [customSalary, setCustomSalary] = useState('');
    const [customApplyUrl, setCustomApplyUrl] = useState('');
    const [customDescription, setCustomDescription] = useState('');
    const [customOrganizationInfo, setCustomOrganizationInfo] = useState('');

    // Mock Interview configuration state
    const [mockFocusMode, setMockFocusMode] = useState<(typeof INTERVIEW_FOCUS_MODES)[number]['id']>('overlap');
    const [mockQuestionCount, setMockQuestionCount] = useState<number>(3);

    const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);

    // Hydrate campaign state from `snapshotInteractionData.fileHistories`
    useEffect(() => {
        let cancelled = false;
        loadPersistedJobCampaign(snapshotInteractionData).then(loaded => {
            if (cancelled) return;
            setCampaign(loaded);
            setSearchQuery(loaded.lastSearchQuery);
            setSearchLocation(loaded.lastSearchLocation);
            setSearchRemoteOnly(loaded.remoteOnly);
        });
        return () => {
            cancelled = true;
        };
    }, [snapshotInteractionData]);

    const persistCampaign = useCallback(
        (nextCampaign: PersistedJobCampaignData) => {
            setCampaign(nextCampaign);
            if (!interactionData) return;
            if (isViewingPastSnapshot) {
                setFocusedMessageId(null);
            }
            const updatedData = savePersistedJobCampaignToHistories(interactionData, nextCampaign);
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

    const activeResumeFile = useMemo(() => {
        if (!candidateResumeFiles.length) return null;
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
    }, [candidateResumeFiles, campaign?.activeResumeFileIndex]);

    useEffect(() => {
        if (!activeResumeFile) {
            setResumeContent('');
            setResumeDraft('');
            return;
        }
        let cancelled = false;
        loadRawFileContent(activeResumeFile.id).then(content => {
            if (cancelled) return;
            const text = content ?? '';
            setResumeContent(text);
            setResumeDraft(text);
        });
        return () => {
            cancelled = true;
        };
    }, [activeResumeFile?.id]);

    // Auto-import any text file dropped into ChatInput pendingFiles as a resume
    useEffect(() => {
        if (!pendingFiles.length || !interactionData || !setPendingFiles) return;
        const firstFile = pendingFiles[0];
        if (!firstFile) return;

        let cancelled = false;
        firstFile.text().then(text => {
            if (cancelled || !text.trim()) return;
            const { updatedData, fileIndex } = upsertFileInHistories(
                interactionData,
                firstFile.name || 'Resume.md',
                text,
                undefined,
                Date.now(),
            );
            setPendingFiles([]);
            if (campaign) {
                const updatedCampaign: PersistedJobCampaignData = {
                    ...campaign,
                    activeResumeFileIndex: fileIndex,
                    updatedAt: Date.now(),
                };
                const finalData = savePersistedJobCampaignToHistories(updatedData, updatedCampaign);
                setCampaign(updatedCampaign);
                setInteractionData(finalData);
                saveRawInteractionData(finalData).catch(console.warn);
                addToast(`Equipped resume "${firstFile.name}" (#${fileIndex})!`, 'success');
            } else {
                setInteractionData(updatedData);
                saveRawInteractionData(updatedData).catch(console.warn);
            }
        }).catch(() => {});

        return () => {
            cancelled = true;
        };
    }, [pendingFiles, interactionData, setPendingFiles, campaign, setInteractionData, addToast]);

    const handleUploadResumeFile = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (!file || !interactionData || !campaign) return;
            try {
                const text = await file.text();
                const { updatedData, fileIndex } = upsertFileInHistories(
                    interactionData,
                    file.name || 'Resume.md',
                    text,
                    undefined,
                    Date.now(),
                );
                const nextCampaign: PersistedJobCampaignData = {
                    ...campaign,
                    activeResumeFileIndex: fileIndex,
                    updatedAt: Date.now(),
                };
                const finalData = savePersistedJobCampaignToHistories(updatedData, nextCampaign);
                setCampaign(nextCampaign);
                setResumeContent(text);
                setResumeDraft(text);
                setInteractionData(finalData);
                await saveRawInteractionData(finalData);
                addToast(`Resume "${file.name}" equipped to slot #${fileIndex}!`, 'success');
            } catch (err) {
                addToast(`Failed to read resume file: ${(err as Error).message}`, 'error');
            } finally {
                if (resumeUploadInputRef.current) {
                    resumeUploadInputRef.current.value = '';
                }
            }
        },
        [interactionData, campaign, setInteractionData, addToast],
    );

    const handleSaveResumeDraft = useCallback(async () => {
        if (!interactionData || !campaign) return;
        const targetPath = activeResumeFile?.path || 'Resume.md';
        const { updatedData, fileIndex } = upsertFileInHistories(
            interactionData,
            targetPath,
            resumeDraft,
            activeResumeFile?.fileIndex,
            Date.now(),
        );
        const nextCampaign: PersistedJobCampaignData = {
            ...campaign,
            activeResumeFileIndex: fileIndex,
            updatedAt: Date.now(),
        };
        const finalData = savePersistedJobCampaignToHistories(updatedData, nextCampaign);
        setCampaign(nextCampaign);
        setResumeContent(resumeDraft);
        setIsEditingResume(false);
        setInteractionData(finalData);
        await saveRawInteractionData(finalData);
        addToast(`Saved "${getFileBaseName(targetPath)}" (#${fileIndex}).`, 'success');
    }, [interactionData, campaign, activeResumeFile, resumeDraft, setInteractionData, addToast]);

    // ── Extracted Resume Skills & Computed Job Matches ─────────────────
    const extractedResume = useMemo(
        () => extractSkillsFromText(resumeContent),
        [resumeContent],
    );

    const resumeSkillsSet = useMemo(
        () => new Set(extractedResume.skills),
        [extractedResume.skills],
    );

    const resumeExperienceSet = useMemo(
        () => new Set(extractedResume.experienceKeywords),
        [extractedResume.experienceKeywords],
    );

    const totalEquippedSkillsCount =
        extractedResume.skills.length + extractedResume.experienceKeywords.length;

    const computedMatches = useMemo<ComputedJobMatch[]>(() => {
        const jobs = campaign?.jobs || [];
        const threshold = campaign?.lockThresholdPercent ?? 50;
        const list = jobs.map(job =>
            computeJobMatch(job, resumeSkillsSet, resumeExperienceSet, threshold),
        );
        return list.sort((a, b) => b.matchScore - a.matchScore);
    }, [campaign?.jobs, campaign?.lockThresholdPercent, resumeSkillsSet, resumeExperienceSet]);

    const filteredMatchesForTab = useMemo(() => {
        const byTab = computedMatches.filter(m => m.job.status === activeTab);
        const q = stageFilterQuery.trim().toLowerCase();
        if (!q) return byTab;
        return byTab.filter(m => {
            const haystack = [
                m.job.title,
                m.job.organization,
                m.job.location,
                m.job.source,
                ...m.matchedSkills,
                ...m.missingSkills,
            ]
                .join(' ')
                .toLowerCase();
            return haystack.includes(q);
        });
    }, [computedMatches, activeTab, stageFilterQuery]);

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

    const marketOverlapList = useMemo(
        () =>
            computeMarketSkillOverlap(
                campaign?.jobs || [],
                resumeSkillsSet,
                resumeExperienceSet,
            ),
        [campaign?.jobs, resumeSkillsSet, resumeExperienceSet],
    );

    const topOverlappingSkills = useMemo(
        () => marketOverlapList.filter(i => i.inResume).slice(0, 8),
        [marketOverlapList],
    );

    const topMissingSkills = useMemo(
        () => marketOverlapList.filter(i => !i.inResume).slice(0, 6),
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

    // ── Protagonist Location & Co-Located AI Recruiter Resolution ──────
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

    // Auto-open the speech bubble whenever a new message arrives from another character or streaming begins
    const prevRecruiterMsgIdRef = useRef<string | undefined>(lastRecruiterMessage?.id);
    useEffect(() => {
        const currentMsgId = lastRecruiterMessage?.id;
        if (currentMsgId && currentMsgId !== prevRecruiterMsgIdRef.current) {
            prevRecruiterMsgIdRef.current = currentMsgId;
            setIsSpeechBubbleHidden(false);
        }
    }, [lastRecruiterMessage?.id]);

    useEffect(() => {
        if (
            !isViewingPastSnapshot &&
            isLoading &&
            streamingCharacter &&
            streamingCharacter.id !== protagonistId
        ) {
            setIsSpeechBubbleHidden(false);
        }
    }, [isViewingPastSnapshot, isLoading, streamingCharacter, protagonistId]);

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

    const speechBubbleText = useMemo(() => {
        if (!isViewingPastSnapshot && isLoading && streamingText) {
            return streamingText;
        }
        if (compiledMsgText && compiledMsgText.trim()) {
            return compiledMsgText;
        }
        if (selectedJobMatch?.job.aiRecruiterVerdict) {
            return selectedJobMatch.job.aiRecruiterVerdict;
        }
        if (!activeResumeFile) {
            return 'Sensei! Upload or equip your resume in [Resume] below so I can match your skills and unlock your best job missions!';
        }
        return `Is there a mission you'd like to tackle, Sensei? You have ${tabCounts.suggested} AI-Suggested roles and ${totalEquippedSkillsCount} active skills equipped!`;
    }, [
        isViewingPastSnapshot,
        isLoading,
        streamingText,
        compiledMsgText,
        selectedJobMatch?.job.aiRecruiterVerdict,
        activeResumeFile,
        tabCounts.suggested,
        totalEquippedSkillsCount,
    ]);

    // Timeline Snapshot Deletion / Branching / Cloning Flags
    const isStemDisplayed = Boolean(
        displayedMessage &&
            interactionData?.parentMessageId &&
            displayedMessage.id === interactionData.parentMessageId,
    );
    const isMassDeletingDisplayed = Boolean(
        displayedMessage && massDeleteId === displayedMessage.id,
    );
    const canDeleteDisplayed =
        !isMultiplayerClient &&
        !isLoading &&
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

    // ── AI Recruiter Actions (Evaluate Fit, Tailor Resume, Mock Interview) ──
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

    const handleUnlockOrEnterStage = useCallback(
        (match: ComputedJobMatch) => {
            if (!campaign) return;
            if (match.isLockedStage) {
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
                    `Unlocked Stage "${match.job.title}" (${match.matchScore}% Match) for inspection!`,
                    'info',
                );
            }
            setSelectedJobId(match.job.id);
            setActiveModal('briefing');
        },
        [campaign, persistCampaign, addToast],
    );

    const handleMoveJobToTab = useCallback(
        (jobId: string, targetTab: JobMissionTab) => {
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
            if (targetTab === 'applied') {
                setJustClearedJobId(jobId);
                setTimeout(() => setJustClearedJobId(null), 1800);
            }
        },
        [campaign, persistCampaign],
    );

    const handleDeleteJobStage = useCallback(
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
            addToast('Removed job stage from campaign.', 'info');
        },
        [campaign, persistCampaign, selectedJobId, addToast],
    );

    const handleAskRecruiterToEvaluateJob = useCallback(
        async (match: ComputedJobMatch) => {
            const resumeRef = activeResumeFile
                ? `[File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`
                : 'my current profile and skills';
            const prompt = [
                `*[Job Mission Briefing Evaluation Request]*`,
                `Please act as my personal recruiter and evaluate whether I should apply to this role based on ${resumeRef}:`,
                `- **Role**: ${match.job.title}`,
                `- **Organization**: ${match.job.organization} (${match.job.location})`,
                `- **Computed Skill Match**: ${match.matchScore}%`,
                `- **Overlapping Skills**: ${match.matchedSkills.join(', ') || 'None detected yet'}`,
                `- **Missing / Gap Skills**: ${match.missingSkills.join(', ') || 'None'}`,
                `- **Job Description**: ${match.job.description.slice(0, 900)}`,
                match.job.organizationInfo ? `- **Organization Info**: ${match.job.organizationInfo.slice(0, 400)}` : '',
                `Give me your honest in-character recruiter verdict: Is this a strong match for me, what are my biggest selling points, and how should we position my resume?`,
            ]
                .filter(Boolean)
                .join('\n');

            if (campaign) {
                const updatedJobs = campaign.jobs.map(j =>
                    j.id === match.job.id
                        ? {
                              ...j,
                              isUnlocked: true,
                              status: match.matchScore >= 70 ? ('suggested' as const) : j.status,
                              isAiRecommended: match.matchScore >= 70 ? true : j.isAiRecommended,
                              lastUpdatedTimestamp: Date.now(),
                          }
                        : j,
                );
                persistCampaign({ ...campaign, jobs: updatedJobs });
            }

            setActiveModal(null);
            await dispatchRecruiterPrompt(prompt);
        },
        [activeResumeFile, campaign, persistCampaign, dispatchRecruiterPrompt],
    );

    const handleAskRecruiterToTailorResume = useCallback(
        async (match: ComputedJobMatch) => {
            if (!activeResumeFile) {
                addToast('Please upload or select a Resume file first!', 'info');
                setActiveModal('resume');
                return;
            }
            const prompt = [
                `*[Resume Tailoring Request for ${match.job.title} @ ${match.job.organization}]*`,
                `Please review my resume in [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path}) against this job:`,
                `- **Role**: ${match.job.title} at ${match.job.organization}`,
                `- **Matched Skills**: ${match.matchedSkills.join(', ') || 'None'}`,
                `- **Missing Keywords to Weave In (Truthfully)**: ${match.missingSkills.join(', ') || 'None'}`,
                `- **Job Description**: ${match.job.description.slice(0, 700)}`,
                `Suggest targeted bullet-point improvements (or send diff commands for File #${activeResumeFile.fileIndex}) to highlight my overlapping experience without fabricating any credentials.`,
            ].join('\n');

            setActiveModal(null);
            await dispatchRecruiterPrompt(prompt);
        },
        [activeResumeFile, addToast, dispatchRecruiterPrompt],
    );

    const handleStartMockInterview = useCallback(
        async (targetJobMatch?: ComputedJobMatch | null) => {
            const topOverlapNames = topOverlappingSkills.map(s => s.skill).join(', ') || 'Tactical Command, Frontier Reclamation, System Design';
            const topGapNames = topMissingSkills.map(s => s.skill).join(', ') || 'Originium & Oripathy Ops, Hollow & Anomaly Navigation';
            const resumeRef = activeResumeFile
                ? `[File #${activeResumeFile.fileIndex}] (${activeResumeFile.path})`
                : 'my background';

            let prompt = '';
            if (mockFocusMode === 'job_specific' && targetJobMatch) {
                prompt = [
                    `*[🎤 Mock Interview Battle — Stage: ${targetJobMatch.job.title} @ ${targetJobMatch.job.organization}]*`,
                    `Act as my interviewer and personal recruiter for **${targetJobMatch.job.title}** at **${targetJobMatch.job.organization}**.`,
                    `- **Candidate Resume**: ${resumeRef}`,
                    `- **Overlapping Technologies & Skills**: ${targetJobMatch.matchedSkills.join(', ') || topOverlapNames}`,
                    `- **Gap / Stretch Technologies**: ${targetJobMatch.missingSkills.join(', ') || topGapNames}`,
                    `- **Job Description**: ${targetJobMatch.job.description.slice(0, 650)}`,
                    `Conduct a ${mockQuestionCount}-question mock interview with me one question at a time. Start with Question 1 right now based on our highest-overlapping technology and experience, wait for my response, and critique my answer after each turn!`,
                ].join('\n');
            } else if (mockFocusMode === 'gap_defense') {
                prompt = [
                    `*[🎤 Mock Interview Battle — Skill Gap Defense Mode]*`,
                    `Based on my resume (${resumeRef}) and the jobs I'm targeting, my strongest overlapping skills are **${topOverlapNames}**, while the most common missing skills in job descriptions are **${topGapNames}**.`,
                    `Conduct a ${mockQuestionCount}-question mock interview where you challenge me on how I would handle or quickly ramp up on **${topGapNames}** by leveraging my existing experience in **${topOverlapNames}**. Ask Question 1 now!`,
                ].join('\n');
            } else if (mockFocusMode === 'behavioral_star') {
                prompt = [
                    `*[🎤 Mock Interview Battle — Behavioral & Architecture STAR Mode]*`,
                    `Based on my resume (${resumeRef}) and core stack (**${topOverlapNames}**), conduct a ${mockQuestionCount}-question behavioral and architectural deep-dive interview using the STAR method (Situation, Task, Action, Result). Ask Question 1 now!`,
                ].join('\n');
            } else {
                prompt = [
                    `*[🎤 Mock Interview Battle — Top Overlapping Technologies & Experience]*`,
                    `Based on my resume (${resumeRef}) and all scouted job listings, the most common and overlapping technologies, skills, and experiences are: **${topOverlapNames}**.`,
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
        },
        [
            topOverlappingSkills,
            topMissingSkills,
            activeResumeFile,
            mockFocusMode,
            mockQuestionCount,
            campaign,
            persistCampaign,
            dispatchRecruiterPrompt,
        ],
    );

    const handleApplyToJob = useCallback(
        (match: ComputedJobMatch) => {
            if (match.job.applyUrl) {
                window.open(match.job.applyUrl, '_blank', 'noopener,noreferrer');
            }
            handleMoveJobToTab(match.job.id, 'applied');
            addToast(`Stage Cleared! Marked "${match.job.title}" at ${match.job.organization} as Applied!`, 'success');
        },
        [handleMoveJobToTab, addToast],
    );

    // ── Live API Scouting & Manual Job Creation ────────────────────────
    const handleRunApiScout = useCallback(async () => {
        if (!campaign) return;
        setIsScouting(true);
        try {
            const { jobs: fetchedJobs, usedProviders, warnings } = await searchJobsFromApis({
                query: searchQuery,
                location: searchLocation,
                remoteOnly: searchRemoteOnly,
                provider: searchProvider,
                apiKeyContainer: selectedApiKeyContainer,
            });

            if (warnings.length > 0) {
                addToast(warnings[0], fetchedJobs.length > 0 ? 'info' : 'error');
            }

            if (fetchedJobs.length > 0) {
                const threshold = campaign.lockThresholdPercent ?? 50;
                const enrichedJobs = fetchedJobs.map(j => {
                    const m = computeJobMatch(j, resumeSkillsSet, resumeExperienceSet, threshold);
                    if (m.matchScore >= 80) {
                        return {
                            ...j,
                            status: 'suggested' as const,
                            isUnlocked: true,
                            isAiRecommended: true,
                            aiRecruiterVerdict: `High ${m.matchScore}% skill overlap with your resume (${m.matchedSkills.slice(0, 4).join(', ')})!`,
                        };
                    }
                    return j;
                });

                const existingIds = new Set(campaign.jobs.map(j => j.id));
                const dedupedNew = enrichedJobs.filter(j => !existingIds.has(j.id));
                const mergedJobs = [...dedupedNew, ...campaign.jobs];

                const nextCampaign: PersistedJobCampaignData = {
                    ...campaign,
                    campaignTitle: searchQuery.trim() || campaign.campaignTitle,
                    lastSearchQuery: searchQuery,
                    lastSearchLocation: searchLocation,
                    remoteOnly: searchRemoteOnly,
                    jobs: mergedJobs,
                    updatedAt: Date.now(),
                };
                persistCampaign(nextCampaign);
                addToast(
                    `Scouted ${dedupedNew.length} new job missions via ${usedProviders.join(' & ')}!`,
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
        searchRemoteOnly,
        searchProvider,
        selectedApiKeyContainer,
        resumeSkillsSet,
        resumeExperienceSet,
        persistCampaign,
        addToast,
    ]);

    const handleAddCustomJobStage = useCallback(() => {
        if (!campaign || !customTitle.trim() || !customOrganization.trim()) {
            addToast('Please enter both a Job Title and Organization Name.', 'error');
            return;
        }
        const now = Date.now();
        const newJob: JobMissionItem = {
            id: `custom-${uuidv4()}`,
            title: customTitle.trim(),
            organization: customOrganization.trim(),
            location: customLocation.trim() || 'Remote',
            isRemote: /remote/i.test(customLocation),
            salary: customSalary.trim() || undefined,
            employmentType: 'Full-Time',
            postedAt: 'Custom Mission',
            applyUrl: customApplyUrl.trim() || `https://www.google.com/search?q=${encodeURIComponent(`${customTitle} ${customOrganization} careers`)}`,
            description: customDescription.trim() || 'Custom job stage added by user.',
            organizationInfo: customOrganizationInfo.trim() || undefined,
            source: 'Manual',
            status: 'scouted',
            isUnlocked: true,
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        };

        const m = computeJobMatch(newJob, resumeSkillsSet, resumeExperienceSet, campaign.lockThresholdPercent);
        if (m.matchScore >= 80) {
            newJob.status = 'suggested';
            newJob.isAiRecommended = true;
        }

        const nextCampaign: PersistedJobCampaignData = {
            ...campaign,
            jobs: [newJob, ...campaign.jobs],
            updatedAt: now,
        };
        persistCampaign(nextCampaign);
        setCustomTitle('');
        setCustomOrganization('');
        setCustomSalary('');
        setCustomApplyUrl('');
        setCustomDescription('');
        setCustomOrganizationInfo('');
        setShowCustomJobForm(false);
        setActiveModal(null);
        setActiveTab(newJob.status);
        addToast(`Added Mission Stage "${newJob.title}" at ${newJob.organization}!`, 'success');
    }, [
        campaign,
        customTitle,
        customOrganization,
        customLocation,
        customSalary,
        customApplyUrl,
        customDescription,
        customOrganizationInfo,
        resumeSkillsSet,
        resumeExperienceSet,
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

    // Render modals in a top-level Portal so they sit at `--layer-modal` (7) above `.context-bar` (5)
    const renderModalPortal = (node: React.ReactNode) => {
        if (typeof document === 'undefined') return node;
        return createPortal(node, document.body);
    };

    return (
        <div className="jb-stage-root" style={bgStyle}>
            {/* Decorative Blue Archive Halftone & Angled Glass Ribbons */}
            <div className="jb-deco-grid" aria-hidden />
            <div className="jb-deco-stripe" aria-hidden />

            {/* Hidden File Input for Direct Resume Upload */}
            <input
                ref={resumeUploadInputRef}
                type="file"
                accept=".txt,.md,.json,.csv,.tex,.html,.log"
                style={{ display: 'none' }}
                onChange={handleUploadResumeFile}
            />

            {/* ─── MAIN SPLIT STAGE: LEFT (RECRUITER SHOWCASE) + RIGHT (MISSION BOARD) ─── */}
            <div className="jb-main-grid">
                {/* ═══ LEFT STAGE: Top Pills + Timeline Snapshot Bar + Centered AI Recruiter Sprite + Speech Bubble + 4-Button Dock ═══ */}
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

                        {/* Workspace Snapshot Timeline Group (Matches CodeEditorView) */}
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
                                            branchChat(displayedMessage.id);
                                        }}
                                        title="Branch Workspace from this Turn (Jobs + Resumes + Characters + Messages)"
                                    >
                                        🌿
                                    </button>
                                    <button
                                        type="button"
                                        className="jb-step-btn"
                                        disabled={isLoading}
                                        onClick={() => cloneChat(displayedMessage.id)}
                                        title="Clone Workspace up to this Turn (Jobs + Resumes + Characters + Messages)"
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

                                {/* Emblem Centered Over Character's Lower Torso (Blue Archive Reference Style) */}
                                <div className="jb-emblem-stack">
                                    <div className="jb-emblem-logo">
                                        <span className="jb-emblem-sub">LOREREACTOR™ CAREER OPS</span>
                                        <span className="jb-emblem-main">HIRE ME!</span>
                                    </div>
                                </div>

                                {/* Blue Archive Speech Bubble (1/10 Character Overlap + Hideable + Auto-Reopens on New Message) */}
                                {!isSpeechBubbleHidden ? (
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
                                        <div className="jb-speech-bubble-body">
                                            <MemoizedMessageText text={speechBubbleText} />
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
                                )}
                            </div>
                        </div>

                        {/* Full-Width Schedule / Equipped Resume Strip Above the 4-Icon Dock */}
                        <div className="jb-schedule-banner">
                            {activeResumeFile ? (
                                <span>
                                    📄 Equipped: <strong>{getFileBaseName(activeResumeFile.path)}</strong> •{' '}
                                    {totalEquippedSkillsCount} Skills ({extractedResume.skills.slice(0, 4).join(', ') || 'Ready'})
                                </span>
                            ) : (
                                <span>
                                    ⚠️ No Resume Equipped — Click <strong>Resume</strong> below to upload!
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Bottom-Left Slanted 4-Button Dock (Scout Jobs | Resume | Skill Overlap | Mock Interview) */}
                    <div className="jb-bottom-dock">
                        <button
                            type="button"
                            className={`jb-dock-btn ${activeModal === 'scout' ? 'active' : ''}`}
                            onClick={() => setActiveModal('scout')}
                        >
                            <span className="jb-dock-icon">🔍</span>
                            <span className="jb-dock-label">Scout Jobs</span>
                        </button>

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

                {/* ═══ RIGHT STAGE: Inline Search Bar + Slanted-Tab Mission List Panel ═══ */}
                <div className="jb-right-mission-panel">
                    {/* Inline Search & Quick-Scout Header Bar */}
                    <div className="jb-mission-search-bar">
                        <div className="jb-search-input-wrap" title="Filter displayed job stages by title, organization, or skill">
                            <span className="jb-search-icon">🔎</span>
                            <input
                                type="text"
                                className="jb-search-input"
                                value={stageFilterQuery}
                                onChange={e => setStageFilterQuery(e.target.value)}
                                placeholder="Filter stages (title, organization, skill)..."
                            />
                            {stageFilterQuery && (
                                <button
                                    type="button"
                                    className="jb-search-clear"
                                    onClick={() => setStageFilterQuery('')}
                                    title="Clear filter"
                                >
                                    ×
                                </button>
                            )}
                        </div>

                        <div className="jb-quick-scout-wrap">
                            <input
                                type="text"
                                className="jb-quick-scout-input"
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter' && !isScouting) {
                                        e.preventDefault();
                                        void handleRunApiScout();
                                    }
                                }}
                                placeholder="API query (e.g. ML Engineer)..."
                                title="Target role/stack for JSearch & Google Jobs"
                            />
                            <button
                                type="button"
                                className="jb-quick-scout-btn"
                                disabled={isScouting}
                                onClick={() => void handleRunApiScout()}
                                title="Fetch live jobs from JSearch / Google Jobs"
                            >
                                {isScouting ? '⏳' : '🛰️ Scout'}
                            </button>
                            <button
                                type="button"
                                className="jb-quick-add-btn"
                                onClick={() => {
                                    setShowCustomJobForm(true);
                                    setActiveModal('scout');
                                }}
                                title="Add or paste a custom job mission"
                            >
                                ＋
                            </button>
                        </div>
                    </div>

                    {/* 3 Slanted Parallelogram Tabs: Scouted | Suggested | Applied */}
                    <div className="jb-mission-tabs">
                        <button
                            type="button"
                            className={`jb-mission-tab ${activeTab === 'scouted' ? 'active' : ''}`}
                            onClick={() => setActiveTab('scouted')}
                        >
                            <span className="jb-mission-tab-text">
                                Scouted <small>({tabCounts.scouted})</small>
                            </span>
                        </button>

                        <button
                            type="button"
                            className={`jb-mission-tab ${activeTab === 'suggested' ? 'active' : ''}`}
                            onClick={() => setActiveTab('suggested')}
                        >
                            <span className="jb-mission-tab-text">
                                Suggested <small>({tabCounts.suggested})</small>
                            </span>
                        </button>

                        <button
                            type="button"
                            className={`jb-mission-tab ${activeTab === 'applied' ? 'active' : ''}`}
                            onClick={() => setActiveTab('applied')}
                        >
                            <span className="jb-mission-tab-text">
                                Applied <small>({tabCounts.applied})</small>
                            </span>
                        </button>
                    </div>

                    {/* Numbered Mission Stage List */}
                    <div className="jb-mission-list">
                        {filteredMatchesForTab.map((match, idx) => {
                            const stageNumber = String(idx + 1).padStart(2, '0');
                            const { job, matchScore, matchedSkills, missingSkills, isLockedStage } = match;
                            const isCleared = job.status === 'applied';
                            const isJustCleared = justClearedJobId === job.id;

                            return (
                                <div
                                    key={job.id}
                                    className={`jb-stage-card ${isLockedStage ? 'is-locked' : ''} ${
                                        isCleared ? 'is-cleared' : ''
                                    } ${isJustCleared ? 'just-cleared-anim' : ''}`}
                                    onClick={() => handleUnlockOrEnterStage(match)}
                                >
                                    {/* Left Stage Number Block */}
                                    <div className="jb-stage-num-col">
                                        <span className="jb-stage-num">{stageNumber}</span>
                                        <span
                                            className={`jb-stage-match-badge ${
                                                matchScore >= 80
                                                    ? 'high'
                                                    : matchScore >= 55
                                                      ? 'med'
                                                      : 'low'
                                            }`}
                                        >
                                            {matchScore}%
                                        </span>
                                    </div>

                                    {/* Center Stage Info */}
                                    <div className="jb-stage-info-col">
                                        <div className="jb-stage-title-row">
                                            <span className="jb-stage-title">{job.title}</span>
                                        </div>

                                        <div className="jb-stage-meta-row">
                                            <span className="jb-stage-organization-tag">
                                                🏛️ {job.organization}
                                            </span>
                                            <span className="jb-stage-loc-tag">
                                                {job.isRemote ? '🌐 Remote' : `📍 ${job.location}`}
                                            </span>
                                            {job.salary && (
                                                <span className="jb-stage-salary-tag">
                                                    💰 {job.salary}
                                                </span>
                                            )}
                                            {job.mockInterviewCleared && (
                                                <span className="jb-stage-mock-tag">
                                                    🎤 Mock Drilled
                                                </span>
                                            )}
                                        </div>

                                        {/* Mini Skill Overlap Chips */}
                                        <div className="jb-stage-skills-row">
                                            {matchedSkills.slice(0, 4).map(skill => (
                                                <span key={skill} className="jb-skill-chip matched">
                                                    ✓ {skill}
                                                </span>
                                            ))}
                                            {missingSkills.slice(0, 2).map(skill => (
                                                <span key={skill} className="jb-skill-chip missing">
                                                    + {skill}
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Right Slanted Action Button (Enter / 🔒 Lock / CLEAR!) */}
                                    <div
                                        className="jb-stage-action-col"
                                        onClick={e => {
                                            e.stopPropagation();
                                            handleUnlockOrEnterStage(match);
                                        }}
                                    >
                                        {isLockedStage ? (
                                            <button
                                                type="button"
                                                className="jb-enter-btn locked"
                                                title="Low Match (<50%) — Click to unlock and inspect stage!"
                                            >
                                                <span className="jb-enter-btn-bg">Enter</span>
                                                <span className="jb-lock-overlay">🔒</span>
                                            </button>
                                        ) : isCleared ? (
                                            <button
                                                type="button"
                                                className="jb-enter-btn cleared"
                                                title="Mission Applied / Cleared! Click to view dossier."
                                            >
                                                <span>CLEAR!</span>
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                className="jb-enter-btn"
                                                title="Enter Job Stage Briefing"
                                            >
                                                <span>Enter</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}

                        {filteredMatchesForTab.length === 0 && (
                            <div className="jb-empty-missions">
                                <span className="jb-empty-icon">
                                    {stageFilterQuery
                                        ? '🔎'
                                        : activeTab === 'applied'
                                          ? '🏆'
                                          : '🛰️'}
                                </span>
                                <p>
                                    {stageFilterQuery ? (
                                        `No missions in "${activeTab}" match "${stageFilterQuery}".`
                                    ) : (
                                        <>
                                            {activeTab === 'scouted' &&
                                                'No scouted missions in this tab. Use the search bar above or click "🔍 Scout Jobs" to summon new listings!'}
                                            {activeTab === 'suggested' &&
                                                'No AI-Suggested missions yet. Equip your resume or ask your AI Recruiter to evaluate a stage!'}
                                            {activeTab === 'applied' &&
                                                'You have not applied to any missions yet. Enter a stage and click Apply Now!'}
                                        </>
                                    )}
                                </p>
                                {stageFilterQuery ? (
                                    <button
                                        type="button"
                                        className="jb-cta-btn"
                                        onClick={() => setStageFilterQuery('')}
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
                                            : '🔍 Scout New Jobs'}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* ═══════════════════════════════════════════════════════════════════════
               PORTAL MODALS (Rendered at `document.body` so `z-index: var(--layer-modal)` covers ContextBar)
               ═══════════════════════════════════════════════════════════════════════ */}

            {/* MODAL 0: CAMPAIGN PLAY GUIDE */}
            {activeModal === 'guide' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card"
                            onClick={e => e.stopPropagation()}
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
                                        1. 📄 Equip Your Resume Loadout
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Click <strong>Resume</strong> in the bottom dock (or drop a file into the chat bar) to equip your resume inside <code>interactionData.fileHistories</code>. LoreReactor™ automatically extracts your skills and experience keywords to compute live match scores.
                                    </p>
                                </div>

                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        2. 🔍 Scout & Unlock Job Stages (Option 1 Lock Rules)
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Use the top search bar or <strong>Scout Jobs</strong> to pull real listings from <strong>OpenWeb Ninja (JSearch)</strong> and <strong>SerpApi (Google Jobs)</strong>. High-match roles (<code>≥ 80%</code>) are promoted to <strong>Suggested</strong>, while low-match roles (<code>&lt; 50%</code>) start locked with <strong>🔒</strong> until you or your AI Recruiter inspect them.
                                    </p>
                                </div>

                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        3. 🛠️ AI Recruiter Evaluation & Resume Diff-Tailoring
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Enter any stage to view matched vs. missing skills. Your AI Recruiter can read the job description, organization info, and your resume to give an honest verdict or diff-edit your resume bullets in real time.
                                    </p>
                                </div>

                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        4. 📊 Skill Overlap & 🎤 Mock Interview Battles
                                    </span>
                                    <p style={{ fontSize: '0.8rem', lineHeight: 1.55 }}>
                                        Check <strong>Skill Overlap</strong> to see the most common technologies across all scouted jobs, then launch a <strong>Mock Interview</strong> so your AI Recruiter drills you on your highest-leverage overlapping skills before you click <strong>Apply Now</strong>!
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

            {/* MODAL 1: STAGE BRIEFING DOSSIER MODAL */}
            {activeModal === 'briefing' &&
                selectedJobMatch &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card jb-briefing-modal"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">MISSION BRIEFING</span>
                                    <h2>{selectedJobMatch.job.title}</h2>
                                    <p className="jb-modal-sub">
                                        🏛️ <strong>{selectedJobMatch.job.organization}</strong> • 📍{' '}
                                        {selectedJobMatch.job.location} • 🌐 {selectedJobMatch.job.source}
                                    </p>
                                </div>
                                <div className="jb-briefing-score-orb">
                                    <span className="jb-orb-num">{selectedJobMatch.matchScore}%</span>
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
                                <div className="jb-stage-status-bar">
                                    <span className="jb-status-label">Mission Stage Status:</span>
                                    <div className="jb-status-pills">
                                        {(
                                            [
                                                ['scouted', '🔍 Scouted'],
                                                ['suggested', '⭐ Suggested'],
                                                ['applied', '🏆 Applied'],
                                            ] as const
                                        ).map(([tabKey, label]) => (
                                            <button
                                                key={tabKey}
                                                type="button"
                                                className={`jb-status-pill ${
                                                    selectedJobMatch.job.status === tabKey
                                                        ? 'active'
                                                        : ''
                                                }`}
                                                onClick={() =>
                                                    handleMoveJobToTab(
                                                        selectedJobMatch.job.id,
                                                        tabKey,
                                                    )
                                                }
                                            >
                                                {label}
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            className="jb-status-pill danger"
                                            onClick={() =>
                                                handleDeleteJobStage(selectedJobMatch.job.id)
                                            }
                                            title="Delete this job stage"
                                        >
                                            🗑 Delete
                                        </button>
                                    </div>
                                </div>

                                <div className="jb-briefing-grid">
                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            🟢 Overlapping Resume Strengths (
                                            {selectedJobMatch.matchedSkills.length})
                                        </span>
                                        <div className="jb-chip-cloud">
                                            {selectedJobMatch.matchedSkills.length > 0 ? (
                                                selectedJobMatch.matchedSkills.map(s => (
                                                    <span key={s} className="jb-skill-chip matched">
                                                        ✓ {s}
                                                    </span>
                                                ))
                                            ) : (
                                                <span className="jb-muted-hint">
                                                    Upload or tailor your resume to match skills for this stage.
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            🟡 Missing / Stretch Requirements (
                                            {selectedJobMatch.missingSkills.length})
                                        </span>
                                        <div className="jb-chip-cloud">
                                            {selectedJobMatch.missingSkills.length > 0 ? (
                                                selectedJobMatch.missingSkills.map(s => (
                                                    <span key={s} className="jb-skill-chip missing">
                                                        + {s}
                                                    </span>
                                                ))
                                            ) : (
                                                <span className="jb-muted-hint">
                                                    100% of detected keywords are covered!
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {selectedJobMatch.job.aiRecruiterVerdict && (
                                    <div className="jb-recruiter-note-box">
                                        <span className="jb-section-title">
                                            💬 {activeRecruiter?.name || 'AI Recruiter'}&apos;s Note
                                        </span>
                                        <p>{selectedJobMatch.job.aiRecruiterVerdict}</p>
                                    </div>
                                )}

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
                                    <span className="jb-section-title">📋 Mission Description</span>
                                    <div className="jb-description-box">
                                        {selectedJobMatch.job.description}
                                    </div>
                                </div>
                            </div>

                            <div className="jb-modal-footer">
                                <button
                                    type="button"
                                    className="jb-action-btn secondary"
                                    onClick={() => handleAskRecruiterToEvaluateJob(selectedJobMatch)}
                                >
                                    🔍 Ask Recruiter Verdict
                                </button>
                                <button
                                    type="button"
                                    className="jb-action-btn secondary"
                                    onClick={() => handleAskRecruiterToTailorResume(selectedJobMatch)}
                                >
                                    🛠️ Tailor Resume
                                </button>
                                <button
                                    type="button"
                                    className="jb-action-btn accent"
                                    onClick={() => {
                                        setMockFocusMode('job_specific');
                                        void handleStartMockInterview(selectedJobMatch);
                                    }}
                                >
                                    🎤 Mock Interview Stage
                                </button>
                                <button
                                    type="button"
                                    className="jb-action-btn primary"
                                    onClick={() => handleApplyToJob(selectedJobMatch)}
                                >
                                    🚀 Apply Now (Deploy)
                                </button>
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
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">JOB SCOUT RADAR</span>
                                    <h2>🔍 Summon Job Missions</h2>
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
                                            <label className="editor-label">Location</label>
                                            <input
                                                type="text"
                                                className="editor-input"
                                                value={searchLocation}
                                                onChange={e => setSearchLocation(e.target.value)}
                                                placeholder="e.g. Remote, Kuala Lumpur, Singapore"
                                            />
                                        </div>
                                    </div>

                                    <div className="editor-row" style={{ alignItems: 'center' }}>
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

                                        <div style={{ paddingTop: '16px' }}>
                                            <label className="editor-checkbox-label">
                                                <input
                                                    type="checkbox"
                                                    className="editor-checkbox-input"
                                                    checked={searchRemoteOnly}
                                                    onChange={e =>
                                                        setSearchRemoteOnly(e.target.checked)
                                                    }
                                                />
                                                <span>Remote Missions Only</span>
                                            </label>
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
                                                : '🛰️ Fetch Live Job Missions'}
                                        </button>
                                        <button
                                            type="button"
                                            className="jb-action-btn secondary"
                                            onClick={() => setShowCustomJobForm(v => !v)}
                                        >
                                            {showCustomJobForm
                                                ? '▾ Hide Custom Mission Form'
                                                : '＋ Paste / Add Custom Job Mission'}
                                        </button>
                                    </div>
                                </div>

                                {showCustomJobForm && (
                                    <div className="jb-custom-job-form">
                                        <span className="jb-section-title">
                                            ＋ Create Custom Job Mission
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
                                                <label className="editor-label">Location</label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customLocation}
                                                    onChange={e => setCustomLocation(e.target.value)}
                                                />
                                            </div>
                                            <div>
                                                <label className="editor-label">
                                                    Salary / Compensation (Optional)
                                                </label>
                                                <input
                                                    type="text"
                                                    className="editor-input"
                                                    value={customSalary}
                                                    onChange={e => setCustomSalary(e.target.value)}
                                                    placeholder="e.g. 250,000 T-Creds / mo"
                                                />
                                            </div>
                                        </div>
                                        <div className="editor-row-full">
                                            <label className="editor-label">Application URL</label>
                                            <input
                                                type="text"
                                                className="editor-input"
                                                value={customApplyUrl}
                                                onChange={e => setCustomApplyUrl(e.target.value)}
                                                placeholder="https://..."
                                            />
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
                                                placeholder="Paste full job description here so your AI Recruiter can analyze skill overlap..."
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
                                                placeholder="Organization mission, lore, or background notes..."
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            className="jb-action-btn accent"
                                            style={{ width: '100%', marginTop: '8px' }}
                                            onClick={handleAddCustomJobStage}
                                        >
                                            ✓ Add Mission Stage to Board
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
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">RESUME LOADOUT</span>
                                    <h2>📄 Equip & Tailor Your Resume</h2>
                                    <p className="jb-modal-sub">
                                        Stored in <code>interactionData.fileHistories</code> — your AI Recruiter can read and diff-edit it in real time!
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
                                        <label className="editor-label">Equipped Resume File:</label>
                                        <select
                                            className="editor-select"
                                            value={activeResumeFile?.fileIndex || ''}
                                            onChange={e => {
                                                if (!campaign) return;
                                                persistCampaign({
                                                    ...campaign,
                                                    activeResumeFileIndex: e.target.value || null,
                                                });
                                            }}
                                        >
                                            {candidateResumeFiles.length === 0 && (
                                                <option value="">
                                                    No text files in workspace yet
                                                </option>
                                            )}
                                            {candidateResumeFiles.map(f => (
                                                <option key={f.fileIndex} value={f.fileIndex}>
                                                    #{f.fileIndex} — {f.path}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="jb-resume-upload-btns">
                                        <button
                                            type="button"
                                            className="jb-action-btn secondary"
                                            onClick={() => resumeUploadInputRef.current?.click()}
                                        >
                                            📤 Upload Resume File
                                        </button>
                                        <button
                                            type="button"
                                            className="jb-action-btn accent"
                                            onClick={() => setIsEditingResume(v => !v)}
                                        >
                                            {isEditingResume
                                                ? '👁️ Preview Skills'
                                                : '✎ Edit Resume Text'}
                                        </button>
                                    </div>
                                </div>

                                <div className="jb-briefing-card">
                                    <span className="jb-section-title">
                                        ⚡ Auto-Extracted Skills & Domains ({totalEquippedSkillsCount})
                                    </span>
                                    <div className="jb-chip-cloud">
                                        {totalEquippedSkillsCount > 0 ? (
                                            [
                                                ...extractedResume.skills,
                                                ...extractedResume.experienceKeywords,
                                            ].map(skill => (
                                                <span key={skill} className="jb-skill-chip matched">
                                                    ⚡ {skill}
                                                </span>
                                            ))
                                        ) : (
                                            <span className="jb-muted-hint">
                                                Paste or upload your resume below to automatically extract your skills and unlock matching job missions!
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="jb-briefing-section">
                                    <span className="jb-section-title">
                                        {activeResumeFile
                                            ? `📝 #${activeResumeFile.fileIndex} ${activeResumeFile.path}`
                                            : '📝 New Resume.md'}
                                    </span>
                                    <textarea
                                        className="editor-textarea jb-resume-textarea"
                                        rows={12}
                                        value={resumeDraft}
                                        onChange={e => {
                                            setResumeDraft(e.target.value);
                                            if (!isEditingResume) setIsEditingResume(true);
                                        }}
                                        placeholder="Paste your Markdown or plain-text resume here..."
                                    />
                                </div>
                            </div>

                            <div className="jb-modal-footer">
                                <button
                                    type="button"
                                    className="jb-action-btn secondary"
                                    onClick={async () => {
                                        if (!activeResumeFile) {
                                            addToast('Save or upload your resume first!', 'info');
                                            return;
                                        }
                                        setActiveModal(null);
                                        await dispatchRecruiterPrompt(
                                            `Please review my resume in [File #${activeResumeFile.fileIndex}] (${activeResumeFile.path}) and critique its strengths, weak spots, and which of our scouted job missions I should prioritize!`,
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
                                    💾 Save & Equip Resume
                                </button>
                            </div>
                        </div>
                    </div>,
                )}

            {/* MODAL 4: MARKET SKILL OVERLAP MATRIX */}
            {activeModal === 'overlap' &&
                renderModalPortal(
                    <div className="modal-overlay" onClick={() => setActiveModal(null)}>
                        <div
                            className="modal-content jb-modal-card jb-briefing-modal"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="jb-modal-header">
                                <div className="jb-modal-header-title">
                                    <span className="jb-modal-tag">SKILL OVERLAP INTELLIGENCE</span>
                                    <h2>📊 Most Common & Overlapping Skills</h2>
                                    <p className="jb-modal-sub">
                                        Aggregated across all {computedMatches.length} job missions vs. your equipped resume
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
                                                            <strong>✓ {item.skill}</strong>
                                                            <span>
                                                                {item.jobCount}/{computedMatches.length}{' '}
                                                                jobs ({item.jobPercentage}%)
                                                            </span>
                                                        </div>
                                                        <div className="jb-overlap-track">
                                                            <div
                                                                className="jb-overlap-fill matched"
                                                                style={{
                                                                    width: `${item.jobPercentage}%`,
                                                                }}
                                                            />
                                                        </div>
                                                    </div>
                                                ))
                                            ) : (
                                                <p className="jb-muted-hint">
                                                    Equip a resume in the Resume Loadout to see overlapping skills.
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    <div className="jb-briefing-card">
                                        <span className="jb-section-title">
                                            🟡 Most Frequent Missing Skills
                                        </span>
                                        <div className="jb-overlap-bars">
                                            {topMissingSkills.length > 0 ? (
                                                topMissingSkills.map(item => (
                                                    <div key={item.skill} className="jb-overlap-row">
                                                        <div className="jb-overlap-row-top">
                                                            <strong>+ {item.skill}</strong>
                                                            <span>
                                                                {item.jobCount}/{computedMatches.length}{' '}
                                                                jobs ({item.jobPercentage}%)
                                                            </span>
                                                        </div>
                                                        <div className="jb-overlap-track">
                                                            <div
                                                                className="jb-overlap-fill missing"
                                                                style={{
                                                                    width: `${item.jobPercentage}%`,
                                                                }}
                                                            />
                                                        </div>
                                                    </div>
                                                ))
                                            ) : (
                                                <p className="jb-muted-hint">
                                                    No missing skills detected across current job missions!
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="jb-modal-footer">
                                <button
                                    type="button"
                                    className="jb-action-btn primary"
                                    onClick={() => setActiveModal('mock')}
                                >
                                    🎤 Launch Mock Interview on Top Overlapping Skills →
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
                                        <label className="editor-label">Target Job Stage:</label>
                                        <select
                                            className="editor-select"
                                            value={selectedJobMatch?.job.id || ''}
                                            onChange={e => setSelectedJobId(e.target.value)}
                                        >
                                            {computedMatches.map(m => (
                                                <option key={m.job.id} value={m.job.id}>
                                                    [{m.matchScore}%] {m.job.title} —{' '}
                                                    {m.job.organization}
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
                                        {(topOverlappingSkills.length > 0
                                            ? topOverlappingSkills.map(s => s.skill)
                                            : [
                                                  'Tactical Command',
                                                  'Frontier Reclamation',
                                                  'Originium & Oripathy Ops',
                                                  'Hollow & Anomaly Navigation',
                                              ]
                                        ).map(s => (
                                            <span key={s} className="jb-skill-chip matched">
                                                ⚡ {s}
                                            </span>
                                        ))}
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