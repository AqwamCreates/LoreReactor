// src/frontend_src/utilities/jobBrowserLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    ApplicationProgrammingInterfaceKeyContainer,
    Character,
    InteractionData,
    TextMessage,
    tristateInteger,
} from '../types';
import {
    type ActiveFileEntry,
    getActiveFiles,
    isTextFileEntry,
    parseAttachmentDataUrl,
    readFileContentSafe,
    upsertFileInHistories,
} from './fileHistoryLogic';
import {
    getApplicationProgrammingInterfaceKeys,
} from './applicationProgrammingInterfaceKeyContainerLogic';
import {
    getDecisionModelEngine,
    type DecisionRequest,
} from '../services/DecisionModelEngine';
import { getDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import { getLocalMessageHistory } from './timelineLogic';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from './promptLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { DEMO_JOBS } from '../dictionaries/jobDemoData';

export type JobTab = 'scouted' | 'suggested' | 'applied';

export type WorkArrangement = 'remote' | 'hybrid' | 'onsite';

export type JobTenureType = 'permanent' | 'contract';

export type JobScheduleType = 'full-time' | 'part-time';

export type JobSeniorityLevel = 'junior' | 'mid' | 'senior';

/**
 * Ordered from highest real-world likelihood / employer frequency to lowest.
 */
export type BackgroundCheckCategory =
    | 'criminalCheck'
    | 'identityCheck'
    | 'employmentCheck'
    | 'educationCheck'
    | 'referenceCheck'
    | 'licenseCheck'
    | 'certificateCheck'
    | 'drugCheck'
    | 'healthCheck'
    | 'socialMediaCheck'
    | 'drivingRecordCheck'
    | 'creditBankruptcyCheck'
    | 'globalSanctionsCheck'
    | 'civilLitigationCheck'
    | 'psychologyCheck'
    | 'securityClearanceCheck'
    | 'polygraphCheck';

export type JobBackgroundChecks = Record<BackgroundCheckCategory, tristateInteger>;

export interface BackgroundCheckDefinition {
    key: BackgroundCheckCategory;
    label: string;
    shortLabel: string;
    icon: string;
    description: string;
    positivePatterns: RegExp[];
    negativePatterns: RegExp[];
}

/**
 * Ordered array of Background Check categories by real-world employer frequency (highest likelihood first).
 */
export const BACKGROUND_CHECK_DEFINITIONS: readonly BackgroundCheckDefinition[] = [
    {
        key: 'criminalCheck',
        label: 'Criminal Record Check',
        shortLabel: 'Criminal Check',
        icon: '⚖️',
        description: 'Local, national, or international criminal history and police clearance check.',
        positivePatterns: [
            /\bcriminal(?: record| background)? check\b/i,
            /\bpolice clearance\b/i,
            /\bfelony check\b/i,
            /\bbackground screening\b/i,
            /\bcriminal history\b/i,
        ],
        negativePatterns: [/\bno criminal check\b/i, /\bfair chance\b/i, /\bban the box\b/i],
    },
    {
        key: 'identityCheck',
        label: 'Identity & Right-to-Work Check',
        shortLabel: 'Identity Check',
        icon: '🪪',
        description: 'National ID, passport, visa sponsorship eligibility, or right-to-work verification.',
        positivePatterns: [
            /\bidentity verification\b/i,
            /\bright to work\b/i,
            /\bwork authorization\b/i,
            /\bi-9\b/i,
            /\be-verify\b/i,
        ],
        negativePatterns: [/\bno identity check\b/i, /\banonymous\b/i],
    },
    {
        key: 'employmentCheck',
        label: 'Employment History Check',
        shortLabel: 'Employment Check',
        icon: '💼',
        description: 'Verification of past employers, titles, dates of service, and employment tenure.',
        positivePatterns: [
            /\bemployment verification\b/i,
            /\bemployment check\b/i,
            /\bwork history verification\b/i,
            /\bverify past employment\b/i,
        ],
        negativePatterns: [/\bno prior employment check\b/i],
    },
    {
        key: 'educationCheck',
        label: 'Degree & Academic Check',
        shortLabel: 'Degree Check',
        icon: '🎓',
        description: 'Verification of university degrees, college diplomas, and academic transcripts.',
        positivePatterns: [
            /\bdegree verification\b/i,
            /\beducation(?:al)? check\b/i,
            /\beducation(?:al)? verification\b/i,
            /\bacademic transcript(?:s)?\b/i,
            /\bdiploma verification\b/i,
        ],
        negativePatterns: [/\bno degree required\b/i, /\bdegree not required\b/i],
    },
    {
        key: 'referenceCheck',
        label: 'Professional Reference Check',
        shortLabel: 'Reference Check',
        icon: '🗣️',
        description: 'Contacting former managers, peers, or academic advisors for character and performance references.',
        positivePatterns: [
            /\breference check(?:s)?\b/i,
            /\bprofessional references\b/i,
            /\bsupervisor reference(?:s)?\b/i,
        ],
        negativePatterns: [/\bno references required\b/i],
    },
    {
        key: 'licenseCheck',
        label: 'Professional & Regulatory License Check',
        shortLabel: 'License Check',
        icon: '📜',
        description: 'Verification of government, statutory, medical, military, or regulatory licenses to practice.',
        positivePatterns: [
            /\blicense(?:d| check| verification)?\b/i,
            /\blicensing exam(?:ination)?\b/i,
            /\bpractitioner license\b/i,
            /\bregulatory license\b/i,
        ],
        negativePatterns: [
            /\bunlicensed\b/i,
            /\bno license required\b/i,
            /\blicense not required\b/i,
        ],
    },
    {
        key: 'certificateCheck',
        label: 'Professional Certificate & Skill Certification Check',
        shortLabel: 'Certificate Check',
        icon: '🏅',
        description: 'Verification of technical, trade, safety, or specialized skill certificates and accreditations.',
        positivePatterns: [
            /\bcertificate(?:s| check| verification)?\b/i,
            /\bcertification(?:s| check| verification)?\b/i,
            /\bcertified\b/i,
            /\baccreditation\b/i,
        ],
        negativePatterns: [
            /\bno certificate required\b/i,
            /\bno certification required\b/i,
            /\buncertified\b/i,
        ],
    },
    {
        key: 'drugCheck',
        label: 'Drug & Substance Screening',
        shortLabel: 'Drug Check',
        icon: '🧪',
        description: 'Pre-employment or random toxicology and controlled-substance screening.',
        positivePatterns: [
            /\bdrug test(?:ing)?\b/i,
            /\bdrug screen(?:ing)?\b/i,
            /\bsubstance abuse test\b/i,
            /\btoxicology screen\b/i,
        ],
        negativePatterns: [/\bno drug test\b/i],
    },
    {
        key: 'healthCheck',
        label: 'Health & Medical Check',
        shortLabel: 'Health Check',
        icon: '🩺',
        description: 'Pre-employment physical examination, medical fitness, vaccination, or infection screening.',
        positivePatterns: [
            /\bhealth check\b/i,
            /\bmedical check(?:up)?\b/i,
            /\bmedical examination\b/i,
            /\bphysical exam(?:ination)?\b/i,
            /\boripathy screening\b/i,
            /\bether aptitude test\b/i,
        ],
        negativePatterns: [/\bno medical exam\b/i, /\bno health check\b/i],
    },
    {
        key: 'socialMediaCheck',
        label: 'Social Media & Online Presence Check',
        shortLabel: 'Social Media Check',
        icon: '🌐',
        description: 'Review of public social media activity, open-source conduct, and online reputation.',
        positivePatterns: [
            /\bsocial media check\b/i,
            /\bsocial media screening\b/i,
            /\bonline presence review\b/i,
            /\badverse media check\b/i,
        ],
        negativePatterns: [/\bno social media check\b/i],
    },
    {
        key: 'drivingRecordCheck',
        label: 'Driving & Motor Vehicle Check',
        shortLabel: 'Driving Check',
        icon: '🚗',
        description: 'Motor Vehicle Record (MVR), license validity, and traffic violation history check.',
        positivePatterns: [
            /\bdriving record\b/i,
            /\bmvr check\b/i,
            /\bmotor vehicle record\b/i,
            /\bclean driving license\b/i,
        ],
        negativePatterns: [/\bno driving required\b/i],
    },
    {
        key: 'creditBankruptcyCheck',
        label: 'Credit & Bankruptcy Check',
        shortLabel: 'Bankruptcy Check',
        icon: '💳',
        description: 'Financial history, bankruptcy filings, debt-to-income ratio, or credit bureau check.',
        positivePatterns: [
            /\bbankruptcy check\b/i,
            /\bcredit check\b/i,
            /\bcredit history\b/i,
            /\bfinancial background check\b/i,
            /\binsolvency check\b/i,
        ],
        negativePatterns: [/\bno credit check\b/i, /\bno bankruptcy check\b/i],
    },
    {
        key: 'globalSanctionsCheck',
        label: 'Global Watchlist & Sanctions Check',
        shortLabel: 'Sanctions Check',
        icon: '🛂',
        description: 'OFAC, Interpol, Politically Exposed Person (PEP), export-control, and counter-terrorism watchlists.',
        positivePatterns: [
            /\bsanctions check\b/i,
            /\bofac\b/i,
            /\bwatchlist screening\b/i,
            /\bexport control\b/i,
        ],
        negativePatterns: [/\bno sanctions check\b/i],
    },
    {
        key: 'civilLitigationCheck',
        label: 'Civil Court & Litigation Check',
        shortLabel: 'Civil Court Check',
        icon: '🏛️',
        description: 'County/federal civil court records, IP disputes, non-compete lawsuits, or restraining orders.',
        positivePatterns: [
            /\bcivil court check\b/i,
            /\bcivil litigation\b/i,
            /\blawsuit history\b/i,
        ],
        negativePatterns: [/\bno civil check\b/i],
    },
    {
        key: 'psychologyCheck',
        label: 'Psychology & Personality Evaluation',
        shortLabel: 'Psychology Check',
        icon: '🧠',
        description: 'Pre-employment psychology, psychometric, personality, or cognitive stability evaluation.',
        positivePatterns: [
            /\bpsychology check\b/i,
            /\bpsychology evaluation\b/i,
            /\bpsychological evaluation\b/i,
            /\bpsychological check\b/i,
            /\bpsychometric assessment\b/i,
            /\bcognitive stability test\b/i,
            /\bpersonality assessment\b/i,
        ],
        negativePatterns: [
            /\bno psychology check\b/i,
            /\bno psychological evaluation\b/i,
            /\bno psychometric\b/i,
        ],
    },
    {
        key: 'securityClearanceCheck',
        label: 'Government / Defense Security Clearance',
        shortLabel: 'Security Clearance',
        icon: '🔐',
        description: 'Active Secret, Top Secret, TS/SCI, or high-level tactical/classified clearance requirement.',
        positivePatterns: [
            /\bsecurity clearance\b/i,
            /\btop secret\b/i,
            /\bts\/sci\b/i,
            /\bsecret clearance\b/i,
            /\bclassified clearance\b/i,
        ],
        negativePatterns: [/\bno clearance required\b/i, /\bclearance not required\b/i],
    },
    {
        key: 'polygraphCheck',
        label: 'Polygraph Examination',
        shortLabel: 'Polygraph Check',
        icon: '📟',
        description: 'Counterintelligence or full-scope polygraph (lie detector) examination.',
        positivePatterns: [
            /\bpolygraph\b/i,
            /\blie detector\b/i,
        ],
        negativePatterns: [/\bno polygraph\b/i],
    },
];

export function createDefaultBackgroundChecks(
    overrides?: Partial<Record<BackgroundCheckCategory, tristateInteger>>,
): JobBackgroundChecks {
    return {
        criminalCheck: overrides?.criminalCheck ?? 0,
        identityCheck: overrides?.identityCheck ?? 0,
        employmentCheck: overrides?.employmentCheck ?? 0,
        educationCheck: overrides?.educationCheck ?? 0,
        referenceCheck: overrides?.referenceCheck ?? 0,
        licenseCheck: overrides?.licenseCheck ?? 0,
        certificateCheck: overrides?.certificateCheck ?? 0,
        drugCheck: overrides?.drugCheck ?? 0,
        healthCheck: overrides?.healthCheck ?? 0,
        socialMediaCheck: overrides?.socialMediaCheck ?? 0,
        drivingRecordCheck: overrides?.drivingRecordCheck ?? 0,
        creditBankruptcyCheck: overrides?.creditBankruptcyCheck ?? 0,
        globalSanctionsCheck: overrides?.globalSanctionsCheck ?? 0,
        civilLitigationCheck: overrides?.civilLitigationCheck ?? 0,
        psychologyCheck: overrides?.psychologyCheck ?? 0,
        securityClearanceCheck: overrides?.securityClearanceCheck ?? 0,
        polygraphCheck: overrides?.polygraphCheck ?? 0,
    };
}

export function inferBackgroundChecksFromText(
    text: string,
    existing?: Partial<Record<BackgroundCheckCategory, tristateInteger>>,
): JobBackgroundChecks {
    const base = createDefaultBackgroundChecks(existing);
    if (!text || !text.trim()) return base;

    for (const def of BACKGROUND_CHECK_DEFINITIONS) {
        if (existing?.[def.key] === 1 || existing?.[def.key] === -1) {
            base[def.key] = existing[def.key]!;
            continue;
        }
        if (def.negativePatterns.some(rx => rx.test(text))) {
            base[def.key] = -1;
        } else if (def.positivePatterns.some(rx => rx.test(text))) {
            base[def.key] = 1;
        }
    }

    return base;
}

export function cycleTristateInteger(current: tristateInteger): tristateInteger {
    if (current === 0) return 1;
    if (current === 1) return -1;
    return 0;
}

/**
 * Ensures `job.location` strictly represents a physical/geographic location and never
 * conflates work arrangement words ("Remote", "Anywhere", "Work from Home") with location.
 * Defaults to "Unknown Location" when no geographic location is known.
 */
export function normalizeJobLocation(
    rawLocation?: string | null,
    fallbackSearchLocation?: string | null,
): string {
    const cleanCandidate = (val?: string | null): string => {
        if (!val) return '';
        const stripped = val
            .replace(/\b(remote|anywhere|work from home|wfh|hybrid|on[- ]?site)\b/gi, '')
            .replace(/^[,\s•\-–—()]+|[,\s•\-–—()]+$/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
        return stripped;
    };

    const primary = cleanCandidate(rawLocation);
    if (primary) return primary;

    const fallback = cleanCandidate(fallbackSearchLocation);
    if (fallback) return fallback;

    return 'Unknown Location';
}

export function inferWorkArrangement(params: {
    isRemoteFlag?: boolean;
    title?: string;
    location?: string;
    description?: string;
    scheduleHint?: string;
}): WorkArrangement {
    const combined = `${params.title || ''} ${params.location || ''} ${params.scheduleHint || ''} ${params.description || ''}`;
    if (/\bhybrid\b/i.test(combined)) {
        return 'hybrid';
    }
    if (
        params.isRemoteFlag === true ||
        /\b(remote|work from home|wfh|distributed)\b/i.test(
            `${params.title || ''} ${params.location || ''} ${params.scheduleHint || ''}`,
        )
    ) {
        return 'remote';
    }
    return 'onsite';
}

export function inferJobTenureType(rawText: string): JobTenureType {
    if (/\b(contract|contractor|temp(?:orary)?|freelance|fixed[- ]term|commission|bounty)\b/i.test(rawText)) {
        return 'contract';
    }
    return 'permanent';
}

export function inferJobScheduleType(rawText: string): JobScheduleType {
    if (/\b(part[- ]time|parttime|flexible hours|fractional)\b/i.test(rawText)) {
        return 'part-time';
    }
    return 'full-time';
}

export function inferJobSeniorityLevel(rawText: string): JobSeniorityLevel {
    if (/\b(senior|sr\.?|lead|principal|staff|architect|head|director|chief|vp|veteran|master|elite)\b/i.test(rawText)) {
        return 'senior';
    }
    if (/\b(junior|jr\.?|entry[- ]level|graduate|intern(?:ship)?|trainee|apprentice|fresher|rookie|novice)\b/i.test(rawText)) {
        return 'junior';
    }
    return 'mid';
}

export function inferWorkExperienceDuration(rawText: string): {
    years: number;
    months: number;
} {
    if (!rawText || !rawText.trim()) {
        return { years: 0, months: 0 };
    }

    const yearsAndMonthsMatch = rawText.match(
        /\b(\d{1,2})\s*(?:\+|plus)?\s*years?\s*(?:and|,|\s)\s*(\d{1,2})\s*months?\b/i,
    );
    if (yearsAndMonthsMatch) {
        const parsedYears = Number.parseInt(yearsAndMonthsMatch[1], 10) || 0;
        const parsedMonths = Number.parseInt(yearsAndMonthsMatch[2], 10) || 0;
        return {
            years: parsedYears + Math.floor(parsedMonths / 12),
            months: parsedMonths % 12,
        };
    }

    const yearsRangeOrPlusMatch =
        rawText.match(
            /\b(\d{1,2})(?:\s*[-–—to]+\s*\d{1,2})?\s*(?:\+|plus)?\s*years?(?:\s+of)?(?:\s+(?:work|professional|relevant|industry|hands[- ]on|practical))?\s+experience\b/i,
        ) || rawText.match(/\bminimum(?:\s+of)?\s+(\d{1,2})\s*(?:\+|plus)?\s*years?\b/i);

    if (yearsRangeOrPlusMatch) {
        const parsedYears = Number.parseInt(yearsRangeOrPlusMatch[1], 10) || 0;
        return { years: parsedYears, months: 0 };
    }

    const monthsOnlyMatch = rawText.match(
        /\b(\d{1,2})\s*(?:\+|plus)?\s*months?(?:\s+of)?(?:\s+(?:work|professional|relevant|industry|practical))?\s+experience\b/i,
    );
    if (monthsOnlyMatch) {
        const totalMonths = Number.parseInt(monthsOnlyMatch[1], 10) || 0;
        return {
            years: Math.floor(totalMonths / 12),
            months: totalMonths % 12,
        };
    }

    return { years: 0, months: 0 };
}

/**
 * Normalizes a work metric string so that no abbreviations are ever used
 * (e.g. "yr" -> "year", "mo" -> "month", "hr" -> "hour", "per quest" -> "quest").
 */
export function normalizeWorkMetric(rawMetric?: string | null): string | undefined {
    if (!rawMetric || !rawMetric.trim()) return undefined;
    const cleaned = rawMetric
        .trim()
        .replace(/^[/•\-–—]+\s*/, '')
        .replace(/^(?:per|a|an)\s+/i, '')
        .trim();
    if (!cleaned) return undefined;

    const lower = cleaned.toLowerCase();
    if (/^(yr|yrs|year|years|annum|annual|annually)$/i.test(lower)) {
        return 'year';
    }
    if (/^(mo|mos|month|months|monthly)$/i.test(lower)) {
        return 'month';
    }
    if (/^(wk|wks|week|weeks|weekly)$/i.test(lower)) {
        return 'week';
    }
    if (/^(day|days|daily)$/i.test(lower)) {
        return 'day';
    }
    if (/^(hr|hrs|hour|hours|hourly)$/i.test(lower)) {
        return 'hour';
    }

    return cleaned
        .replace(/\byrs?\b/gi, 'year')
        .replace(/\bmos?\b/gi, 'month')
        .replace(/\bwks?\b/gi, 'week')
        .replace(/\bhrs?\b/gi, 'hour');
}

/**
 * Splits a raw compensation/salary string (and optional period/metric) into:
 * - `compensationAmount` (numeric/range value, e.g. "120,000 – 150,000")
 * - `compensationCurrency` (currency name or symbol, e.g. "USD", "T-Creds", "Gold Coins")
 * - `workAmount` (quantity of work units, e.g. "1")
 * - `workMetric` (unabbreviated unit/metric of work or time, e.g. "year", "month", "hour", "quest", "task", "object", "person")
 */
export function parseCompensationAndWorkDetails(
    rawSalaryText?: string | null,
    rawPeriodText?: string | null,
): {
    compensationAmount?: string;
    compensationCurrency?: string;
    workAmount?: string;
    workMetric?: string;
} {
    const explicitMetric = normalizeWorkMetric(rawPeriodText);
    if (!rawSalaryText || !rawSalaryText.trim()) {
        return {
            compensationAmount: undefined,
            compensationCurrency: undefined,
            workAmount: explicitMetric ? '1' : undefined,
            workMetric: explicitMetric,
        };
    }

    let compPart = rawSalaryText.trim();
    let parsedWorkAmount: string | undefined = explicitMetric ? '1' : undefined;
    let parsedWorkMetric: string | undefined = explicitMetric;

    if (!parsedWorkMetric) {
        const splitMatch = compPart.match(
            /^(.+?)\s*(?:\/|\bper\s+|\ba\s+|\ban\s+)(?:(\d+(?:\.\d+)?)\s+)?(year|yr|month|mo|week|wk|day|hour|hr|quest|task|object|person|bounty|commission|contract|mission|project|anomaly|target|unit|shift|session|delivery|operation)s?$/i,
        );
        if (splitMatch) {
            compPart = splitMatch[1].trim();
            parsedWorkAmount = splitMatch[2]?.trim() || '1';
            parsedWorkMetric = normalizeWorkMetric(splitMatch[3]);
        }
    }

    let compensationAmount: string | undefined;
    let compensationCurrency: string | undefined;

    const leadingCurrencyMatch = compPart.match(
        /^([A-Za-z]{2,10}|\$|€|£|¥|₩|₹|₽|₺|₫|฿|₴|₦|₱)\s*([0-9][0-9,.\s–—\-KkMmBb+]*)$/,
    );
    const trailingCurrencyMatch = !leadingCurrencyMatch
        ? compPart.match(/^([0-9][0-9,.\s–—\-KkMmBb+]*?)\s+([A-Za-z$€£¥₩₹][A-Za-z0-9\s\-']*)$/)
        : null;

    if (leadingCurrencyMatch) {
        compensationCurrency = leadingCurrencyMatch[1].trim();
        compensationAmount = leadingCurrencyMatch[2].trim();
    } else if (trailingCurrencyMatch) {
        compensationAmount = trailingCurrencyMatch[1].trim();
        compensationCurrency = trailingCurrencyMatch[2].trim();
    } else {
        compensationAmount = compPart;
    }

    return {
        compensationAmount,
        compensationCurrency,
        workAmount: parsedWorkAmount,
        workMetric: parsedWorkMetric,
    };
}

export interface JobItem {
    id: string;
    title: string;
    organization: string;
    location: string;
    workArrangement: WorkArrangement;
    tenureType: JobTenureType;
    scheduleType: JobScheduleType;
    seniorityLevel: JobSeniorityLevel;
    experienceYears: number;
    experienceMonths: number;
    compensationAmount?: string;
    compensationCurrency?: string;
    workAmount?: string;
    workMetric?: string;
    postedAt?: string;
    applyUrl: string;
    description: string;
    organizationInfo?: string;
    source: 'JSearch' | 'Google Jobs' | 'Manual' | 'Demo';
    status: JobTab;
    /** Ordered Background Check Intelligence */
    backgroundChecks: JobBackgroundChecks;
    /** Option 1 Lock Rule: Analyzed low-match (<50%) jobs start locked until clicked or unlocked by AI Recruiter */
    isUnlocked?: boolean;
    isAiRecommended?: boolean;
    /** Per-Character ID verdicts (characterId -> verdict string) */
    characterVerdicts?: Record<string, string>;
    /** On-demand analysis fields — undefined until analysis is actually performed */
    matchScore?: number;
    matchedSkills?: string[];
    missingSkills?: string[];
    experienceKeywords?: string[];
    analyzedAt?: number;
    mockInterviewCleared?: boolean;
    mockQuestionsPracticed?: number;
    firstCreatedTimestamp: number;
    lastUpdatedTimestamp: number;
}

export interface PersistedJobCampaignData {
    version: 1;
    campaignTitle: string;
    lastSearchQuery: string;
    lastSearchLocation: string;
    workArrangementFilter: 'all' | WorkArrangement;
    tenureFilter: 'all' | JobTenureType;
    scheduleFilter: 'all' | JobScheduleType;
    seniorityFilter: 'all' | JobSeniorityLevel;
    experienceYearsFilter: number | null;
    experienceMonthsFilter: number | null;
    activeResumeFileIndex: string | null;
    lockThresholdPercent: number;
    jobs: JobItem[];
    updatedAt: number;
}

export interface ComputedJobMatch {
    job: JobItem;
    isAnalyzed: boolean;
    matchScore: number | null;
    matchedSkills: string[];
    missingSkills: string[];
    experienceKeywords: string[];
    isLowMatch: boolean;
    isLockedJob: boolean;
}

export interface SkillOverlapSummaryItem {
    skill: string;
    jobCount: number;
    jobPercentage: number;
    inResume: boolean;
}

export const JOB_CAMPAIGN_STORAGE_PATH = '.lorereactor/job_campaign.json';

const TECHNICAL_SKILLS: Array<{ label: string; patterns: RegExp[] }> = [
    { label: 'TypeScript', patterns: [/\btypescript\b/i, /\bts\b/i] },
    { label: 'JavaScript', patterns: [/\bjavascript\b/i, /\bjs\b/i, /\bes6\b/i] },
    { label: 'Python', patterns: [/\bpython\b/i] },
    { label: 'React', patterns: [/\breact(?:\.js|js)?\b/i] },
    { label: 'Node.js', patterns: [/\bnode(?:\.js|js)?\b/i] },
    { label: 'Machine Learning', patterns: [/\bmachine learning\b/i, /\bml\b/i, /\bdeep learning\b/i] },
    { label: 'LLM / GenAI', patterns: [/\bllm(?:s)?\b/i, /\blarge language model/i, /\bgenerative ai\b/i, /\bgenai\b/i, /\bprompt engineering\b/i] },
    { label: 'Multi-Agent Systems', patterns: [/\bmulti[- ]agent\b/i, /\bagentic\b/i, /\bautonomous agent/i] },
    { label: 'PyTorch', patterns: [/\bpytorch\b/i] },
    { label: 'TensorFlow', patterns: [/\btensorflow\b/i] },
    { label: 'Lua / Luau', patterns: [/\bluau\b/i, /\blua\b/i, /\broblox\b/i] },
    { label: 'C++', patterns: [/\bc\+\+\b/i, /\bcpp\b/i] },
    { label: 'C#', patterns: [/\bc#\b/i, /\bcsharp\b/i, /\b\.net\b/i] },
    { label: 'Rust', patterns: [/\brust\b/i] },
    { label: 'Go', patterns: [/\bgolang\b/i, /\bgo\b/i] },
    { label: 'Java', patterns: [/\bjava\b/i] },
    { label: 'SQL', patterns: [/\bsql\b/i, /\bpostgres(?:ql)?\b/i, /\bmysql\b/i, /\bsqlite\b/i] },
    { label: 'NoSQL / Vector DB', patterns: [/\bnosql\b/i, /\bmongodb\b/i, /\bredis\b/i, /\bvector db\b/i, /\bpinecone\b/i, /\bfaiss\b/i] },
    { label: 'Docker', patterns: [/\bdocker\b/i, /\bcontainer/i] },
    { label: 'Kubernetes', patterns: [/\bkubernetes\b/i, /\bk8s\b/i] },
    { label: 'AWS / Cloud', patterns: [/\baws\b/i, /\bgcp\b/i, /\bazure\b/i, /\bcloud\b/i] },
    { label: 'Git / CI/CD', patterns: [/\bgit\b/i, /\bci\/cd\b/i, /\bgithub actions\b/i] },
    { label: 'System Design', patterns: [/\bsystem(?:s)? design\b/i, /\bdistributed system/i, /\bmicroservices\b/i, /\barchitecture\b/i] },
    { label: 'REST / GraphQL APIs', patterns: [/\brest(?:ful)?\b/i, /\bgraphql\b/i, /\bapi(?:s)?\b/i, /\bwebsocket(?:s)?\b/i] },
    { label: 'Computer Vision', patterns: [/\bcomputer vision\b/i, /\bopencv\b/i, /\bimage processing\b/i] },
    { label: 'NLP / Audio / TTS', patterns: [/\bnlp\b/i, /\btts\b/i, /\bspeech\b/i, /\baudio\b/i, /\bwhisper\b/i] },
    { label: 'Data Science', patterns: [/\bdata science\b/i, /\bpandas\b/i, /\bnumpy\b/i, /\bscikit/i] },
    { label: 'Game Development', patterns: [/\bgame dev/i, /\bgameplay\b/i, /\bunity\b/i, /\bunreal\b/i, /\broblox studio\b/i, /\bphysics\b/i] },
    { label: 'Reinforcement Learning', patterns: [/\breinforcement learning\b/i, /\brlhf\b/i, /\bppo\b/i] },
    { label: 'Linux / OS', patterns: [/\blinux\b/i, /\bunix\b/i, /\bbash\b/i] },
];

const EXPERIENCE_KEYWORDS: Array<{ label: string; pattern: RegExp }> = [
    { label: 'Full-Stack Engineering', pattern: /\bfull[- ]stack\b/i },
    { label: 'Real-Time Systems', pattern: /\breal[- ]time\b/i },
    { label: 'Multiplayer / Networking', pattern: /\bmultiplayer\b|\bnetworking\b|\bsynchronization\b/i },
    { label: 'AI Orchestration', pattern: /\borchestration\b|\bpipeline(?:s)?\b/i },
    { label: 'State Machines / DAG', pattern: /\bstate machine\b|\bdag\b|\btimeline\b/i },
    { label: 'Performance Optimization', pattern: /\boptimization\b|\blatency\b|\bhigh[- ]performance\b/i },
    { label: 'Leadership / Mentoring', pattern: /\blead(?:er|ership)?\b|\bmentor\b|\barchitect\b/i },
];

export function extractSkillsFromText(text: string): {
    skills: string[];
    experienceKeywords: string[];
} {
    if (!text || !text.trim()) {
        return { skills: [], experienceKeywords: [] };
    }

    const foundSkills: string[] = [];
    for (const item of TECHNICAL_SKILLS) {
        if (item.patterns.some(rx => rx.test(text))) {
            foundSkills.push(item.label);
        }
    }

    const foundExp: string[] = [];
    for (const exp of EXPERIENCE_KEYWORDS) {
        if (exp.pattern.test(text)) {
            foundExp.push(exp.label);
        }
    }

    return {
        skills: foundSkills,
        experienceKeywords: foundExp,
    };
}

function extractDynamicDomainTermsFromJob(jobText: string): string[] {
    if (!jobText || !jobText.trim()) return [];
    const stopPhrases = new Set([
        'Full-Time',
        'Part-Time',
        'Organization Type',
        'Listed Via',
        'No Description',
        'Unknown Location',
    ]);
    const matches = jobText.match(/\b[A-Z][a-zA-Z0-9-]+(?:\s+[A-Z][a-zA-Z0-9-]+){1,2}\b/g) || [];
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of matches) {
        const cleaned = raw.trim();
        if (cleaned.length < 5 || stopPhrases.has(cleaned)) continue;
        const lower = cleaned.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        unique.push(cleaned);
        if (unique.length >= 8) break;
    }
    return unique;
}

// ── Document / PDF / Word / RTF Resume Extraction Helpers ──────────

const DOCUMENT_RESUME_EXTENSIONS = /\.(pdf|docx|doc|rtf|odt)$/i;
const DOCUMENT_RESUME_MIMES = new Set([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'application/rtf',
    'text/rtf',
    'application/vnd.oasis.opendocument.text',
]);

export function isResumeDocumentEntry(path: string, mimeType?: string): boolean {
    if (isTextFileEntry(path, mimeType)) return true;
    const cleanPath = (path || '').trim().toLowerCase();
    const cleanMime = (mimeType || '').trim().toLowerCase();
    return DOCUMENT_RESUME_EXTENSIONS.test(cleanPath) || DOCUMENT_RESUME_MIMES.has(cleanMime);
}

function base64ToUint8Array(base64: string): Uint8Array {
    try {
        const binaryString = atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes;
    } catch {
        return new Uint8Array(0);
    }
}

async function inflateRawBytes(
    compressed: Uint8Array,
    format: 'deflate-raw' | 'deflate' = 'deflate-raw',
): Promise<Uint8Array | null> {
    if (typeof DecompressionStream === 'undefined') return null;
    try {
        const ds = new DecompressionStream(format);
        const writer = ds.writable.getWriter();
        void writer.write(compressed as unknown as BufferSource).catch(() => {});
        void writer.close().catch(() => {});
        const response = new Response(ds.readable);
        const ab = await response.arrayBuffer();
        return new Uint8Array(ab);
    } catch {
        return null;
    }
}

function parseXmlTextFromWordDocument(xml: string): string {
    const withBreaks = xml
        .replace(/<\/w:p>/gi, '\n')
        .replace(/<w:br[^>]*\/?>/gi, '\n')
        .replace(/<w:tab[^>]*\/?>/gi, '\t')
        .replace(/<\/text:p>/gi, '\n');

    const matches = withBreaks.match(
        /<(?:w:t|text:p|text:span)(?:\s[^>]*)?>([\s\S]*?)<\/(?:w:t|text:p|text:span)>|\n|\t/gi,
    );
    if (!matches) {
        return withBreaks
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    let out = '';
    for (const token of matches) {
        if (token === '\n' || token === '\t') {
            out += token;
            continue;
        }
        const inner = token.replace(/^<[^>]+>|<\/[^>]+>$/g, '');
        out += inner
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'");
    }

    return out
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Extracts readable text from a ZIP-based Office document (`.docx` or `.odt`) in the browser
 * using `DecompressionStream('deflate-raw')` without external dependencies.
 */
async function extractTextFromZipDocumentBytes(bytes: Uint8Array): Promise<string> {
    if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return '';
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder('utf-8', { fatal: false });

    let eocdOffset = -1;
    const minEocdSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minEocdSearch; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }

    if (eocdOffset !== -1) {
        const cdEntries = view.getUint16(eocdOffset + 10, true);
        const cdOffset = view.getUint32(eocdOffset + 16, true);
        let ptr = cdOffset;

        for (let idx = 0; idx < cdEntries && ptr + 46 <= bytes.length; idx++) {
            if (view.getUint32(ptr, true) !== 0x02014b50) break;
            const compressionMethod = view.getUint16(ptr + 10, true);
            const compressedSize = view.getUint32(ptr + 20, true);
            const fileNameLen = view.getUint16(ptr + 28, true);
            const extraLen = view.getUint16(ptr + 30, true);
            const commentLen = view.getUint16(ptr + 32, true);
            const localHeaderOffset = view.getUint32(ptr + 42, true);

            const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
            const entryName = decoder.decode(nameBytes);
            ptr += 46 + fileNameLen + extraLen + commentLen;

            if (entryName === 'word/document.xml' || entryName === 'content.xml') {
                if (localHeaderOffset + 30 > bytes.length) break;
                const localNameLen = view.getUint16(localHeaderOffset + 26, true);
                const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
                const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
                const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
                const slice = bytes.subarray(dataStart, dataEnd);

                let xmlBytes: Uint8Array | null = null;
                if (compressionMethod === 0) {
                    xmlBytes = slice;
                } else if (compressionMethod === 8) {
                    xmlBytes = await inflateRawBytes(slice, 'deflate-raw');
                }
                if (xmlBytes && xmlBytes.length > 0) {
                    const xmlText = decoder.decode(xmlBytes);
                    const parsed = parseXmlTextFromWordDocument(xmlText);
                    if (parsed) return parsed;
                }
            }
        }
    }

    return '';
}

function decodePdfLiteralString(raw: string): string {
    return raw
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
        .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(Number.parseInt(oct, 8)));
}

function extractTextTokensFromPdfOperatorBlock(content: string): string[] {
    const pieces: string[] = [];
    const arrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    for (const match of content.matchAll(arrayRegex)) {
        const inner = match[1];
        const strMatches = inner.match(/\((?:\\.|[^\\()])*\)/g);
        if (strMatches) {
            const line = strMatches
                .map(s => decodePdfLiteralString(s.slice(1, -1)))
                .join('');
            if (line.trim()) pieces.push(line);
        }
    }

    const singleRegex = /\((?:\\.|[^\\()])*\)\s*(?:Tj|'|")/g;
    for (const match of content.matchAll(singleRegex)) {
        const raw = match[0];
        const closeIdx = raw.lastIndexOf(')');
        if (closeIdx > 0) {
            const decoded = decodePdfLiteralString(raw.slice(1, closeIdx));
            if (decoded.trim()) pieces.push(decoded);
        }
    }
    return pieces;
}

/**
 * Extracts readable text from PDF bytes by decoding both uncompressed and FlateDecode
 * content streams and collecting `Tj` / `TJ` text operators.
 */
async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
    const latin1Decoder = new TextDecoder('latin1');
    const rawPdf = latin1Decoder.decode(bytes);
    const collectedChunks: string[] = [];

    collectedChunks.push(...extractTextTokensFromPdfOperatorBlock(rawPdf));

    const streamRegex = /stream\r?\n/g;
    let match: RegExpExecArray | null;
    let streamCount = 0;
    while ((match = streamRegex.exec(rawPdf)) !== null && streamCount < 60) {
        const startOffset = match.index + match[0].length;
        const endIdx = rawPdf.indexOf('endstream', startOffset);
        if (endIdx === -1) break;
        streamCount++;

        let endOffset = endIdx;
        if (rawPdf[endOffset - 1] === '\n') endOffset--;
        if (rawPdf[endOffset - 1] === '\r') endOffset--;
        if (endOffset <= startOffset) continue;

        const streamBytes = bytes.subarray(startOffset, endOffset);
        const inflated =
            (await inflateRawBytes(streamBytes, 'deflate')) ??
            (await inflateRawBytes(streamBytes, 'deflate-raw'));
        if (inflated && inflated.length > 0) {
            const streamText = latin1Decoder.decode(inflated);
            const tokens = extractTextTokensFromPdfOperatorBlock(streamText);
            if (tokens.length > 0) {
                collectedChunks.push(tokens.join(' '));
            }
        }
    }

    const joined = collectedChunks.join('\n').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (joined.length >= 20) return joined;

    const printable = rawPdf.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{12,}/g) || [];
    return printable.slice(0, 150).join('\n').trim();
}

function stripRtfFormatting(rtf: string): string {
    return rtf
        .replace(/\\par\b/gi, '\n')
        .replace(/\\tab\b/gi, '\t')
        .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
        .replace(/[{}]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Extracts readable text from a stored `FileMessage` payload (whether plain text or a `data:` URL for PDF/DOCX/DOC/RTF).
 */
export async function extractReadableTextFromStoredResume(
    rawStoredContent: string,
    path: string,
    mimeType?: string,
): Promise<string> {
    if (!rawStoredContent) return '';

    const lowerPath = (path || '').toLowerCase();
    const lowerMime = (mimeType || '').toLowerCase();

    if (!rawStoredContent.startsWith('data:')) {
        if (lowerPath.endsWith('.rtf') || lowerMime.includes('rtf') || rawStoredContent.startsWith('{\\rtf')) {
            return stripRtfFormatting(rawStoredContent);
        }
        return rawStoredContent;
    }

    const parsed = parseAttachmentDataUrl(rawStoredContent, path || 'resume');
    if (!parsed || !parsed.base64Data) return '';

    const bytes = base64ToUint8Array(parsed.base64Data);
    if (bytes.length === 0) return '';

    if (
        lowerPath.endsWith('.docx') ||
        lowerPath.endsWith('.odt') ||
        parsed.mimeType.includes('officedocument.wordprocessingml') ||
        parsed.mimeType.includes('opendocument.text')
    ) {
        const text = await extractTextFromZipDocumentBytes(bytes);
        if (text) return text;
    }

    if (lowerPath.endsWith('.pdf') || parsed.mimeType === 'application/pdf') {
        const text = await extractTextFromPdfBytes(bytes);
        if (text) return text;
    }

    if (lowerPath.endsWith('.rtf') || parsed.mimeType.includes('rtf')) {
        const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        return stripRtfFormatting(rawText);
    }

    const decodedUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const printable = decodedUtf8.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || [];
    return printable.join('\n').trim();
}

/**
 * Reads an uploaded/dropped `File` (Text, Markdown, PDF, DOCX, DOC, RTF, ODT) and returns:
 * - `storedPayload`: The string to persist via `upsertFileInHistories`
 * - `readableText`: The human-readable text for the Resume Editor & skill analyzer
 */
export async function extractReadableTextFromResumeFile(file: File): Promise<{
    storedPayload: string;
    readableText: string;
}> {
    const fileName = file.name || 'Resume.txt';
    const lowerName = fileName.toLowerCase();
    const mime = (file.type || '').toLowerCase();

    if (isTextFileEntry(fileName, mime) && !DOCUMENT_RESUME_EXTENSIONS.test(lowerName)) {
        const text = await file.text();
        return { storedPayload: text, readableText: text };
    }

    if (lowerName.endsWith('.rtf') || mime.includes('rtf')) {
        const raw = await file.text();
        const cleaned = stripRtfFormatting(raw);
        return { storedPayload: cleaned || raw, readableText: cleaned || raw };
    }

    const ab = await file.arrayBuffer();
    const bytes = new Uint8Array(ab);

    if (
        lowerName.endsWith('.docx') ||
        lowerName.endsWith('.odt') ||
        mime.includes('officedocument.wordprocessingml') ||
        mime.includes('opendocument.text')
    ) {
        const extracted = await extractTextFromZipDocumentBytes(bytes);
        if (extracted.trim()) {
            return { storedPayload: extracted, readableText: extracted };
        }
    }

    if (lowerName.endsWith('.pdf') || mime === 'application/pdf') {
        const extracted = await extractTextFromPdfBytes(bytes);
        if (extracted.trim()) {
            return { storedPayload: extracted, readableText: extracted };
        }
    }

    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const printable = (decoded.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || [])
        .join('\n')
        .trim();
    const fallbackText = printable || `[Uploaded Document: ${fileName} (${Math.round(file.size / 1024)} KB)]`;
    return {
        storedPayload: fallbackText,
        readableText: fallbackText,
    };
}

/**
 * Pure projection of a `JobItem`'s persisted analysis state.
 * Never fabricates or guesses scores when `job.matchScore === undefined`.
 */
export function computeJobMatch(
    job: JobItem,
    lockThresholdPercent = 50,
): ComputedJobMatch {
    const isAnalyzed =
        typeof job.matchScore === 'number' &&
        Number.isFinite(job.matchScore);

    const matchScore = isAnalyzed ? Math.round(Math.max(0, Math.min(100, job.matchScore!))) : null;
    const matchedSkills = Array.isArray(job.matchedSkills) ? job.matchedSkills : [];
    const missingSkills = Array.isArray(job.missingSkills) ? job.missingSkills : [];
    const experienceKeywords = Array.isArray(job.experienceKeywords) ? job.experienceKeywords : [];

    const isLowMatch = isAnalyzed && matchScore !== null && matchScore < lockThresholdPercent;
    const isLockedJob = isLowMatch && !job.isUnlocked && job.status !== 'applied';

    return {
        job,
        isAnalyzed,
        matchScore,
        matchedSkills,
        missingSkills,
        experienceKeywords,
        isLowMatch,
        isLockedJob,
    };
}

/**
 * Aggregates market skill overlap strictly across jobs that have actually been analyzed.
 */
export function computeMarketSkillOverlap(
    jobs: JobItem[],
): SkillOverlapSummaryItem[] {
    const analyzedJobs = jobs.filter(
        j =>
            typeof j.matchScore === 'number' ||
            (Array.isArray(j.matchedSkills) && j.matchedSkills.length > 0) ||
            (Array.isArray(j.missingSkills) && j.missingSkills.length > 0),
    );

    if (analyzedJobs.length === 0) return [];

    const counts = new Map<string, number>();
    const matchedSet = new Set<string>();

    for (const job of analyzedJobs) {
        const matched = job.matchedSkills || [];
        const missing = job.missingSkills || [];
        const exp = job.experienceKeywords || [];

        for (const s of matched) {
            matchedSet.add(s);
        }

        const combined = new Set([...matched, ...missing, ...exp]);
        for (const item of combined) {
            counts.set(item, (counts.get(item) || 0) + 1);
        }
    }

    const result: SkillOverlapSummaryItem[] = [];
    for (const [skill, count] of counts.entries()) {
        result.push({
            skill,
            jobCount: count,
            jobPercentage: Math.round((count / analyzedJobs.length) * 100),
            inResume: matchedSet.has(skill),
        });
    }

    return result.sort((a, b) => {
        if (b.jobCount !== a.jobCount) return b.jobCount - a.jobCount;
        if (a.inResume !== b.inResume) return a.inResume ? -1 : 1;
        return a.skill.localeCompare(b.skill);
    });
}

function isDecisionSystemActive(): boolean {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            getDecisionModelStrategyEngine();
            return true;
        } catch {
            // Fall through to direct engine check
        }
    }
    return getDecisionModelEngine().isReady();
}

async function runJobDecisionRequest(request: DecisionRequest) {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            return await dmse.decide(request);
        } catch {
            // Fall through to direct engine
        }
    }
    return getDecisionModelEngine().decide(request);
}

/**
 * Builds the recent conversation transcript between the protagonist and recruiter(s)
 * so Option B (conversation with the user/protagonist) feeds into both skill verification
 * and Option A (Decision Model scoring).
 */
export function buildJobEvaluationConversationContext(
    interactionData: InteractionData | null,
    recruiterCharacter?: Character | null,
    recruiterTimelineId?: number,
    maxMessages = 16,
): {
    transcript: string;
    protagonistTextCombined: string;
    latestRecruiterReply: string | null;
} {
    if (!interactionData) {
        return { transcript: '', protagonistTextCombined: '', latestRecruiterReply: null };
    }

    const protagonistIds = new Set(interactionData.protagonistIds || []);
    const targetObserver =
        recruiterCharacter ||
        interactionData.participants.find(p => !protagonistIds.has(p.id)) ||
        interactionData.participants[0];

    if (!targetObserver) {
        return { transcript: '', protagonistTextCombined: '', latestRecruiterReply: null };
    }

    const localMessages = getLocalMessageHistory(
        interactionData,
        targetObserver,
        characterExternalTextMessageTypes,
        maxMessages,
        recruiterTimelineId,
    ) as TextMessage[];

    const lines: string[] = [];
    const protagChunks: string[] = [];
    let latestRecruiterReply: string | null = null;

    for (const msg of localMessages) {
        const clean = sanitizeToolSyntax(
            sanitizeThinkingSyntax(msg.text),
            msg.toolExecutionResults,
            true,
        ).trim();
        if (!clean) continue;

        const isProtag = protagonistIds.has(msg.character.id);
        const roleLabel = isProtag
            ? `Protagonist (${msg.character.name})`
            : `Recruiter (${msg.character.name})`;
        lines.push(`[${roleLabel}]: ${clean}`);

        if (isProtag) {
            protagChunks.push(clean);
        } else if (!recruiterCharacter || msg.character.id === recruiterCharacter.id) {
            latestRecruiterReply = clean;
        }
    }

    return {
        transcript: lines.join('\n'),
        protagonistTextCombined: protagChunks.join('\n'),
        latestRecruiterReply,
    };
}

/**
 * Runs on-demand Job Analysis combining:
 * - Option B: Candidate Resume + Additional Protagonist Conversation History + Per-Character Verdict + Background Check Inference
 * - Option A: Decision Model (`score` + `noul`) when activated, fed by the Resume, Job, and Conversation
 */
export async function analyzeJob(params: {
    job: JobItem;
    resumeText: string;
    interactionData: InteractionData | null;
    recruiterCharacter?: Character | null;
    recruiterTimelineId?: number;
    recordRecruiterVerdict?: boolean;
    lockThresholdPercent?: number;
    signal?: AbortSignal;
}): Promise<JobItem> {
    const {
        job,
        resumeText,
        interactionData,
        recruiterCharacter,
        recruiterTimelineId,
        recordRecruiterVerdict = false,
        signal,
    } = params;

    const now = Date.now();
    const { transcript, protagonistTextCombined, latestRecruiterReply } =
        buildJobEvaluationConversationContext(
            interactionData,
            recruiterCharacter,
            recruiterTimelineId,
        );

    const jobFullText = `${job.title} ${job.organization} ${job.description} ${job.organizationInfo || ''}`;
    const candidateEvidenceText = `${resumeText || ''}\n${protagonistTextCombined || ''}`.trim();

    const { skills: jobTechSkills, experienceKeywords: jobExp } = extractSkillsFromText(jobFullText);
    const dynamicTerms = extractDynamicDomainTermsFromJob(`${job.description} ${job.organizationInfo || ''}`);

    const allRequiredSkills = Array.from(
        new Set([...jobTechSkills, ...(jobTechSkills.length < 3 ? dynamicTerms : dynamicTerms.slice(0, 4))]),
    );

    const candidateLower = candidateEvidenceText.toLowerCase();
    const { skills: candidateTechSkills, experienceKeywords: candidateExp } =
        extractSkillsFromText(candidateEvidenceText);
    const candidateTechSet = new Set(candidateTechSkills);
    const candidateExpSet = new Set(candidateExp);

    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];

    for (const reqSkill of allRequiredSkills) {
        const isMatched =
            candidateTechSet.has(reqSkill) ||
            (candidateLower.length > 0 && candidateLower.includes(reqSkill.toLowerCase()));
        if (isMatched) {
            matchedSkills.push(reqSkill);
        } else {
            missingSkills.push(reqSkill);
        }
    }

    const matchedExp = jobExp.filter(
        e => candidateExpSet.has(e) || (candidateLower.length > 0 && candidateLower.includes(e.toLowerCase())),
    );

    const finalMatchedSkills =
        matchedSkills.length > 0
            ? matchedSkills
            : Array.isArray(job.matchedSkills) && job.matchedSkills.length > 0
              ? job.matchedSkills
              : [];
    const finalMissingSkills =
        missingSkills.length > 0 || finalMatchedSkills.length > 0
            ? missingSkills
            : Array.isArray(job.missingSkills)
              ? job.missingSkills
              : [];
    const finalExpKeywords =
        jobExp.length > 0
            ? jobExp
            : Array.isArray(job.experienceKeywords)
              ? job.experienceKeywords
              : [];

    const inferredChecks = inferBackgroundChecksFromText(jobFullText, job.backgroundChecks);

    const totalReq = finalMatchedSkills.length + finalMissingSkills.length;
    const baseSkillRatio = totalReq > 0 ? finalMatchedSkills.length / totalReq : (candidateEvidenceText ? 0.5 : 0);
    const expBonus = Math.min(0.15, matchedExp.length * 0.05);
    const conversationEngagementBonus = protagonistTextCombined.trim().length > 0
        ? Math.min(0.15, Math.floor(protagonistTextCombined.trim().split(/\s+/).length / 40) * 0.03)
        : 0;

    let computedScore = Math.round(
        Math.min(100, (baseSkillRatio + expBonus + conversationEngagementBonus) * 100),
    );

    let recommendedByModel: boolean | undefined = job.isAiRecommended;

    // Option A: When Decision Model is active, feed [Resume + Job + Protagonist Conversation] into DecisionModelEngine
    if (isDecisionSystemActive() && !signal?.aborted) {
        try {
            const compPart = [job.compensationAmount, job.compensationCurrency].filter(Boolean).join(' ');
            const workPart = [job.workAmount, job.workMetric].filter(Boolean).join(' ');
            const fullCompLine =
                compPart && workPart
                    ? `${compPart} per ${workPart}`
                    : compPart || (workPart ? `per ${workPart}` : '');

            const statePayload = [
                `Job Role: ${job.title} at ${job.organization} (${job.location} • ${job.workArrangement} • ${job.tenureType} • ${job.scheduleType} • Seniority: ${job.seniorityLevel} • Experience: ${job.experienceYears} Years ${job.experienceMonths} Months)`,
                fullCompLine ? `Compensation: ${fullCompLine}` : '',
                `Job Description: ${job.description}`,
                job.organizationInfo ? `Organization Info: ${job.organizationInfo}` : '',
                resumeText.trim() ? `Candidate Equipped Resume:\n${resumeText.slice(0, 2500)}` : 'Candidate Equipped Resume: None provided yet.',
                transcript ? `Protagonist & Recruiter Conversation / Interview History:\n${transcript}` : '',
            ]
                .filter(Boolean)
                .join('\n\n');

            const dmResponse = await runJobDecisionRequest({
                state: statePayload,
                signal,
                questions: {
                    fitScore: {
                        type: 'score',
                        instructions:
                            'Evaluate how well the candidate (Protagonist) fits this job role based on their equipped resume AND their demonstrated knowledge, experience, and answers in the conversation history.',
                        criteria: [
                            { label: '0', description: 'Unqualified or no relevant skills/conversation evidence' },
                            { label: '1', description: 'Weak fit with major skill gaps' },
                            { label: '2', description: 'Moderate fit with transferable skills or partial experience' },
                            { label: '3', description: 'Strong fit matching core requirements and solid interview/conversation performance' },
                            { label: '4', description: 'Exceptional match across resume skills, domain fit, and conversation demonstration' },
                        ],
                    },
                    recommendRole: {
                        type: 'noul',
                        instructions:
                            'Should the recruiter recommend this job to the candidate based on their resume and conversation so far?',
                        trueDescription: 'The candidate is a promising or strong match for this role',
                        falseDescription: 'The candidate lacks the required background or performed poorly',
                    },
                },
            });

            if (dmResponse && !signal?.aborted) {
                const fitAns = dmResponse.answers.fitScore;
                if (fitAns?.type === 'score' && Number.isFinite(fitAns.normalizedScore)) {
                    const dmPercent = Math.round(fitAns.normalizedScore * 100);
                    computedScore = totalReq > 0
                        ? Math.round(dmPercent * 0.7 + computedScore * 0.3)
                        : dmPercent;
                }

                const recAns = dmResponse.answers.recommendRole;
                if (recAns?.type === 'noul' && Number.isFinite(recAns.noul)) {
                    recommendedByModel = recAns.noul >= 0.6;
                }
            }
        } catch (err) {
            console.warn('[jobBrowserLogic] Decision Model job evaluation failed, using conversational/skill score:', err);
        }
    }

    const updatedVerdicts: Record<string, string> = {
        ...(job.characterVerdicts || {}),
    };

    if (recordRecruiterVerdict && recruiterCharacter && latestRecruiterReply) {
        updatedVerdicts[recruiterCharacter.id] = latestRecruiterReply;
    }

    const shouldPromoteToSuggested =
        job.status === 'scouted' && (computedScore >= 80 || recommendedByModel === true);

    return {
        ...job,
        backgroundChecks: inferredChecks,
        matchScore: computedScore,
        matchedSkills: finalMatchedSkills,
        missingSkills: finalMissingSkills,
        experienceKeywords: finalExpKeywords,
        analyzedAt: now,
        isUnlocked: job.isUnlocked || computedScore >= (params.lockThresholdPercent ?? 50),
        isAiRecommended: recommendedByModel ?? computedScore >= 80,
        status: shouldPromoteToSuggested ? 'suggested' : job.status,
        characterVerdicts: Object.keys(updatedVerdicts).length > 0 ? updatedVerdicts : undefined,
        lastUpdatedTimestamp: now,
    };
}

export function createDefaultJobCampaign(): PersistedJobCampaignData {
    const clonedJobs: JobItem[] = DEMO_JOBS.map(job => ({
        ...job,
        backgroundChecks: createDefaultBackgroundChecks(job.backgroundChecks),
        matchedSkills: job.matchedSkills ? [...job.matchedSkills] : undefined,
        missingSkills: job.missingSkills ? [...job.missingSkills] : undefined,
        experienceKeywords: job.experienceKeywords ? [...job.experienceKeywords] : undefined,
        characterVerdicts: job.characterVerdicts ? { ...job.characterVerdicts } : undefined,
    }));

    return {
        version: 1,
        campaignTitle: 'OPERATION: MULTI-WORLD RECRUITMENT',
        lastSearchQuery: '',
        lastSearchLocation: '',
        workArrangementFilter: 'all',
        tenureFilter: 'all',
        scheduleFilter: 'all',
        seniorityFilter: 'all',
        experienceYearsFilter: null,
        experienceMonthsFilter: null,
        activeResumeFileIndex: null,
        lockThresholdPercent: 50,
        jobs: clonedJobs,
        updatedAt: Date.now(),
    };
}

export async function loadPersistedJobCampaign(
    interactionData: InteractionData | null,
): Promise<PersistedJobCampaignData> {
    if (!interactionData?.fileHistories) {
        return createDefaultJobCampaign();
    }

    const activeFiles = getActiveFiles(interactionData);
    const campaignFile = activeFiles.find(f => f.path === JOB_CAMPAIGN_STORAGE_PATH);
    if (!campaignFile) {
        return createDefaultJobCampaign();
    }

    try {
        const raw = await readFileContentSafe(campaignFile);
        if (!raw) return createDefaultJobCampaign();
        const parsed = JSON.parse(raw) as PersistedJobCampaignData;
        if (!parsed || !Array.isArray(parsed.jobs)) {
            return createDefaultJobCampaign();
        }
        return parsed;
    } catch {
        return createDefaultJobCampaign();
    }
}

export function savePersistedJobCampaignToHistories(
    interactionData: InteractionData,
    campaign: PersistedJobCampaignData,
    timestamp = Date.now(),
): InteractionData {
    const serialized = JSON.stringify(
        {
            ...campaign,
            updatedAt: timestamp,
        },
        null,
        2,
    );

    const activeFiles = getActiveFiles(interactionData);
    const existing = activeFiles.find(f => f.path === JOB_CAMPAIGN_STORAGE_PATH);

    const { updatedData } = upsertFileInHistories(
        interactionData,
        JOB_CAMPAIGN_STORAGE_PATH,
        serialized,
        existing?.fileIndex,
        timestamp,
    );

    return updatedData;
}

export function findCandidateResumeFiles(
    interactionData: InteractionData | null,
): ActiveFileEntry[] {
    if (!interactionData?.fileHistories) return [];
    const activeFiles = getActiveFiles(interactionData);

    return activeFiles.filter(
        f =>
            f.path !== JOB_CAMPAIGN_STORAGE_PATH &&
            isResumeDocumentEntry(f.path, f.mimeType),
    );
}

/**
 * Queries real-world job search APIs (OpenWeb Ninja JSearch & SerpApi Google Jobs)
 * using the keys configured in `ApplicationProgrammingInterfaceKeyContainer` via
 * `getApplicationProgrammingInterfaceKeys`.
 */
export async function searchJobsFromApis(params: {
    query: string;
    location: string;
    workArrangementFilter: 'all' | WorkArrangement;
    tenureFilter: 'all' | JobTenureType;
    scheduleFilter: 'all' | JobScheduleType;
    seniorityFilter: 'all' | JobSeniorityLevel;
    experienceYearsFilter: number | null;
    experienceMonthsFilter: number | null;
    provider: 'auto' | 'JSearch' | 'Google Jobs';
    apiKeyContainer: ApplicationProgrammingInterfaceKeyContainer | null;
}): Promise<{
    jobs: JobItem[];
    usedProviders: string[];
    warnings: string[];
}> {
    const {
        query,
        location,
        workArrangementFilter,
        tenureFilter,
        scheduleFilter,
        seniorityFilter,
        experienceYearsFilter,
        experienceMonthsFilter,
        provider,
        apiKeyContainer,
    } = params;

    const jsearchKeys = apiKeyContainer
        ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'OpenWeb Ninja', 'JSearch')
        : [];
    const serpApiKeys = apiKeyContainer
        ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'SerpApi', 'Google Jobs')
        : [];

    const results: JobItem[] = [];
    const usedProviders: string[] = [];
    const warnings: string[] = [];
    const now = Date.now();

    const tryJSearch =
        (provider === 'auto' || provider === 'JSearch') && jsearchKeys.length > 0;
    const trySerpApi =
        (provider === 'auto' || provider === 'Google Jobs') && serpApiKeys.length > 0;

    if (!tryJSearch && !trySerpApi) {
        warnings.push(
            'No OpenWeb Ninja (JSearch) or SerpApi (Google Jobs) key found in the active API Key Container. Configure a key in "Configure" or add a custom job manually.',
        );
        return { jobs: [], usedProviders: [], warnings };
    }

    const queryModifiers: string[] = [];
    if (seniorityFilter === 'junior') queryModifiers.push('junior');
    else if (seniorityFilter === 'mid') queryModifiers.push('mid-level');
    else if (seniorityFilter === 'senior') queryModifiers.push('senior');
    if (workArrangementFilter === 'hybrid') queryModifiers.push('hybrid');
    else if (workArrangementFilter === 'onsite') queryModifiers.push('on-site');
    if (tenureFilter === 'contract') queryModifiers.push('contract');
    if (scheduleFilter === 'part-time') queryModifiers.push('part-time');
    if (experienceYearsFilter !== null && experienceYearsFilter > 0) {
        queryModifiers.push(`${experienceYearsFilter} years experience`);
    } else if (experienceMonthsFilter !== null && experienceMonthsFilter > 0) {
        queryModifiers.push(`${experienceMonthsFilter} months experience`);
    }

    const augmentedQuery = [query.trim(), ...queryModifiers].filter(Boolean).join(' ');
    const cleanSearchLocation = location.trim();

    if (!augmentedQuery && !cleanSearchLocation) {
        warnings.push('Please enter a target role/stack or location to search.');
        return { jobs: [], usedProviders: [], warnings };
    }

    // 1. OpenWeb Ninja JSearch API (with automatic key fallback if multiple keys exist)
    if (tryJSearch) {
        let jsearchSucceeded = false;
        let lastJSearchError = '';

        for (const jsearchKey of jsearchKeys) {
            try {
                const fullQuery = cleanSearchLocation
                    ? `${augmentedQuery || 'Jobs'} in ${cleanSearchLocation}`
                    : augmentedQuery;
                const url = new URL('https://api.openwebninja.com/jsearch/search');
                url.searchParams.set('query', fullQuery);
                url.searchParams.set('page', '1');
                url.searchParams.set('num_pages', '1');
                if (workArrangementFilter === 'remote') {
                    url.searchParams.set('remote_jobs_only', 'true');
                }

                const empTypes: string[] = [];
                if (tenureFilter === 'contract') empTypes.push('CONTRACTOR');
                if (scheduleFilter === 'full-time') empTypes.push('FULLTIME');
                else if (scheduleFilter === 'part-time') empTypes.push('PARTTIME');
                if (empTypes.length > 0) {
                    url.searchParams.set('employment_types', empTypes.join(','));
                }

                const resp = await fetch(url.toString(), {
                    method: 'GET',
                    headers: {
                        'x-api-key': jsearchKey.trim(),
                        Accept: 'application/json',
                    },
                });

                if (!resp.ok) {
                    throw new Error(`HTTP ${resp.status}`);
                }

                const data = await resp.json();
                const rawList = Array.isArray(data?.data) ? data.data : [];
                usedProviders.push('JSearch');
                jsearchSucceeded = true;

                for (const item of rawList.slice(0, 12)) {
                    const salaryMin = item.job_min_salary;
                    const salaryMax = item.job_max_salary;
                    const salaryCurrency = item.job_salary_currency ? String(item.job_salary_currency) : undefined;
                    const salaryPeriod = item.job_salary_period ? String(item.job_salary_period) : undefined;
                    const compensationAmount =
                        salaryMin && salaryMax
                            ? `${Number(salaryMin).toLocaleString()} – ${Number(salaryMax).toLocaleString()}`
                            : salaryMin
                              ? `${Number(salaryMin).toLocaleString()}`
                              : undefined;
                    const compensationCurrency = compensationAmount ? (salaryCurrency || 'USD') : undefined;
                    const workMetric = normalizeWorkMetric(salaryPeriod);
                    const workAmount = workMetric ? '1' : undefined;

                    const titleStr = String(item.job_title || 'Software Engineer');
                    const rawGeoParts = [
                        item.job_city,
                        item.job_state,
                        item.job_country,
                    ]
                        .map(p => (p ? String(p).trim() : ''))
                        .filter(Boolean)
                        .join(', ');
                    const locStr = normalizeJobLocation(rawGeoParts, cleanSearchLocation);
                    const descStr = String(item.job_description || 'No description provided.');
                    const rawEmpType = String(item.job_employment_type || '');
                    const combinedMeta = `${titleStr} ${rawGeoParts} ${rawEmpType} ${descStr}`;

                    const workArrangement = inferWorkArrangement({
                        isRemoteFlag: Boolean(item.job_is_remote),
                        title: titleStr,
                        location: rawGeoParts,
                        description: descStr,
                        scheduleHint: rawEmpType,
                    });
                    const tenureType = inferJobTenureType(combinedMeta);
                    const scheduleType = inferJobScheduleType(combinedMeta);
                    const seniorityLevel =
                        seniorityFilter !== 'all'
                            ? seniorityFilter
                            : inferJobSeniorityLevel(`${titleStr} ${descStr}`);
                    const inferredDuration = inferWorkExperienceDuration(descStr);
                    const experienceYears =
                        experienceYearsFilter !== null ? experienceYearsFilter : inferredDuration.years;
                    const experienceMonths =
                        experienceMonthsFilter !== null ? experienceMonthsFilter : inferredDuration.months;

                    results.push({
                        id: `jsearch-${item.job_id || uuidv4()}`,
                        title: titleStr,
                        organization: String(item.employer_name || 'Confidential Organization'),
                        location: locStr,
                        workArrangement,
                        tenureType,
                        scheduleType,
                        seniorityLevel,
                        experienceYears,
                        experienceMonths,
                        compensationAmount,
                        compensationCurrency,
                        workAmount,
                        workMetric,
                        postedAt: String(item.job_posted_at || 'Recently'),
                        applyUrl: String(item.job_apply_link || item.job_google_link || 'https://google.com'),
                        description: descStr,
                        organizationInfo: item.employer_company_type
                            ? `Organization Type: ${item.employer_company_type}${item.employer_website ? ` • Website: ${item.employer_website}` : ''}`
                            : undefined,
                        source: 'JSearch',
                        status: 'scouted',
                        backgroundChecks: inferBackgroundChecksFromText(descStr),
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    });
                }
                break;
            } catch (err) {
                lastJSearchError = (err as Error).message;
            }
        }

        if (!jsearchSucceeded && lastJSearchError) {
            warnings.push(`JSearch request failed (${lastJSearchError}).`);
        }
    }

    // 2. SerpApi Google Jobs (with automatic key fallback if multiple keys exist)
    if (trySerpApi) {
        let serpSucceeded = false;
        let lastSerpError = '';

        for (const serpApiKey of serpApiKeys) {
            try {
                const url = new URL('https://serpapi.com/search.json');
                url.searchParams.set('engine', 'google_jobs');
                url.searchParams.set(
                    'q',
                    `${augmentedQuery || 'Jobs'}${workArrangementFilter === 'remote' ? ' remote' : ''}${cleanSearchLocation ? ` ${cleanSearchLocation}` : ''}`,
                );
                url.searchParams.set('hl', 'en');
                url.searchParams.set('api_key', serpApiKey.trim());

                const resp = await fetch(url.toString());
                if (!resp.ok) {
                    throw new Error(`HTTP ${resp.status}`);
                }

                const data = await resp.json();
                const rawJobs = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
                usedProviders.push('Google Jobs');
                serpSucceeded = true;

                for (const item of rawJobs.slice(0, 12)) {
                    const applyLink =
                        item.apply_options?.[0]?.link ||
                        item.related_links?.[0]?.link ||
                        item.share_link ||
                        'https://www.google.com/search?q=' +
                            encodeURIComponent(`${item.title} ${item.company_name}`);

                    const titleStr = String(item.title || 'Engineer');
                    const rawLocationField = String(item.location || '');
                    const locStr = normalizeJobLocation(rawLocationField, cleanSearchLocation);
                    const descStr = String(item.description || 'No description provided.');
                    const rawSchedule = String(item.detected_extensions?.schedule_type || '');
                    const combinedMeta = `${titleStr} ${rawLocationField} ${rawSchedule} ${descStr}`;

                    const workArrangement = inferWorkArrangement({
                        isRemoteFlag: Boolean(item.detected_extensions?.work_from_home),
                        title: titleStr,
                        location: rawLocationField,
                        description: descStr,
                        scheduleHint: rawSchedule,
                    });
                    const tenureType = inferJobTenureType(combinedMeta);
                    const scheduleType = inferJobScheduleType(combinedMeta);
                    const seniorityLevel =
                        seniorityFilter !== 'all'
                            ? seniorityFilter
                            : inferJobSeniorityLevel(`${titleStr} ${descStr}`);
                    const inferredDuration = inferWorkExperienceDuration(descStr);
                    const experienceYears =
                        experienceYearsFilter !== null ? experienceYearsFilter : inferredDuration.years;
                    const experienceMonths =
                        experienceMonthsFilter !== null ? experienceMonthsFilter : inferredDuration.months;

                    const rawSalaryField = item.detected_extensions?.salary
                        ? String(item.detected_extensions.salary)
                        : undefined;
                    const {
                        compensationAmount,
                        compensationCurrency,
                        workAmount,
                        workMetric,
                    } = parseCompensationAndWorkDetails(rawSalaryField);

                    results.push({
                        id: `serp-${item.job_id || uuidv4()}`,
                        title: titleStr,
                        organization: String(item.company_name || 'Organization'),
                        location: locStr,
                        workArrangement,
                        tenureType,
                        scheduleType,
                        seniorityLevel,
                        experienceYears,
                        experienceMonths,
                        compensationAmount,
                        compensationCurrency,
                        workAmount,
                        workMetric,
                        postedAt: String(
                            item.detected_extensions?.posted_at || 'Recently',
                        ),
                        applyUrl: String(applyLink),
                        description: descStr,
                        organizationInfo: item.via ? `Listed via ${item.via}` : undefined,
                        source: 'Google Jobs',
                        status: 'scouted',
                        backgroundChecks: inferBackgroundChecksFromText(descStr),
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    });
                }
                break;
            } catch (err) {
                lastSerpError = (err as Error).message;
            }
        }

        if (!serpSucceeded && lastSerpError) {
            warnings.push(`SerpApi Google Jobs request failed (${lastSerpError}).`);
        }
    }

    return { jobs: results, usedProviders, warnings };
}