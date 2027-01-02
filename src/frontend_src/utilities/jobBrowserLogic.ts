// src/frontend_src/utilities/jobBrowserLogic.ts

import type {
  ApplicationProgrammingInterface,
  ApplicationProgrammingInterfaceOrganization,
  Character,
  InteractionData,
  TextMessage,
  tristateInteger,
  WorkArrangement,
  JobTenureType,
  JobScheduleType,
  JobSeniorityLevel,
  JobSearchProvider,
  JobItem,
} from '../types';
import { localURL } from '../../configurations';
import {
  type ActiveFileEntry,
  extractReadableTextFromDocumentFile as extractReadableTextFromResumeFile,
  extractReadableTextFromStoredDocument as extractReadableTextFromStoredResume,
  getActiveFiles,
  isBinaryDocumentEntry,
  isPromptReadableFileEntry as isResumeDocumentEntry,
  readFileContentSafe,
  upsertFileInHistories,
} from './fileHistoryLogic';
import {
  getLocation,
  getTimeDataFromCoordinates,
} from '../services/LocationEngine';
import { getLocalMessageHistory } from './timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { createDefaultBackgroundChecks, DEMO_JOBS } from '../demo/jobDemoData';
import {
  COMPETENCY_CATEGORY_META,
  COMPETENCY_CATEGORY_ORDER,
  DYNAMIC_DOMAIN_STOP_PHRASES,
  type CategorizedCompetencies,
  type CompetencyCategory,
  type CompetencyItem,
  type RequirementLevel,
  cloneCategorizedCompetencies,
  countCategorizedCompetencies,
  createEmptyCategorizedCompetencies,
  flattenCategorizedItems,
  flattenCategorizedLabels,
  getCompetencyCategoryByLabel,
  hasAnyCategorizedCompetencies,
  extractCompetenciesFromText,
  type ExtractedCompetencyProfile,
} from '../dictionaries/jobCompetencyTaxonomy';
import {
    JOB_SCHEDULE_PART_TIME_PATTERN,
    JOB_SENIORITY_PATTERNS,
    JOB_TENURE_CONTRACT_PATTERN,
    WORK_ARRANGEMENT_PATTERNS,
} from '../dictionaries/jobParsingPatterns';
import {
    normalizeRadiusKm,
    sanitizeExternalJobUrl,
    inferBackgroundChecksFromText,
    formatCompensationAndWorkBadge,
    JOB_CAMPAIGN_STORAGE_PATH,
    resolveSearchCountryIso,
    LOCATION_COUNTRY_ISO_RULES,
} from './jobParsingLogic';
import { sanitizeToolSyntax, sanitizeThinkingSyntax } from './promptSyntax';
import { getDecisionModelEngine } from '../services/DecisionModelEngine';

export {
  extractCompetenciesFromText,
  type ExtractedCompetencyProfile,
  isBinaryDocumentEntry,
  isResumeDocumentEntry,
  extractReadableTextFromStoredResume,
  extractReadableTextFromResumeFile,
};

export const JOB_SEARCH_PROVIDERS: ReadonlyArray<{
  value: JobSearchProvider;
  label: string;
}> = [
  { value: 'auto', label: '🛰️ Auto (All Configured APIs)' },
  { value: 'JSearch', label: '🔎 JSearch (OpenWeb Ninja)' },
  { value: 'Google Jobs', label: '🌐 Google Jobs (SerpApi)' },
  { value: 'LinkedIn Jobs', label: '💼 LinkedIn Jobs (SerpApi)' },
  { value: 'Indeed Jobs', label: '📋 Indeed Jobs (SerpApi)' },
  { value: 'Glassdoor Jobs', label: '🏢 Glassdoor Jobs (SerpApi)' },
];

export const JOB_SEARCH_RADIUS_KM_OPTIONS: ReadonlyArray<{
  valueKm: number | null;
  label: string;
}> = [
  { valueKm: null, label: '🌐 Any Distance' },
  { valueKm: 0, label: '📍 Exact Location (0 km)' },
  { valueKm: 5, label: '📍 Within 5 km' },
  { valueKm: 10, label: '📍 Within 10 km' },
  { valueKm: 15, label: '📍 Within 15 km' },
  { valueKm: 25, label: '📍 Within 25 km' },
  { valueKm: 50, label: '📍 Within 50 km' },
  { valueKm: 100, label: '📍 Within 100 km' },
  { valueKm: 150, label: '📍 Within 150 km' },
  { valueKm: 300, label: '📍 Within 300 km' },
];

export const JOB_SEARCH_COUNTRIES: ReadonlyArray<{ code: string; label: string }> = [
  { code: '', label: '🌐 Auto-Detect from Location' },
  { code: 'my', label: '🇲🇾 Malaysia (MY)' },
  { code: 'sg', label: '🇸🇬 Singapore (SG)' },
  { code: 'us', label: '🇺🇸 United States (US)' },
  { code: 'gb', label: '🇬🇧 United Kingdom (GB)' },
  { code: 'au', label: '🇦🇺 Australia (AU)' },
  { code: 'ca', label: '🇨🇦 Canada (CA)' },
  { code: 'jp', label: '🇯🇵 Japan (JP)' },
  { code: 'kr', label: '🇰🇷 South Korea (KR)' },
  { code: 'de', label: '🇩🇪 Germany (DE)' },
  { code: 'nl', label: '🇳🇱 Netherlands (NL)' },
  { code: 'fr', label: '🇫🇷 France (FR)' },
  { code: 'ch', label: '🇨🇭 Switzerland (CH)' },
  { code: 'ie', label: '🇮🇪 Ireland (IE)' },
  { code: 'se', label: '🇸🇪 Sweden (SE)' },
  { code: 'pl', label: '🇵🇱 Poland (PL)' },
  { code: 'es', label: '🇪🇸 Spain (ES)' },
  { code: 'it', label: '🇮🇹 Italy (IT)' },
  { code: 'in', label: '🇮🇳 India (IN)' },
  { code: 'id', label: '🇮🇩 Indonesia (ID)' },
  { code: 'ph', label: '🇵🇭 Philippines (PH)' },
  { code: 'th', label: '🇹🇭 Thailand (TH)' },
  { code: 'vn', label: '🇻🇳 Vietnam (VN)' },
  { code: 'tw', label: '🇹🇼 Taiwan (TW)' },
  { code: 'hk', label: '🇭🇰 Hong Kong (HK)' },
  { code: 'nz', label: '🇳🇿 New Zealand (NZ)' },
  { code: 'ae', label: '🇦🇪 UAE (AE)' },
  { code: 'br', label: '🇧🇷 Brazil (BR)' },
  { code: 'mx', label: '🇲🇽 Mexico (MX)' },
];

const INLINE_RADIUS_KM_QUERY_REGEX =
  /\b(?:(?:within|radius|distance)\s*[:=]?\s*)?(\d+(?:\.\d+)?)\s*(?:km|kms|kilometers?|kilometres?)\b/i;

/**
 * Extracts an inline kilometer radius expression (e.g. `"within 25 km"`, `"radius 50km"`, `"10 km"`)
 * from a search query string and returns both `radiusKm` and the cleaned query text.
 */
export function extractRadiusKmFromQueryText(rawQuery: string): {
  radiusKm: number | null;
  cleanedQuery: string;
} {
  if (!rawQuery || !rawQuery.trim()) {
    return { radiusKm: null, cleanedQuery: '' };
  }
  const match = rawQuery.match(INLINE_RADIUS_KM_QUERY_REGEX);
  if (!match) {
    return { radiusKm: null, cleanedQuery: rawQuery.trim() };
  }
  const parsedKm = normalizeRadiusKm(match[1]);
  if (parsedKm === null) {
    return { radiusKm: null, cleanedQuery: rawQuery.trim() };
  }
  const cleanedQuery = rawQuery
    .replace(match[0], ' ')
    .replace(/\b(?:within|in\s+a\s+radius\s+of|radius|distance)\s*[:=]?\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    radiusKm: parsedKm,
    cleanedQuery,
  };
}

/**
 * Opens an external job listing or company URL in the OS default browser via `/tool/browser`,
 * falling back to `window.open` when running in browser-only mode without the local server.
 */
export async function openExternalJobUrl(rawUrl?: string | null): Promise<boolean> {
  const safeUrl = sanitizeExternalJobUrl(rawUrl);
  if (!safeUrl) return false;

  try {
    const res = await fetch(`${localURL}/tool/browser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: safeUrl }),
    });
    if (res.ok) return true;
  } catch (error) {
    // Local backend unavailable; fall through to standard browser tab open
    console.debug('[jobBrowserLogic] Local backend unavailable, opening the link in the browser:', error);
  }

  if (typeof window !== 'undefined') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

export function resolveJobApiSourceMetadata(source?: JobItem['source']): {
  organization: ApplicationProgrammingInterfaceOrganization;
  api: ApplicationProgrammingInterface;
} {
  if (
    source === 'Google Jobs' ||
    source === 'LinkedIn Jobs' ||
    source === 'Indeed Jobs' ||
    source === 'Glassdoor Jobs'
  ) {
    return { organization: 'SerpApi', api: source };
  }
  return { organization: 'OpenWeb Ninja', api: 'JSearch' };
}

export function cycleTristateInteger(current: tristateInteger): tristateInteger {
  if (current === 0) return 1;
  if (current === 1) return -1;
  return 0;
}

export interface PersistedJobCampaignData {
  campaignTitle: string;
  lastSearchQuery: string;
  lastSearchLocation: string;
  lastSearchCountry: string;
  lastSearchRadiusKm: number | null;
  lastSearchProvider: JobSearchProvider;
  workArrangementFilter: 'all' | WorkArrangement;
  tenureFilter: 'all' | JobTenureType;
  scheduleFilter: 'all' | JobScheduleType;
  seniorityFilter: 'all' | JobSeniorityLevel;
  experienceYearsFilter: number | null;
  experienceMonthsFilter: number | null;
  activeResumeFileIndex: string | null;
  jobs: JobItem[];
  updatedAt: number;
}

export interface ComputedJobMatch {
  job: JobItem;
  isAnalyzed: boolean;
  matchScore: number | null;
  matchedCompetencies: CategorizedCompetencies;
  missingCompetencies: CategorizedCompetencies;
  allMatchedLabels: string[];
  allMissingLabels: string[];
  allMatchedItems: CompetencyItem[];
  allMissingItems: CompetencyItem[];
}

export interface SkillOverlapSummaryItem {
  skill: string;
  category: CompetencyCategory;
  categoryIcon: string;
  categoryShortLabel: string;
  jobCount: number;
  requiredJobCount: number;
  preferredJobCount: number;
  jobPercentage: number;
  inResume: boolean;
}

function extractDynamicDomainTermsFromJob(
  jobText: string,
  alreadyDetectedLower: ReadonlySet<string>,
): string[] {
  if (!jobText || !jobText.trim()) return [];
  const matches = jobText.match(/\b[A-Z][a-zA-Z0-9-]+(?:\s+[A-Z][a-zA-Z0-9-]+){1,2}\b/g) || [];
  const unique: string[] = [];
  const seen = new Set<string>(alreadyDetectedLower);

  for (const raw of matches) {
    const cleaned = raw.trim();
    if (cleaned.length < 5 || DYNAMIC_DOMAIN_STOP_PHRASES.has(cleaned)) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    unique.push(cleaned);
    if (unique.length >= 6) break;
  }
  return unique;
}

export function computeJobMatch(job: JobItem): ComputedJobMatch {
  const isAnalyzed =
    typeof job.matchScore === 'number' &&
    Number.isFinite(job.matchScore);

  const matchScore = isAnalyzed ? Math.round(Math.max(0, Math.min(100, job.matchScore!))) : null;
  const matchedCompetencies = cloneCategorizedCompetencies(job.matchedCompetencies);
  const missingCompetencies = cloneCategorizedCompetencies(job.missingCompetencies);

  const allMatchedItems = flattenCategorizedItems(matchedCompetencies);
  const allMissingItems = flattenCategorizedItems(missingCompetencies);
  const allMatchedLabels = allMatchedItems.map(i => i.label);
  const allMissingLabels = allMissingItems.map(i => i.label);

  return {
    job,
    isAnalyzed,
    matchScore,
    matchedCompetencies,
    missingCompetencies,
    allMatchedLabels,
    allMissingLabels,
    allMatchedItems,
    allMissingItems,
  };
}

/**
 * Aggregates market competency overlap strictly across jobs that have actually been analyzed,
 * optionally filtered to a single `CompetencyCategory`.
 */
export function computeMarketSkillOverlap(
  jobs: JobItem[],
  categoryFilter: 'all' | CompetencyCategory = 'all',
): SkillOverlapSummaryItem[] {
  const analyzedJobs = jobs.filter(
    j =>
      typeof j.matchScore === 'number' ||
      hasAnyCategorizedCompetencies(j.matchedCompetencies) ||
      hasAnyCategorizedCompetencies(j.missingCompetencies),
  );
  if (analyzedJobs.length === 0) return [];

  const counts = new Map<
    string,
    { count: number; reqCount: number; prefCount: number; category: CompetencyCategory }
  >();
  const matchedSet = new Set<string>();
  const categoriesToScan: readonly CompetencyCategory[] =
    categoryFilter === 'all' ? COMPETENCY_CATEGORY_ORDER : [categoryFilter];

  for (const job of analyzedJobs) {
    const seenInThisJob = new Set<string>();

    for (const cat of categoriesToScan) {
      const matchedList = job.matchedCompetencies?.[cat] || [];
      const missingList = job.missingCompetencies?.[cat] || [];

      for (const s of matchedList) {
        matchedSet.add(s.label);
      }

      for (const item of [...matchedList, ...missingList]) {
        if (seenInThisJob.has(item.label)) continue;
        seenInThisJob.add(item.label);

        const existing = counts.get(item.label);
        if (existing) {
          existing.count += 1;
          if (item.requirement === 'required') existing.reqCount += 1;
          else if (item.requirement === 'preferred') existing.prefCount += 1;
        } else {
          counts.set(item.label, {
            count: 1,
            reqCount: item.requirement === 'required' ? 1 : 0,
            prefCount: item.requirement === 'preferred' ? 1 : 0,
            category: getCompetencyCategoryByLabel(item.label) || cat,
          });
        }
      }
    }
  }

  const result: SkillOverlapSummaryItem[] = [];
  for (const [skill, info] of counts.entries()) {
    const meta = COMPETENCY_CATEGORY_META[info.category];
    result.push({
      skill,
      category: info.category,
      categoryIcon: meta.icon,
      categoryShortLabel: meta.shortLabel,
      jobCount: info.count,
      requiredJobCount: info.reqCount,
      preferredJobCount: info.prefCount,
      jobPercentage: Math.round((info.count / analyzedJobs.length) * 100),
      inResume: matchedSet.has(skill),
    });
  }

  return result.sort((a, b) => {
    if (b.jobCount !== a.jobCount) return b.jobCount - a.jobCount;
    if (a.inResume !== b.inResume) return a.inResume ? -1 : 1;
    const catDiff =
      COMPETENCY_CATEGORY_ORDER.indexOf(a.category) -
      COMPETENCY_CATEGORY_ORDER.indexOf(b.category);
    if (catDiff !== 0) return catDiff;
    return a.skill.localeCompare(b.skill);
  });
}

/**
 * Builds the recent conversation transcript between the protagonist and recruiter(s)
 * so Option B (conversation with the user/protagonist) feeds into both competency verification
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
 * - Option B: Candidate Resume + Protagonist Conversation History + 12-Category Requirement-Weighted Overlap + Background Checks
 * - Option A: Decision Model (`score` + `noul`) when activated, fed by Resume, Job, Categorized Competencies, and Conversation
 */
export async function analyzeJob(params: {
  job: JobItem;
  resumeText: string;
  interactionData: InteractionData | null;
  recruiterCharacter?: Character | null;
  recruiterTimelineId?: number;
  recordRecruiterVerdict?: boolean;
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

  const jobFullText = `${job.title}\n${job.organization}\n${job.description}\n${job.organizationInfo || ''}`;
  const candidateEvidenceText = `${resumeText || ''}\n${protagonistTextCombined || ''}`.trim();
  const candidateLower = candidateEvidenceText.toLowerCase();

  const jobExtracted = extractCompetenciesFromText(jobFullText);
  const candidateExtracted = extractCompetenciesFromText(candidateEvidenceText);

  const alreadyDetectedLower = new Set(jobExtracted.allLabels.map(s => s.toLowerCase()));
  const dynamicTerms = extractDynamicDomainTermsFromJob(
    `${job.description}\n${job.organizationInfo || ''}`,
    alreadyDetectedLower,
  );

  const requiredByCategory = cloneCategorizedCompetencies(jobExtracted.byCategory);
  if (requiredByCategory.technical.length < 4 && dynamicTerms.length > 0) {
    const needed = Math.min(dynamicTerms.length, 4 - requiredByCategory.technical.length);
    const newItems: CompetencyItem[] = dynamicTerms.slice(0, needed).map(term => ({
      label: term,
      requirement: 'required' as RequirementLevel,
    }));
    requiredByCategory.technical.push(...newItems);
  }

  const candidateLookupSets = {} as Record<CompetencyCategory, Set<string>>;
  for (const cat of COMPETENCY_CATEGORY_ORDER) {
    candidateLookupSets[cat] = new Set(candidateExtracted.byCategory[cat].map(i => i.label));
  }

  const matchedCompetencies = createEmptyCategorizedCompetencies();
  const missingCompetencies = createEmptyCategorizedCompetencies();

  let weightedMatchedSum = 0;
  let activeCategoryWeightSum = 0;

  for (const cat of COMPETENCY_CATEGORY_ORDER) {
    const reqList = requiredByCategory[cat];
    if (reqList.length === 0) continue;

    let catMatchedWeight = 0;
    let catTotalWeight = 0;

    for (const item of reqList) {
      const itemWeight =
        item.requirement === 'preferred' || item.requirement === 'optional' ? 0.4 : 1.0;
      catTotalWeight += itemWeight;

      const isMatched =
        candidateLookupSets[cat].has(item.label) ||
        (candidateLower.length > 0 && candidateLower.includes(item.label.toLowerCase()));

      if (isMatched) {
        matchedCompetencies[cat].push(item);
        catMatchedWeight += itemWeight;
      } else {
        missingCompetencies[cat].push(item);
      }
    }

    const catRatio = catTotalWeight > 0 ? catMatchedWeight / catTotalWeight : 0;
    const catWeight = COMPETENCY_CATEGORY_META[cat].weight;
    weightedMatchedSum += catRatio * catWeight;
    activeCategoryWeightSum += catWeight;
  }

  const finalMatchedCompetencies =
    activeCategoryWeightSum > 0
      ? matchedCompetencies
      : hasAnyCategorizedCompetencies(job.matchedCompetencies)
        ? cloneCategorizedCompetencies(job.matchedCompetencies)
        : matchedCompetencies;

  const finalMissingCompetencies =
    activeCategoryWeightSum > 0
      ? missingCompetencies
      : hasAnyCategorizedCompetencies(job.missingCompetencies)
        ? cloneCategorizedCompetencies(job.missingCompetencies)
        : missingCompetencies;

  const totalReqCount =
    countCategorizedCompetencies(finalMatchedCompetencies) +
    countCategorizedCompetencies(finalMissingCompetencies);

  const normalizedWeightedRatio =
    activeCategoryWeightSum > 0
      ? weightedMatchedSum / activeCategoryWeightSum
      : candidateEvidenceText
        ? 0.5
        : 0;

  const conversationEngagementBonus =
    protagonistTextCombined.trim().length > 0
      ? Math.min(0.12, Math.floor(protagonistTextCombined.trim().split(/\s+/).length / 40) * 0.03)
      : 0;

  let computedScore = Math.round(
    Math.min(100, (normalizedWeightedRatio + conversationEngagementBonus) * 100),
  );
  let recommendedByModel: boolean | undefined = job.isAiRecommended;

  const inferredChecks = inferBackgroundChecksFromText(jobFullText, job.backgroundChecks);

  if (getDecisionModelEngine().isReady() && !signal?.aborted) {
    try {
      const fullCompLine = formatCompensationAndWorkBadge(
        job.compensationAmount,
        job.compensationCurrency,
        job.workAmount,
        job.workMetric,
      );
      const matchedFlat = flattenCategorizedLabels(finalMatchedCompetencies);
      const missingFlat = flattenCategorizedLabels(finalMissingCompetencies);

      const statePayload = [
        `Job Role: ${job.title} at ${job.organization} (${job.location} • ${job.workArrangement} • ${job.tenureType} • ${job.scheduleType} • Seniority: ${job.seniorityLevel} • Experience: ${job.experienceYears} Years ${job.experienceMonths} Months)`,
        fullCompLine ? `Compensation: ${fullCompLine}` : '',
        `Job Description: ${job.description}`,
        job.organizationInfo ? `Organization Info: ${job.organizationInfo}` : '',
        matchedFlat.length > 0 ? `Detected Overlapping Competencies: ${matchedFlat.join(', ')}` : '',
        missingFlat.length > 0 ? `Detected Missing Competencies: ${missingFlat.join(', ')}` : '',
        resumeText.trim()
          ? `Candidate Equipped Resume:\n${resumeText.slice(0, 2500)}`
          : 'Candidate Equipped Resume: None provided yet.',
        transcript
          ? `Protagonist & Recruiter Conversation / Interview History:\n${transcript}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const dmResponse = await getDecisionModelEngine().decide({
        state: statePayload,
        signal,
        questions: {
          fitScore: {
            type: 'score',
            instructions:
              'Evaluate how well the candidate (Protagonist) fits this job role based on their equipped resume, categorized technical/tool/soft/methodology competencies, AND their demonstrated knowledge in the conversation history.',
            criteria: [
              { label: '0', description: 'Unqualified or no relevant competencies/conversation evidence' },
              { label: '1', description: 'Weak fit with major technical and domain skill gaps' },
              { label: '2', description: 'Moderate fit with transferable skills or partial experience' },
              { label: '3', description: 'Strong fit matching core requirements and solid interview/conversation performance' },
              { label: '4', description: 'Exceptional match across hard skills, tools, soft skills, and conversation demonstration' },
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
          computedScore =
            totalReqCount > 0
              ? Math.round(dmPercent * 0.7 + computedScore * 0.3)
              : dmPercent;
        }
        const recAns = dmResponse.answers.recommendRole;
        if (recAns?.type === 'noul' && Number.isFinite(recAns.noul)) {
          recommendedByModel = recAns.noul >= 0.6;
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      console.warn('[jobBrowserLogic] Decision Model job evaluation failed, using weighted competency score:', err);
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
    matchedCompetencies: finalMatchedCompetencies,
    missingCompetencies: finalMissingCompetencies,
    analyzedAt: now,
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
    applyOptions: job.applyOptions ? job.applyOptions.map(opt => ({ ...opt })) : undefined,
    matchedCompetencies: job.matchedCompetencies
      ? cloneCategorizedCompetencies(job.matchedCompetencies)
      : undefined,
    missingCompetencies: job.missingCompetencies
      ? cloneCategorizedCompetencies(job.missingCompetencies)
      : undefined,
    characterVerdicts: job.characterVerdicts ? { ...job.characterVerdicts } : undefined,
  }));

  return {
    campaignTitle: 'OPERATION: MULTI-WORLD RECRUITMENT',
    lastSearchQuery: '',
    lastSearchLocation: '',
    lastSearchCountry: '',
    lastSearchRadiusKm: null,
    lastSearchProvider: 'auto',
    workArrangementFilter: 'all',
    tenureFilter: 'all',
    scheduleFilter: 'all',
    seniorityFilter: 'all',
    experienceYearsFilter: null,
    experienceMonthsFilter: null,
    activeResumeFileIndex: null,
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
    return {
      ...parsed,
      lastSearchRadiusKm: normalizeRadiusKm(parsed.lastSearchRadiusKm),
      lastSearchProvider: parsed.lastSearchProvider || 'auto',
    };
  } catch (error) {
    console.debug('[jobBrowserLogic] Using the fallback in loadPersistedJobCampaign() after an error:', error);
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
      lastSearchRadiusKm: normalizeRadiusKm(campaign.lastSearchRadiusKm),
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

export async function readEquippedResumeText(
  interactionData: InteractionData | null,
  activeResumeFileIndex: string | null,
): Promise<string> {
  const candidates = findCandidateResumeFiles(interactionData);
  if (candidates.length === 0) return '';

  const target =
    (activeResumeFileIndex
      ? candidates.find(f => f.fileIndex === activeResumeFileIndex)
      : undefined) ??
    candidates.find(f => /resume|cv/i.test(f.path)) ??
    candidates[0];

  if (!target) return '';
  const raw = await readFileContentSafe(target);
  if (!raw) return '';
  return extractReadableTextFromStoredResume(raw, target.path, target.mimeType);
}

const TIMEZONE_COUNTRY_FALLBACK_RULES: ReadonlyArray<{
  pattern: RegExp;
  location: string;
  countryCode: string;
}> = [
  { pattern: /^Asia\/(?:Kuala_Lumpur|Kuching)$/i, location: 'Malaysia', countryCode: 'my' },
  { pattern: /^Asia\/Singapore$/i, location: 'Singapore', countryCode: 'sg' },
  { pattern: /^Asia\/Tokyo$/i, location: 'Tokyo, Japan', countryCode: 'jp' },
  { pattern: /^Asia\/Seoul$/i, location: 'Seoul, South Korea', countryCode: 'kr' },
  { pattern: /^Asia\/(?:Jakarta|Pontianak|Makassar|Jayapura)$/i, location: 'Indonesia', countryCode: 'id' },
  { pattern: /^Asia\/Manila$/i, location: 'Manila, Philippines', countryCode: 'ph' },
  { pattern: /^Asia\/Bangkok$/i, location: 'Bangkok, Thailand', countryCode: 'th' },
  { pattern: /^Asia\/(?:Ho_Chi_Minh|Saigon|Hanoi)$/i, location: 'Vietnam', countryCode: 'vn' },
  { pattern: /^Asia\/Taipei$/i, location: 'Taipei, Taiwan', countryCode: 'tw' },
  { pattern: /^Asia\/Hong_Kong$/i, location: 'Hong Kong', countryCode: 'hk' },
  { pattern: /^Asia\/(?:Kolkata|Calcutta)$/i, location: 'India', countryCode: 'in' },
  { pattern: /^Asia\/Dubai$/i, location: 'Dubai, United Arab Emirates', countryCode: 'ae' },
  { pattern: /^Europe\/London$/i, location: 'United Kingdom', countryCode: 'gb' },
  { pattern: /^Europe\/Berlin$/i, location: 'Germany', countryCode: 'de' },
  { pattern: /^Europe\/Amsterdam$/i, location: 'Netherlands', countryCode: 'nl' },
  { pattern: /^Europe\/Paris$/i, location: 'France', countryCode: 'fr' },
  { pattern: /^Europe\/Zurich$/i, location: 'Switzerland', countryCode: 'ch' },
  { pattern: /^Europe\/Dublin$/i, location: 'Ireland', countryCode: 'ie' },
  { pattern: /^Europe\/Stockholm$/i, location: 'Sweden', countryCode: 'se' },
  { pattern: /^Europe\/Warsaw$/i, location: 'Poland', countryCode: 'pl' },
  { pattern: /^Europe\/Madrid$/i, location: 'Spain', countryCode: 'es' },
  { pattern: /^Europe\/Rome$/i, location: 'Italy', countryCode: 'it' },
  { pattern: /^Australia\//i, location: 'Australia', countryCode: 'au' },
  { pattern: /^Pacific\/Auckland$/i, location: 'New Zealand', countryCode: 'nz' },
  { pattern: /^America\/(?:Toronto|Vancouver|Montreal|Edmonton|Winnipeg|Halifax|St_Johns)$/i, location: 'Canada', countryCode: 'ca' },
  { pattern: /^America\/(?:Mexico_City|Monterrey|Tijuana|Cancun)$/i, location: 'Mexico', countryCode: 'mx' },
  { pattern: /^America\/(?:Sao_Paulo|Manaus|Fortaleza|Recife)$/i, location: 'Brazil', countryCode: 'br' },
  { pattern: /^(?:America\/(?:New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Indiana|Boise)|Pacific\/Honolulu)/i, location: 'United States', countryCode: 'us' },
];

/**
 * Resolves the user's real-world location and ISO country code strictly via `LocationEngine.ts`
 * (`getLocation` GPS coordinates + `getTimeDataFromCoordinates` Luxon timezone resolution).
 */
export async function resolveScoutLocationFromEngine(signal?: AbortSignal): Promise<{
  location: string;
  countryCode: string;
}> {
  const coords = await getLocation();
  if (signal?.aborted) {
    return { location: '', countryCode: '' };
  }

  const timeData = getTimeDataFromCoordinates(coords?.latitude, coords?.longitude);
  const zoneName = timeData.luxonTimestamp.zoneName || '';

  if (coords) {
    const geoAbort = new AbortController();
    const timeoutId = setTimeout(() => geoAbort.abort(), 2500);
    const onParentAbort = () => geoAbort.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const geoUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        coords.latitude,
      )}&longitude=${encodeURIComponent(coords.longitude)}&localityLanguage=en`;
      const resp = await fetch(geoUrl, { signal: geoAbort.signal });
      if (resp.ok) {
        const geo = await resp.json();
        const iso = typeof geo?.countryCode === 'string' ? geo.countryCode.trim().toLowerCase() : '';
        const city = typeof geo?.city === 'string' && geo.city.trim()
          ? geo.city.trim()
          : typeof geo?.locality === 'string'
            ? geo.locality.trim()
            : '';
        const subdivision =
          typeof geo?.principalSubdivision === 'string' ? geo.principalSubdivision.trim() : '';
        const countryName =
          typeof geo?.countryName === 'string'
            ? geo.countryName.replace(/\s*\(the\)\s*$/i, '').trim()
            : '';

        const seenParts = new Set<string>();
        const locParts: string[] = [];
        for (const part of [city, subdivision, countryName]) {
          if (!part) continue;
          const lower = part.toLowerCase();
          if (seenParts.has(lower)) continue;
          seenParts.add(lower);
          locParts.push(part);
        }

        if (locParts.length > 0 || /^[a-z]{2}$/.test(iso)) {
          return {
            location: locParts.join(', '),
            countryCode: /^[a-z]{2}$/.test(iso) ? iso : resolveSearchCountryIso(locParts.join(', '), '') || '',
          };
        }
      }
    } catch (error) {
      // Offline or reverse-geocode timed out; fall back to LocationEngine timezone below
      console.debug('[jobBrowserLogic] Reverse geocoding failed, using the fallback location:', error);
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  for (const tzRule of TIMEZONE_COUNTRY_FALLBACK_RULES) {
    if (tzRule.pattern.test(zoneName)) {
      return {
        location: tzRule.location,
        countryCode: tzRule.countryCode,
      };
    }
  }

  if (zoneName.includes('/')) {
    const cityFromZone = zoneName.split('/').pop()?.replace(/_/g, ' ').trim() || '';
    const inferredIso = resolveSearchCountryIso(cityFromZone, '') || '';
    if (cityFromZone) {
      return { location: cityFromZone, countryCode: inferredIso };
    }
  }

  return { location: '', countryCode: '' };
}

const TARGET_ROLE_HEADLINE_REGEX =
  /\b((?:(?:Senior|Junior|Lead|Principal|Staff|Associate|Full[- ]Stack|Front[- ]End|Back[- ]End|Machine Learning|Deep Learning|Artificial Intelligence|AI|ML|Data|Cloud|DevOps|Site Reliability|SRE|Platform|Systems|Security|Cybersecurity|Embedded|Firmware|Mobile|iOS|Android|Web|Game|Gameplay|Roblox|Graphics|Engine|Robotics|Computer Vision|NLP|QA|Test|Automation|Solutions|Enterprise|Software|Product|Technical|UI\/UX|UX|UI)\s+){1,3}(?:Engineer|Developer|Scientist|Architect|Designer|Analyst|Researcher|Programmer|Specialist|Consultant|Manager|Administrator|Producer))\b/i;

function extractTargetRoleFromCandidateText(text: string): string | null {
  if (!text || !text.trim()) return null;
  const topSlice = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .slice(0, 35)
    .join('\n');

  const match = topSlice.match(TARGET_ROLE_HEADLINE_REGEX) || text.match(TARGET_ROLE_HEADLINE_REGEX);
  if (!match?.[1]) return null;
  return match[1].replace(/\s{2,}/g, ' ').trim();
}

export interface InstantScoutDerivedParams {
  query: string;
  location: string;
  countryCode: string;
  radiusKm: number | null;
  workArrangementFilter: 'all' | WorkArrangement;
  tenureFilter: 'all' | JobTenureType;
  scheduleFilter: 'all' | JobScheduleType;
  seniorityFilter: 'all' | JobSeniorityLevel;
}

/**
 * Derives zero-config Instant Scout parameters from:
 * 1. Top search bar (`filterQuery`) if typed by the user (including inline `km` radius), OR equipped resume + protagonist chat + fallback
 * 2. Real-world location & ISO country code via `LocationEngine.ts`
 * 3. Persisted `lastSearchRadiusKm` when no inline `km` override is typed
 */
export async function deriveInstantScoutParams(params: {
  filterQuery: string;
  resumeText: string;
  interactionData: InteractionData | null;
  protagonistCharacter?: Character | null;
  recruiterCharacter?: Character | null;
  recruiterTimelineId?: number;
  campaign?: PersistedJobCampaignData | null;
  signal?: AbortSignal;
}): Promise<InstantScoutDerivedParams> {
  const {
    filterQuery,
    resumeText,
    interactionData,
    protagonistCharacter,
    recruiterCharacter,
    recruiterTimelineId,
    campaign,
    signal,
  } = params;

  const engineGeo = await resolveScoutLocationFromEngine(signal);
  const trimmedFilter = filterQuery.trim();
  const persistedRadiusKm = normalizeRadiusKm(campaign?.lastSearchRadiusKm);

  if (trimmedFilter) {
    const { radiusKm: inlineRadiusKm, cleanedQuery } =
      extractRadiusKmFromQueryText(trimmedFilter);
    const effectiveFilterText = cleanedQuery || trimmedFilter;

    let explicitIso = '';
    let explicitLocation = '';
    for (const rule of LOCATION_COUNTRY_ISO_RULES) {
      const m = effectiveFilterText.match(rule.pattern);
      if (m) {
        explicitIso = rule.iso;
        explicitLocation = m[0].trim();
        break;
      }
    }

    const workArrangementFilter: 'all' | WorkArrangement = WORK_ARRANGEMENT_PATTERNS.remote.test(effectiveFilterText)
      ? 'remote'
      : WORK_ARRANGEMENT_PATTERNS.hybrid.test(effectiveFilterText)
        ? 'hybrid'
        : 'all';

    return {
      query: effectiveFilterText,
      location: explicitLocation || engineGeo.location,
      countryCode: explicitIso || engineGeo.countryCode,
      radiusKm: inlineRadiusKm ?? persistedRadiusKm,
      workArrangementFilter,
      tenureFilter: JOB_TENURE_CONTRACT_PATTERN.test(effectiveFilterText) ? 'contract' : 'all',
      scheduleFilter: JOB_SCHEDULE_PART_TIME_PATTERN.test(effectiveFilterText) ? 'part-time' : 'all',
      seniorityFilter: JOB_SENIORITY_PATTERNS.senior.test(effectiveFilterText)
        ? 'senior'
        : JOB_SENIORITY_PATTERNS.junior.test(effectiveFilterText)
          ? 'junior'
          : 'all',
    };
  }

  const { protagonistTextCombined } = buildJobEvaluationConversationContext(
    interactionData,
    recruiterCharacter,
    recruiterTimelineId,
  );

  const combinedEvidence = [
    resumeText,
    protagonistTextCombined,
    protagonistCharacter?.description || '',
  ]
    .filter(Boolean)
    .join('\n');

  let derivedQuery =
    extractTargetRoleFromCandidateText(resumeText) ||
    extractTargetRoleFromCandidateText(protagonistTextCombined);

  if (!derivedQuery && combinedEvidence.trim()) {
    const extracted = extractCompetenciesFromText(combinedEvidence);
    const coreSkills = [
      ...extracted.byCategory.technical.map(i => i.label),
      ...extracted.byCategory.tool.map(i => i.label),
    ].slice(0, 2);
    if (coreSkills.length > 0) {
      derivedQuery = `${coreSkills.join(' ')} Engineer`;
    }
  }

  if (!derivedQuery) {
    derivedQuery =
      campaign?.lastSearchQuery?.trim() ||
      extractTargetRoleFromCandidateText(protagonistCharacter?.description || '') ||
      'Software Engineer';
  }

  return {
    query: derivedQuery,
    location: engineGeo.location || campaign?.lastSearchLocation || '',
    countryCode: engineGeo.countryCode || campaign?.lastSearchCountry || '',
    radiusKm: persistedRadiusKm,
    workArrangementFilter: 'all',
    tenureFilter: 'all',
    scheduleFilter: 'all',
    seniorityFilter: 'all',
  };
}