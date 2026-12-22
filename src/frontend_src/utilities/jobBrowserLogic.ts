// src/frontend_src/utilities/jobBrowserLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    ApplicationProgrammingInterfaceKeyContainer,
    InteractionData,
} from '../types';
import {
    loadRawFileContent,
} from '../storages/serverStorage';
import {
    type ActiveFileEntry,
    getActiveFiles,
    isTextFileEntry,
    upsertFileInHistories,
} from './fileHistoryLogic';
import {
    getApplicationProgrammingInterfaceKeys,
} from './applicationProgrammingInterfaceKeyContainerLogic';
import { DEMO_JOB_MISSIONS } from '../dictionaries/jobDemoData';

export type JobMissionTab = 'scouted' | 'suggested' | 'applied';

export interface JobMissionItem {
    id: string;
    title: string;
    organization: string;
    location: string;
    isRemote: boolean;
    salary?: string;
    employmentType?: string;
    postedAt?: string;
    applyUrl: string;
    description: string;
    organizationInfo?: string;
    source: 'JSearch' | 'Google Jobs' | 'Manual' | 'Demo';
    status: JobMissionTab;
    /** Option 1 Lock Rule: Low-match (<50%) jobs start locked until clicked or unlocked by AI Recruiter */
    isUnlocked?: boolean;
    isAiRecommended?: boolean;
    aiRecruiterVerdict?: string;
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
    remoteOnly: boolean;
    activeResumeFileIndex: string | null;
    lockThresholdPercent: number;
    jobs: JobMissionItem[];
    updatedAt: number;
}

export interface ComputedJobMatch {
    job: JobMissionItem;
    matchScore: number;
    matchedSkills: string[];
    missingSkills: string[];
    experienceKeywords: string[];
    isLowMatch: boolean;
    isLockedStage: boolean;
}

export interface SkillOverlapSummaryItem {
    skill: string;
    jobCount: number;
    jobPercentage: number;
    inResume: boolean;
}

export const JOB_CAMPAIGN_STORAGE_PATH = '.lorereactor/job_campaign.json';

// Canonical technical, engineering, and in-universe lore skill dictionary for overlap & resume matching
const CANONICAL_SKILLS: Array<{ label: string; patterns: RegExp[] }> = [
    // Real-World Engineering & AI Stack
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
    // In-Universe Lore Operational Skills
    { label: 'Tactical Command', patterns: [/\btactical\b/i, /\bcommander\b/i, /\bsquad(?:s)?\b/i, /\bechelon\b/i, /\bdeployment(?:s)?\b/i] },
    { label: 'Frontier Reclamation', patterns: [/\breclamation\b/i, /\bpioneering\b/i, /\bwildlands\b/i, /\boutpost\b/i] },
    { label: 'Originium & Oripathy Ops', patterns: [/\boriginium\b/i, /\boripathy\b/i, /\baic\b/i, /\bcatastrophe\b/i] },
    { label: 'Academy & Student Mentorship', patterns: [/\bmentor\b/i, /\btrainee(?:s)?\b/i, /\bacademy\b/i, /\bshittim chest\b/i, /\bsensei\b/i] },
    { label: 'Hollow & Anomaly Navigation', patterns: [/\bhollow(?:s)?\b/i, /\banomaly\b/i, /\banomalies\b/i, /\bcarrot\b/i, /\bproxy\b/i, /\bether\b/i] },
    { label: 'Elemental & Resonance Combat', patterns: [/\belement(?:s|al)?\b/i, /\bresonance\b/i, /\bresonate\b/i, /\btacet\b/i, /\bechoes\b/i] },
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
    for (const item of CANONICAL_SKILLS) {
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

export function computeJobMatch(
    job: JobMissionItem,
    resumeSkillsSet: Set<string>,
    resumeExpSet: Set<string>,
    lockThresholdPercent = 50,
): ComputedJobMatch {
    const jobText = `${job.title} ${job.organization} ${job.description} ${job.organizationInfo || ''}`;
    const { skills: jobSkills, experienceKeywords: jobExp } = extractSkillsFromText(jobText);

    const allRequired = [...jobSkills];
    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];

    for (const skill of allRequired) {
        if (resumeSkillsSet.has(skill)) {
            matchedSkills.push(skill);
        } else {
            missingSkills.push(skill);
        }
    }

    const matchedExp = jobExp.filter(e => resumeExpSet.has(e));

    let matchScore = 0;
    const hasResume = resumeSkillsSet.size > 0 || resumeExpSet.size > 0;

    if (!hasResume) {
        if (job.id.includes('01') || job.id.includes('03')) matchScore = 88;
        else if (job.id.includes('02') || job.id.includes('05')) matchScore = 76;
        else if (job.id.includes('15')) matchScore = 42;
        else matchScore = 64;
    } else if (allRequired.length === 0) {
        matchScore = 65;
    } else {
        const baseRatio = matchedSkills.length / allRequired.length;
        const expBonus = Math.min(0.15, matchedExp.length * 0.05);
        matchScore = Math.round(Math.min(100, (baseRatio + expBonus) * 100));
    }

    const isLowMatch = matchScore < lockThresholdPercent;
    const isLockedStage = isLowMatch && !job.isUnlocked && job.status !== 'applied';

    return {
        job,
        matchScore,
        matchedSkills,
        missingSkills,
        experienceKeywords: jobExp,
        isLowMatch,
        isLockedStage,
    };
}

export function computeMarketSkillOverlap(
    jobs: JobMissionItem[],
    resumeSkillsSet: Set<string>,
    resumeExpSet: Set<string>,
): SkillOverlapSummaryItem[] {
    if (jobs.length === 0) return [];

    const counts = new Map<string, number>();

    for (const job of jobs) {
        const jobText = `${job.title} ${job.organization} ${job.description} ${job.organizationInfo || ''}`;
        const { skills, experienceKeywords } = extractSkillsFromText(jobText);
        const combined = new Set([...skills, ...experienceKeywords]);
        for (const item of combined) {
            counts.set(item, (counts.get(item) || 0) + 1);
        }
    }

    const result: SkillOverlapSummaryItem[] = [];
    for (const [skill, count] of counts.entries()) {
        result.push({
            skill,
            jobCount: count,
            jobPercentage: Math.round((count / jobs.length) * 100),
            inResume: resumeSkillsSet.has(skill) || resumeExpSet.has(skill),
        });
    }

    return result.sort((a, b) => {
        if (b.jobCount !== a.jobCount) return b.jobCount - a.jobCount;
        if (a.inResume !== b.inResume) return a.inResume ? -1 : 1;
        return a.skill.localeCompare(b.skill);
    });
}

export function createDefaultJobCampaign(): PersistedJobCampaignData {
    return {
        version: 1,
        campaignTitle: 'OPERATION: MULTI-WORLD RECRUITMENT',
        lastSearchQuery: 'Machine Learning Engineer TypeScript',
        lastSearchLocation: 'Remote',
        remoteOnly: true,
        activeResumeFileIndex: null,
        lockThresholdPercent: 50,
        jobs: DEMO_JOB_MISSIONS,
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
        const raw = await loadRawFileContent(campaignFile.id);
        if (!raw) return createDefaultJobCampaign();
        const parsed = JSON.parse(raw) as PersistedJobCampaignData;
        if (!parsed || !Array.isArray(parsed.jobs)) {
            return createDefaultJobCampaign();
        }
        // Backward-compatible migration for any saved jobs that used `company` / `companyInfo`
        const normalizedJobs: JobMissionItem[] = parsed.jobs.map(rawJob => {
            const legacy = rawJob as JobMissionItem & {
                company?: string;
                companyInfo?: string;
            };
            return {
                ...rawJob,
                organization: rawJob.organization || legacy.company || 'Unknown Organization',
                organizationInfo: rawJob.organizationInfo ?? legacy.companyInfo,
            };
        });
        return {
            ...parsed,
            jobs: normalizedJobs,
        };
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

    // Note: `upsertFileInHistories` automatically calls `void saveRawFileMessage(newMsg, serialized)`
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
            !f.path.startsWith('.lorereactor/') &&
            isTextFileEntry(f.path, f.mimeType),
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
    remoteOnly: boolean;
    provider: 'auto' | 'JSearch' | 'Google Jobs';
    apiKeyContainer: ApplicationProgrammingInterfaceKeyContainer | null;
}): Promise<{
    jobs: JobMissionItem[];
    usedProviders: string[];
    warnings: string[];
}> {
    const { query, location, remoteOnly, provider, apiKeyContainer } = params;

    const jsearchKeys = apiKeyContainer
        ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'OpenWeb Ninja', 'JSearch')
        : [];
    const serpApiKeys = apiKeyContainer
        ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'SerpApi', 'Google Jobs')
        : [];

    const results: JobMissionItem[] = [];
    const usedProviders: string[] = [];
    const warnings: string[] = [];
    const now = Date.now();

    const tryJSearch =
        (provider === 'auto' || provider === 'JSearch') && jsearchKeys.length > 0;
    const trySerpApi =
        (provider === 'auto' || provider === 'Google Jobs') && serpApiKeys.length > 0;

    if (!tryJSearch && !trySerpApi) {
        warnings.push(
            'No OpenWeb Ninja (JSearch) or SerpApi (Google Jobs) key found in the active API Key Container. Configure a key in "Configure" or add a custom job mission manually.',
        );
        return { jobs: [], usedProviders: [], warnings };
    }

    // 1. OpenWeb Ninja JSearch API (with automatic key fallback if multiple keys exist)
    if (tryJSearch) {
        let jsearchSucceeded = false;
        let lastJSearchError = '';

        for (const jsearchKey of jsearchKeys) {
            try {
                const fullQuery = location ? `${query} in ${location}` : query;
                const url = new URL('https://api.openwebninja.com/jsearch/search');
                url.searchParams.set('query', fullQuery);
                url.searchParams.set('page', '1');
                url.searchParams.set('num_pages', '1');
                if (remoteOnly) {
                    url.searchParams.set('remote_jobs_only', 'true');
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
                    const salaryCurrency = item.job_salary_currency || 'USD';
                    const salaryPeriod = item.job_salary_period || 'YEAR';
                    const salaryStr =
                        salaryMin && salaryMax
                            ? `${salaryCurrency} ${Number(salaryMin).toLocaleString()} – ${Number(salaryMax).toLocaleString()} / ${String(salaryPeriod).toLowerCase()}`
                            : undefined;

                    results.push({
                        id: `jsearch-${item.job_id || uuidv4()}`,
                        title: String(item.job_title || 'Software Engineer'),
                        organization: String(item.employer_name || 'Confidential Organization'),
                        location: String(
                            item.job_city
                                ? `${item.job_city}, ${item.job_country || ''}`
                                : item.job_country || location || 'Remote',
                        ),
                        isRemote: Boolean(item.job_is_remote ?? remoteOnly),
                        salary: salaryStr,
                        employmentType: String(item.job_employment_type || 'Full-Time'),
                        postedAt: String(item.job_posted_at || 'Recently'),
                        applyUrl: String(item.job_apply_link || item.job_google_link || 'https://google.com'),
                        description: String(item.job_description || 'No description provided.'),
                        organizationInfo: item.employer_company_type
                            ? `Organization Type: ${item.employer_company_type}${item.employer_website ? ` • Website: ${item.employer_website}` : ''}`
                            : undefined,
                        source: 'JSearch',
                        status: 'scouted',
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
                    `${query}${remoteOnly ? ' remote' : ''}${location ? ` ${location}` : ''}`,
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

                    results.push({
                        id: `serp-${item.job_id || uuidv4()}`,
                        title: String(item.title || 'Engineer'),
                        organization: String(item.company_name || 'Organization'),
                        location: String(item.location || location || 'Remote'),
                        isRemote:
                            Boolean(item.detected_extensions?.work_from_home) ||
                            /remote|anywhere/i.test(String(item.location || '')),
                        salary: item.detected_extensions?.salary
                            ? String(item.detected_extensions.salary)
                            : undefined,
                        employmentType: String(
                            item.detected_extensions?.schedule_type || 'Full-Time',
                        ),
                        postedAt: String(
                            item.detected_extensions?.posted_at || 'Recently',
                        ),
                        applyUrl: String(applyLink),
                        description: String(item.description || 'No description provided.'),
                        organizationInfo: item.via ? `Listed via ${item.via}` : undefined,
                        source: 'Google Jobs',
                        status: 'scouted',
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