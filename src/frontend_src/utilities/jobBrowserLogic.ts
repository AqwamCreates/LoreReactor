// src/frontend_src/utilities/jobBrowserLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
  ApplicationProgrammingInterface,
  ApplicationProgrammingInterfaceKeyContainer,
  ApplicationProgrammingInterfaceMessage,
  ApplicationProgrammingInterfaceOrganization,
  Character,
  InteractionData,
  TextMessage,
  tristateInteger,
} from '../types';
import { localURL } from '../../configurations';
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
import {
  getLocation,
  getTimeDataFromCoordinates,
} from '../services/LocationEngine';
import { useChatStore } from '../hooks/useChatStore';
import { getLocalMessageHistory } from './timelineLogic';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from './promptLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { DEMO_JOBS } from '../dictionaries/jobDemoData';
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
  BACKGROUND_CHECK_DEFINITIONS,
  COMPENSATION_PARSING_PATTERNS,
  JOB_SCHEDULE_PART_TIME_PATTERN,
  JOB_SENIORITY_PATTERNS,
  JOB_TENURE_CONTRACT_PATTERN,
  LOCATION_ARRANGEMENT_STRIP_PATTERN,
  WORK_ARRANGEMENT_PATTERNS,
  WORK_EXPERIENCE_DURATION_PATTERNS,
  WORK_METRIC_EXACT_RULES,
  type BackgroundCheckCategory,
} from '../dictionaries/jobParsingPatterns';

export { extractCompetenciesFromText, type ExtractedCompetencyProfile };

export type JobTab = 'scouted' | 'suggested' | 'applied';
export type WorkArrangement = 'remote' | 'hybrid' | 'onsite';
export type JobTenureType = 'permanent' | 'contract';
export type JobScheduleType = 'full-time' | 'part-time';
export type JobSeniorityLevel = 'junior' | 'mid' | 'senior';
export type JobSearchProvider = 'auto' | 'JSearch' | 'Google Jobs';

export type JobBackgroundChecks = Record<BackgroundCheckCategory, tristateInteger>;

export interface JobApplyOption {
  label: string;
  url: string;
  isDirect?: boolean;
}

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

/**
 * Validates and normalizes an external http(s) URL.
 */
export function sanitizeExternalJobUrl(rawUrl?: unknown): string | undefined {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return undefined;
  const trimmed = rawUrl.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : '';
  if (!withProtocol) return undefined;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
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
  } catch {
    // Local backend unavailable; fall through to standard browser tab open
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
  if (source === 'Google Jobs') {
    return { organization: 'SerpApi', api: 'Google Jobs' };
  }
  return { organization: 'OpenWeb Ninja', api: 'JSearch' };
}

export function createJobApiMessage(params: {
  character: Character;
  timelineId?: number;
  organization: ApplicationProgrammingInterfaceOrganization;
  api: ApplicationProgrammingInterface;
  query: string;
  text?: string;
  timestamp?: number;
}): ApplicationProgrammingInterfaceMessage {
  const now = params.timestamp ?? Date.now();
  return {
    id: `api-${now}-${uuidv4().slice(0, 8)}`,
    messageType: 'applicationProgrammingInterface',
    applicationProgrammingInterfaceOrganization: params.organization,
    applicationProgrammingInterface: params.api,
    character: params.character,
    ...(params.timelineId !== undefined ? { timelineId: params.timelineId } : {}),
    query: params.query,
    ...(params.text !== undefined ? { text: params.text } : {}),
    currentTools: {},
    firstCreatedTimestamp: now,
    lastUpdatedTimestamp: now,
  };
}

export function formatScoutedJobsApiResultSummary(
  provider: 'JSearch' | 'Google Jobs',
  jobs: JobItem[],
): string {
  const lines = jobs.slice(0, 12).map((job, idx) => {
    const comp = formatCompensationAndWorkBadge(
      job.compensationAmount,
      job.compensationCurrency,
      job.workAmount,
      job.workMetric,
    );
    const expParts: string[] = [];
    if (job.experienceYears > 0) expParts.push(`${job.experienceYears}y`);
    if (job.experienceMonths > 0) expParts.push(`${job.experienceMonths}m`);
    const expStr = expParts.length > 0 ? expParts.join(' ') : '0y';
    return `${idx + 1}. [${job.id}] ${job.title} @ ${job.organization} (${job.location} • ${job.workArrangement} • ${job.tenureType} • ${job.scheduleType} • ${job.seniorityLevel} • ${expStr} exp${comp ? ` • ${comp}` : ''})`;
  });
  const extraCount = jobs.length - lines.length;
  if (extraCount > 0) {
    lines.push(`...and ${extraCount} additional job listing(s) saved in ${JOB_CAMPAIGN_STORAGE_PATH}.`);
  }
  return `[${provider} Job Board Results — ${jobs.length} New Listing(s) Added to ${JOB_CAMPAIGN_STORAGE_PATH}]\n${lines.join('\n')}`;
}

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

export function normalizeJobLocation(
  rawLocation?: string | null,
  fallbackSearchLocation?: string | null,
): string {
  const cleanCandidate = (val?: string | null): string => {
    if (!val) return '';
    return val
      .replace(LOCATION_ARRANGEMENT_STRIP_PATTERN, '')
      .replace(/^[,\s•\-–—()]+|[,\s•\-–—()]+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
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
  if (WORK_ARRANGEMENT_PATTERNS.hybrid.test(combined)) {
    return 'hybrid';
  }
  if (
    params.isRemoteFlag === true ||
    WORK_ARRANGEMENT_PATTERNS.remote.test(
      `${params.title || ''} ${params.location || ''} ${params.scheduleHint || ''}`,
    )
  ) {
    return 'remote';
  }
  return 'onsite';
}

export function inferJobTenureType(rawText: string): JobTenureType {
  return JOB_TENURE_CONTRACT_PATTERN.test(rawText) ? 'contract' : 'permanent';
}

export function inferJobScheduleType(rawText: string): JobScheduleType {
  return JOB_SCHEDULE_PART_TIME_PATTERN.test(rawText) ? 'part-time' : 'full-time';
}

export function inferJobSeniorityLevel(rawText: string): JobSeniorityLevel {
  if (JOB_SENIORITY_PATTERNS.senior.test(rawText)) return 'senior';
  if (JOB_SENIORITY_PATTERNS.junior.test(rawText)) return 'junior';
  return 'mid';
}

export function inferWorkExperienceDuration(rawText: string): {
  years: number;
  months: number;
} {
  if (!rawText || !rawText.trim()) return { years: 0, months: 0 };
  const yearsAndMonthsMatch = rawText.match(WORK_EXPERIENCE_DURATION_PATTERNS.yearsAndMonths);
  if (yearsAndMonthsMatch) {
    const parsedYears = Number.parseInt(yearsAndMonthsMatch[1], 10) || 0;
    const parsedMonths = Number.parseInt(yearsAndMonthsMatch[2], 10) || 0;
    return {
      years: parsedYears + Math.floor(parsedMonths / 12),
      months: parsedMonths % 12,
    };
  }
  const yearsRangeOrPlusMatch =
    rawText.match(WORK_EXPERIENCE_DURATION_PATTERNS.yearsRangeOrPlus) ||
    rawText.match(WORK_EXPERIENCE_DURATION_PATTERNS.minimumYears);
  if (yearsRangeOrPlusMatch) {
    return { years: Number.parseInt(yearsRangeOrPlusMatch[1], 10) || 0, months: 0 };
  }
  const monthsOnlyMatch = rawText.match(WORK_EXPERIENCE_DURATION_PATTERNS.monthsOnly);
  if (monthsOnlyMatch) {
    const totalMonths = Number.parseInt(monthsOnlyMatch[1], 10) || 0;
    return { years: Math.floor(totalMonths / 12), months: totalMonths % 12 };
  }
  return { years: 0, months: 0 };
}

export function normalizeWorkMetric(rawMetric?: string | null): string | undefined {
  if (!rawMetric || !rawMetric.trim()) return undefined;
  const cleaned = rawMetric
    .trim()
    .replace(/^[/•\-–—]+\s*/, '')
    .replace(/^(?:per|a|an)\s+/i, '')
    .trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  for (const rule of WORK_METRIC_EXACT_RULES) {
    if (rule.pattern.test(lower)) return rule.normalized;
  }
  return cleaned
    .replace(/\byrs?\b/gi, 'year')
    .replace(/\bmos?\b/gi, 'month')
    .replace(/\bwks?\b/gi, 'week')
    .replace(/\bhrs?\b/gi, 'hour');
}

export function formatCompensationAndWorkBadge(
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
    const splitMatch = compPart.match(COMPENSATION_PARSING_PATTERNS.unitSplit);
    if (splitMatch) {
      compPart = splitMatch[1].trim();
      parsedWorkAmount = splitMatch[2]?.trim() || '1';
      parsedWorkMetric = normalizeWorkMetric(splitMatch[3]);
    }
  }
  let compensationAmount: string | undefined;
  let compensationCurrency: string | undefined;
  const leadingCurrencyMatch = compPart.match(COMPENSATION_PARSING_PATTERNS.leadingCurrency);
  const trailingCurrencyMatch = !leadingCurrencyMatch
    ? compPart.match(COMPENSATION_PARSING_PATTERNS.trailingCurrency)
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
  applyOptions?: JobApplyOption[];
  organizationUrl?: string;
  googleJobsUrl?: string;
  description: string;
  organizationInfo?: string;
  source: 'JSearch' | 'Google Jobs' | 'Manual' | 'Demo';
  status: JobTab;
  backgroundChecks: JobBackgroundChecks;
  isUnlocked?: boolean;
  isAiRecommended?: boolean;
  characterVerdicts?: Record<string, string>;
  matchScore?: number;
  matchedCompetencies?: CategorizedCompetencies;
  missingCompetencies?: CategorizedCompetencies;
  analyzedAt?: number;
  mockInterviewCleared?: boolean;
  mockQuestionsPracticed?: number;
  firstCreatedTimestamp: number;
  lastUpdatedTimestamp: number;
}

export function getJobFingerprint(job: Pick<JobItem, 'title' | 'organization' | 'location'>): string {
  return `${job.title.toLowerCase().trim()}|${job.organization.toLowerCase().trim()}|${job.location.toLowerCase().trim()}`;
}

export interface PersistedJobCampaignData {
  campaignTitle: string;
  lastSearchQuery: string;
  lastSearchLocation: string;
  lastSearchCountry: string;
  lastSearchProvider: JobSearchProvider;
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
  matchedCompetencies: CategorizedCompetencies;
  missingCompetencies: CategorizedCompetencies;
  allMatchedLabels: string[];
  allMissingLabels: string[];
  allMatchedItems: CompetencyItem[];
  allMissingItems: CompetencyItem[];
  isLowMatch: boolean;
  isLockedJob: boolean;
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

export const JOB_CAMPAIGN_STORAGE_PATH = '.lorereactor/job_campaign.json';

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
    return withBreaks.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function extractTextFromZipDocumentBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return '';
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
        if (compressionMethod === 0) xmlBytes = slice;
        else if (compressionMethod === 8) xmlBytes = await inflateRawBytes(slice, 'deflate-raw');
        if (xmlBytes && xmlBytes.length > 0) {
          const parsed = parseXmlTextFromWordDocument(decoder.decode(xmlBytes));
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
    const strMatches = match[1].match(/\((?:\\.|[^\\()])*\)/g);
    if (strMatches) {
      const line = strMatches.map(s => decodePdfLiteralString(s.slice(1, -1))).join('');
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

async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  const latin1Decoder = new TextDecoder('latin1');
  const rawPdf = latin1Decoder.decode(bytes);
  const collectedChunks: string[] = [...extractTextTokensFromPdfOperatorBlock(rawPdf)];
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
      const tokens = extractTextTokensFromPdfOperatorBlock(latin1Decoder.decode(inflated));
      if (tokens.length > 0) collectedChunks.push(tokens.join(' '));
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
    return stripRtfFormatting(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
  }
  const decodedUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const printable = decodedUtf8.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || [];
  return printable.join('\n').trim();
}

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
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (
    lowerName.endsWith('.docx') ||
    lowerName.endsWith('.odt') ||
    mime.includes('officedocument.wordprocessingml') ||
    mime.includes('opendocument.text')
  ) {
    const extracted = await extractTextFromZipDocumentBytes(bytes);
    if (extracted.trim()) return { storedPayload: extracted, readableText: extracted };
  }
  if (lowerName.endsWith('.pdf') || mime === 'application/pdf') {
    const extracted = await extractTextFromPdfBytes(bytes);
    if (extracted.trim()) return { storedPayload: extracted, readableText: extracted };
  }
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const printable = (decoded.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || []).join('\n').trim();
  const fallbackText = printable || `[Uploaded Document: ${fileName} (${Math.round(file.size / 1024)} KB)]`;
  return { storedPayload: fallbackText, readableText: fallbackText };
}

export function computeJobMatch(
  job: JobItem,
  lockThresholdPercent = 50,
): ComputedJobMatch {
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
  const isLowMatch = isAnalyzed && matchScore !== null && matchScore < lockThresholdPercent;
  const isLockedJob = isLowMatch && !job.isUnlocked && job.status !== 'applied';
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
    isLowMatch,
    isLockedJob,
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
  lockThresholdPercent: number;
  signal?: AbortSignal;
}): Promise<JobItem> {
  const {
    job,
    resumeText,
    interactionData,
    recruiterCharacter,
    recruiterTimelineId,
    recordRecruiterVerdict = false,
    lockThresholdPercent,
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

  if (isDecisionSystemActive() && !signal?.aborted) {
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

      const dmResponse = await runJobDecisionRequest({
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
    isUnlocked: job.isUnlocked || computedScore >= lockThresholdPercent,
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
    lastSearchProvider: 'auto',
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

const BACKEND_CLOUD_PROXY_URL = `${localURL}/api/cloud/proxy`;

const LOCATION_COUNTRY_ISO_RULES: ReadonlyArray<{ pattern: RegExp; iso: string; defaultLocation: string }> = [
  { pattern: /\b(?:malaysia|kuala lumpur|selangor|penang|johor|cyberjaya|putrajaya|seri kembangan|petaling jaya|sarawak|sabah)\b/i, iso: 'my', defaultLocation: 'Malaysia' },
  { pattern: /\bsingapore\b/i, iso: 'sg', defaultLocation: 'Singapore' },
  { pattern: /\b(?:united kingdom|england|scotland|wales|london|\buk\b)\b/i, iso: 'gb', defaultLocation: 'United Kingdom' },
  { pattern: /\b(?:united states|usa|\bu\.s\.a?\b)\b/i, iso: 'us', defaultLocation: 'United States' },
  { pattern: /\b(?:canada|toronto|vancouver|montreal)\b/i, iso: 'ca', defaultLocation: 'Canada' },
  { pattern: /\b(?:australia|sydney|melbourne|brisbane)\b/i, iso: 'au', defaultLocation: 'Australia' },
  { pattern: /\b(?:new zealand|auckland|wellington)\b/i, iso: 'nz', defaultLocation: 'New Zealand' },
  { pattern: /\b(?:germany|deutschland|berlin|munich|frankfurt)\b/i, iso: 'de', defaultLocation: 'Germany' },
  { pattern: /\b(?:france|paris)\b/i, iso: 'fr', defaultLocation: 'France' },
  { pattern: /\b(?:netherlands|amsterdam|rotterdam)\b/i, iso: 'nl', defaultLocation: 'Netherlands' },
  { pattern: /\b(?:switzerland|zurich|geneva)\b/i, iso: 'ch', defaultLocation: 'Switzerland' },
  { pattern: /\b(?:ireland|dublin)\b/i, iso: 'ie', defaultLocation: 'Ireland' },
  { pattern: /\b(?:spain|madrid|barcelona)\b/i, iso: 'es', defaultLocation: 'Spain' },
  { pattern: /\b(?:italy|milan|rome)\b/i, iso: 'it', defaultLocation: 'Italy' },
  { pattern: /\b(?:poland|warsaw|krakow)\b/i, iso: 'pl', defaultLocation: 'Poland' },
  { pattern: /\b(?:sweden|stockholm)\b/i, iso: 'se', defaultLocation: 'Sweden' },
  { pattern: /\b(?:japan|tokyo|osaka)\b/i, iso: 'jp', defaultLocation: 'Japan' },
  { pattern: /\b(?:south korea|korea|seoul)\b/i, iso: 'kr', defaultLocation: 'South Korea' },
  { pattern: /\b(?:india|bengaluru|bangalore|mumbai|hyderabad|pune)\b/i, iso: 'in', defaultLocation: 'India' },
  { pattern: /\b(?:indonesia|jakarta)\b/i, iso: 'id', defaultLocation: 'Indonesia' },
  { pattern: /\b(?:philippines|manila)\b/i, iso: 'ph', defaultLocation: 'Philippines' },
  { pattern: /\b(?:thailand|bangkok)\b/i, iso: 'th', defaultLocation: 'Thailand' },
  { pattern: /\b(?:vietnam|ho chi minh|hanoi)\b/i, iso: 'vn', defaultLocation: 'Vietnam' },
  { pattern: /\b(?:taiwan|taipei)\b/i, iso: 'tw', defaultLocation: 'Taiwan' },
  { pattern: /\b(?:hong kong)\b/i, iso: 'hk', defaultLocation: 'Hong Kong' },
  { pattern: /\b(?:united arab emirates|\buae\b|dubai|abu dhabi)\b/i, iso: 'ae', defaultLocation: 'United Arab Emirates' },
  { pattern: /\b(?:brazil|brasil|são paulo|sao paulo)\b/i, iso: 'br', defaultLocation: 'Brazil' },
  { pattern: /\b(?:mexico|mexico city)\b/i, iso: 'mx', defaultLocation: 'Mexico' },
];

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

function resolveSearchCountryIso(
  locationText: string,
  explicitCountryCode: string,
): string | undefined {
  const trimmedCode = explicitCountryCode.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(trimmedCode)) return trimmedCode;
  if (!locationText) return undefined;
  for (const rule of LOCATION_COUNTRY_ISO_RULES) {
    if (rule.pattern.test(locationText)) return rule.iso;
  }
  return undefined;
}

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
    } catch {
      // Offline or reverse-geocode timed out; fall back to LocationEngine timezone below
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
  workArrangementFilter: 'all' | WorkArrangement;
  tenureFilter: 'all' | JobTenureType;
  scheduleFilter: 'all' | JobScheduleType;
  seniorityFilter: 'all' | JobSeniorityLevel;
}

/**
 * Derives zero-config Instant Scout parameters from:
 * 1. Top search bar (`filterQuery`) if typed by the user, OR equipped resume + protagonist chat + fallback
 * 2. Real-world location & ISO country code via `LocationEngine.ts`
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

  if (trimmedFilter) {
    let explicitIso = '';
    let explicitLocation = '';
    for (const rule of LOCATION_COUNTRY_ISO_RULES) {
      const m = trimmedFilter.match(rule.pattern);
      if (m) {
        explicitIso = rule.iso;
        explicitLocation = m[0].trim();
        break;
      }
    }
    const workArrangementFilter: 'all' | WorkArrangement = WORK_ARRANGEMENT_PATTERNS.remote.test(trimmedFilter)
      ? 'remote'
      : WORK_ARRANGEMENT_PATTERNS.hybrid.test(trimmedFilter)
        ? 'hybrid'
        : 'all';

    return {
      query: trimmedFilter,
      location: explicitLocation || engineGeo.location,
      countryCode: explicitIso || engineGeo.countryCode,
      workArrangementFilter,
      tenureFilter: JOB_TENURE_CONTRACT_PATTERN.test(trimmedFilter) ? 'contract' : 'all',
      scheduleFilter: JOB_SCHEDULE_PART_TIME_PATTERN.test(trimmedFilter) ? 'part-time' : 'all',
      seniorityFilter: JOB_SENIORITY_PATTERNS.senior.test(trimmedFilter)
        ? 'senior'
        : JOB_SENIORITY_PATTERNS.junior.test(trimmedFilter)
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

  let derivedQuery = extractTargetRoleFromCandidateText(resumeText) ||
    extractTargetRoleFromCandidateText(protagonistTextCombined);

  if (!derivedQuery && combinedEvidence.trim()) {
    const extracted = extractCompetenciesFromText(combinedEvidence);
    const coreSkills = [
      ...extracted.byCategory.technical.map(i => i.label),
      ...extracted.byCategory.tools.map(i => i.label),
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
    workArrangementFilter: 'all',
    tenureFilter: 'all',
    scheduleFilter: 'all',
    seniorityFilter: 'all',
  };
}

async function fetchJsonViaCloudProxy(
  targetUrl: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<any> {
  const resp = await fetch(BACKEND_CLOUD_PROXY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetUrl,
      method: 'GET',
      headers,
    }),
    signal,
  });
  const rawText = await resp.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    // Non-JSON upstream error body
  }
  if (!resp.ok) {
    const detail =
      data?.error?.message ||
      data?.error ||
      data?.message ||
      data?.details ||
      `HTTP ${resp.status}`;
    const err = new Error(String(detail)) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return data;
}

export async function searchJobsFromApis(params: {
  query: string;
  location: string;
  countryCode: string;
  workArrangementFilter: 'all' | WorkArrangement;
  tenureFilter: 'all' | JobTenureType;
  scheduleFilter: 'all' | JobScheduleType;
  seniorityFilter: 'all' | JobSeniorityLevel;
  experienceYearsFilter: number | null;
  experienceMonthsFilter: number | null;
  provider: JobSearchProvider;
  apiKeyContainer: ApplicationProgrammingInterfaceKeyContainer | null;
  signal?: AbortSignal;
}): Promise<{
  jobs: JobItem[];
  usedProviders: string[];
  warnings: string[];
  providerQueries: Partial<Record<'JSearch' | 'Google Jobs', string>>;
}> {
  const {
    query,
    location,
    countryCode,
    workArrangementFilter,
    tenureFilter,
    scheduleFilter,
    seniorityFilter,
    experienceYearsFilter,
    experienceMonthsFilter,
    provider,
    apiKeyContainer,
    signal,
  } = params;

  const jsearchKeys = apiKeyContainer
    ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'OpenWeb Ninja', 'JSearch')
    : [];
  const serpApiKeys = apiKeyContainer
    ? getApplicationProgrammingInterfaceKeys(apiKeyContainer, 'SerpApi', 'Google Jobs')
    : [];

  const results: JobItem[] = [];
  const seenJobFingerprints = new Set<string>();
  const usedProviders: string[] = [];
  const warnings: string[] = [];
  const providerQueries: Partial<Record<'JSearch' | 'Google Jobs', string>> = {};
  const now = Date.now();

  const pushDeduplicated = (job: JobItem) => {
    const fp = getJobFingerprint(job);
    if (seenJobFingerprints.has(fp)) return;
    seenJobFingerprints.add(fp);
    results.push(job);
  };

  const tryJSearch =
    (provider === 'auto' || provider === 'JSearch') && jsearchKeys.length > 0;
  const trySerpApi =
    (provider === 'auto' || provider === 'Google Jobs') && serpApiKeys.length > 0;

  if (!tryJSearch && !trySerpApi) {
    warnings.push(
      'No OpenWeb Ninja (JSearch) or SerpApi (Google Jobs) key found in the active API Key Container.',
    );
    return { jobs: [], usedProviders: [], warnings, providerQueries };
  }

  const queryModifiers: string[] = [];
  if (seniorityFilter === 'junior') queryModifiers.push('junior');
  else if (seniorityFilter === 'mid') queryModifiers.push('mid-level');
  else if (seniorityFilter === 'senior') queryModifiers.push('senior');
  if (workArrangementFilter === 'hybrid') queryModifiers.push('hybrid');
  else if (workArrangementFilter === 'onsite') queryModifiers.push('on-site');
  if (tenureFilter === 'contract') queryModifiers.push('contract');
  if (scheduleFilter === 'part-time') queryModifiers.push('part-time');

  const augmentedQuery = [query.trim(), ...queryModifiers].filter(Boolean).join(' ');
  const cleanSearchLocation = location.trim();
  const resolvedCountryIso = resolveSearchCountryIso(cleanSearchLocation, countryCode);
  const totalFilterMonths =
    experienceYearsFilter !== null || experienceMonthsFilter !== null
      ? (experienceYearsFilter ?? 0) * 12 + (experienceMonthsFilter ?? 0)
      : null;

  if (!augmentedQuery && !cleanSearchLocation) {
    warnings.push('Please enter a target role/stack or location to search.');
    return { jobs: [], usedProviders: [], warnings, providerQueries };
  }

  // 1. OpenWeb Ninja JSearch API (/search-v2 via backend proxy)
  if (tryJSearch) {
    let jsearchSucceeded = false;
    let lastJSearchError = '';
    for (const jsearchKey of jsearchKeys) {
      try {
        const fullQuery = cleanSearchLocation
          ? `${augmentedQuery || 'Jobs'} in ${cleanSearchLocation}`
          : augmentedQuery;
        const url = new URL('https://api.openwebninja.com/jsearch/search-v2');
        url.searchParams.set('query', fullQuery);
        url.searchParams.set('num_pages', '1');
        if (resolvedCountryIso) {
          url.searchParams.set('country', resolvedCountryIso);
        }
        if (workArrangementFilter === 'remote') {
          url.searchParams.set('work_from_home', 'true');
        }
        const empTypes: string[] = [];
        if (tenureFilter === 'contract') empTypes.push('CONTRACTOR');
        if (scheduleFilter === 'full-time') empTypes.push('FULLTIME');
        else if (scheduleFilter === 'part-time') empTypes.push('PARTTIME');
        if (empTypes.length > 0) {
          url.searchParams.set('employment_types', empTypes.join(','));
        }
        if (totalFilterMonths !== null) {
          url.searchParams.set(
            'job_requirements',
            totalFilterMonths === 0
              ? 'no_experience'
              : totalFilterMonths < 36
                ? 'under_3_years_experience'
                : 'more_than_3_years_experience',
          );
        }

        const sanitizedJSearchQuery = url.searchParams.toString();

        const data = await fetchJsonViaCloudProxy(
          url.toString(),
          {
            'x-api-key': jsearchKey.trim(),
            Accept: 'application/json',
          },
          signal,
        );

        if (data?.status && data.status !== 'OK') {
          throw new Error(data?.error?.message || data?.message || `Status ${data.status}`);
        }

        const rawList = Array.isArray(data?.data) ? data.data : [];
        usedProviders.push('JSearch');
        providerQueries.JSearch = sanitizedJSearchQuery;
        jsearchSucceeded = true;

        for (const item of rawList) {
          const salaryMin = item.job_min_salary;
          const salaryMax = item.job_max_salary;
          const salaryCurrency = item.job_salary_currency
            ? String(item.job_salary_currency)
            : undefined;
          const salaryPeriod = item.job_salary_period
            ? String(item.job_salary_period)
            : undefined;
          const compensationAmount =
            salaryMin != null && salaryMax != null
              ? `${Number(salaryMin).toLocaleString()} – ${Number(salaryMax).toLocaleString()}`
              : salaryMin != null
                ? `${Number(salaryMin).toLocaleString()}`
                : salaryMax != null
                  ? `Up to ${Number(salaryMax).toLocaleString()}`
                  : undefined;
          const compensationCurrency = compensationAmount
            ? salaryCurrency || 'USD'
            : undefined;
          const workMetric = normalizeWorkMetric(salaryPeriod);
          const workAmount = workMetric ? '1' : undefined;

          const titleStr = String(item.job_title || 'Software Engineer');
          const employerStr = String(item.employer_name || 'Confidential Organization');
          const rawGeoParts =
            (item.job_location ? String(item.job_location).trim() : '') ||
            [item.job_city, item.job_state, item.job_country]
              .map(p => (p ? String(p).trim() : ''))
              .filter(Boolean)
              .join(', ');
          const locStr = normalizeJobLocation(rawGeoParts, cleanSearchLocation);
          const descStr = String(item.job_description || 'No description provided.');
          const rawEmpType = [
            item.job_employment_type,
            ...(Array.isArray(item.job_employment_types) ? item.job_employment_types : []),
          ]
            .filter(Boolean)
            .join(' ');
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
          const seniorityLevel = inferJobSeniorityLevel(`${titleStr} ${descStr}`);
          const inferredDuration = inferWorkExperienceDuration(descStr);

          const organizationUrl = sanitizeExternalJobUrl(item.employer_website);
          const googleJobsUrl = sanitizeExternalJobUrl(item.job_google_link);
          const primaryApplyUrl = sanitizeExternalJobUrl(item.job_apply_link);

          const seenOptionUrls = new Set<string>();
          const applyOptions: JobApplyOption[] = [];

          if (primaryApplyUrl) {
            seenOptionUrls.add(primaryApplyUrl);
            applyOptions.push({
              label: item.job_publisher ? String(item.job_publisher) : 'Apply Portal',
              url: primaryApplyUrl,
              isDirect: Boolean(item.job_apply_is_direct),
            });
          }

          if (Array.isArray(item.apply_options)) {
            for (const opt of item.apply_options) {
              const optUrl = sanitizeExternalJobUrl(opt?.apply_link);
              if (!optUrl || seenOptionUrls.has(optUrl)) continue;
              seenOptionUrls.add(optUrl);
              applyOptions.push({
                label: opt?.publisher ? String(opt.publisher) : 'Job Portal',
                url: optUrl,
                isDirect: Boolean(opt?.is_direct),
              });
            }
          }

          const fallbackSearchUrl =
            'https://www.google.com/search?q=' +
            encodeURIComponent(`${titleStr} ${employerStr} careers`);
          const resolvedApplyUrl =
            primaryApplyUrl ||
            applyOptions[0]?.url ||
            googleJobsUrl ||
            fallbackSearchUrl;

          pushDeduplicated({
            id: `jsearch-${item.job_id || uuidv4()}`,
            title: titleStr,
            organization: employerStr,
            location: locStr,
            workArrangement,
            tenureType,
            scheduleType,
            seniorityLevel,
            experienceYears: inferredDuration.years,
            experienceMonths: inferredDuration.months,
            compensationAmount,
            compensationCurrency,
            workAmount,
            workMetric,
            postedAt: String(item.job_posted_at || 'Recently'),
            applyUrl: resolvedApplyUrl,
            ...(applyOptions.length > 0 ? { applyOptions } : {}),
            ...(organizationUrl ? { organizationUrl } : {}),
            ...(googleJobsUrl ? { googleJobsUrl } : {}),
            description: descStr,
            organizationInfo: item.employer_company_type
              ? `Organization Type: ${item.employer_company_type}${organizationUrl ? ` • Website: ${organizationUrl}` : ''}`
              : organizationUrl
                ? `Website: ${organizationUrl}`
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
        if (signal?.aborted || (err as Error)?.name === 'AbortError') throw err;
        lastJSearchError = (err as Error).message;
      }
    }
    if (!jsearchSucceeded && lastJSearchError) {
      warnings.push(`JSearch failed: ${lastJSearchError}`);
    }
  }

  // 2. SerpApi Google Jobs (via backend proxy)
  if (trySerpApi) {
    let serpSucceeded = false;
    let lastSerpError = '';

    const buildSerpUrlAndCleanQuery = (
      serpApiKey: string,
      useExplicitLocationParam: boolean,
    ): { fullUrl: string; cleanQuery: string } => {
      const url = new URL('https://serpapi.com/search.json');
      url.searchParams.set('engine', 'google_jobs');
      const qParts = [
        augmentedQuery || 'Jobs',
        workArrangementFilter === 'remote' ? 'remote' : '',
        !useExplicitLocationParam && cleanSearchLocation ? cleanSearchLocation : '',
      ].filter(Boolean);
      url.searchParams.set('q', qParts.join(' '));
      if (useExplicitLocationParam && cleanSearchLocation) {
        url.searchParams.set('location', cleanSearchLocation);
      }
      if (resolvedCountryIso) {
        url.searchParams.set('gl', resolvedCountryIso);
      }
      url.searchParams.set('hl', 'en');
      const cleanQuery = url.searchParams.toString();
      url.searchParams.set('api_key', serpApiKey.trim());
      return { fullUrl: url.toString(), cleanQuery };
    };

    for (const serpApiKey of serpApiKeys) {
      try {
        let data: any;
        const primaryReq = buildSerpUrlAndCleanQuery(serpApiKey, Boolean(cleanSearchLocation));
        let activeCleanQuery = primaryReq.cleanQuery;
        try {
          data = await fetchJsonViaCloudProxy(
            primaryReq.fullUrl,
            { Accept: 'application/json' },
            signal,
          );
          if (
            cleanSearchLocation &&
            data?.error &&
            /location|unsupported/i.test(String(data.error))
          ) {
            const fallbackReq = buildSerpUrlAndCleanQuery(serpApiKey, false);
            activeCleanQuery = fallbackReq.cleanQuery;
            data = await fetchJsonViaCloudProxy(
              fallbackReq.fullUrl,
              { Accept: 'application/json' },
              signal,
            );
          }
        } catch (locErr: any) {
          if (
            cleanSearchLocation &&
            (locErr?.status === 400 || /location|unsupported/i.test(String(locErr?.message || '')))
          ) {
            const fallbackReq = buildSerpUrlAndCleanQuery(serpApiKey, false);
            activeCleanQuery = fallbackReq.cleanQuery;
            data = await fetchJsonViaCloudProxy(
              fallbackReq.fullUrl,
              { Accept: 'application/json' },
              signal,
            );
          } else {
            throw locErr;
          }
        }

        if (data?.error && !Array.isArray(data?.jobs_results)) {
          if (/hasn't returned any results/i.test(String(data.error))) {
            usedProviders.push('Google Jobs');
            providerQueries['Google Jobs'] = activeCleanQuery;
            serpSucceeded = true;
            break;
          }
          throw new Error(String(data.error));
        }

        const rawJobs = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
        usedProviders.push('Google Jobs');
        providerQueries['Google Jobs'] = activeCleanQuery;
        serpSucceeded = true;

        for (const item of rawJobs) {
          const titleStr = String(item.title || 'Engineer');
          const companyStr = String(item.company_name || 'Organization');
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
          const seniorityLevel = inferJobSeniorityLevel(`${titleStr} ${descStr}`);
          const inferredDuration = inferWorkExperienceDuration(descStr);
          const rawSalaryField = item.detected_extensions?.salary
            ? String(item.detected_extensions.salary)
            : undefined;
          const {
            compensationAmount,
            compensationCurrency,
            workAmount,
            workMetric,
          } = parseCompensationAndWorkDetails(rawSalaryField);

          const googleJobsUrl = sanitizeExternalJobUrl(item.share_link);
          const seenOptionUrls = new Set<string>();
          const applyOptions: JobApplyOption[] = [];

          if (Array.isArray(item.apply_options)) {
            for (const opt of item.apply_options) {
              const optUrl = sanitizeExternalJobUrl(opt?.link);
              if (!optUrl || seenOptionUrls.has(optUrl)) continue;
              seenOptionUrls.add(optUrl);
              applyOptions.push({
                label: opt?.title ? String(opt.title).replace(/^Apply on\s+/i, '').trim() : 'Job Portal',
                url: optUrl,
              });
            }
          }

          const fallbackSearchUrl =
            'https://www.google.com/search?q=' +
            encodeURIComponent(`${titleStr} ${companyStr} careers`);
          const resolvedApplyUrl =
            applyOptions[0]?.url ||
            googleJobsUrl ||
            fallbackSearchUrl;

          pushDeduplicated({
            id: `serp-${item.job_id || uuidv4()}`,
            title: titleStr,
            organization: companyStr,
            location: locStr,
            workArrangement,
            tenureType,
            scheduleType,
            seniorityLevel,
            experienceYears: inferredDuration.years,
            experienceMonths: inferredDuration.months,
            compensationAmount,
            compensationCurrency,
            workAmount,
            workMetric,
            postedAt: String(item.detected_extensions?.posted_at || 'Recently'),
            applyUrl: resolvedApplyUrl,
            ...(applyOptions.length > 0 ? { applyOptions } : {}),
            ...(googleJobsUrl ? { googleJobsUrl } : {}),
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
        if (signal?.aborted || (err as Error)?.name === 'AbortError') throw err;
        lastSerpError = (err as Error).message;
      }
    }
    if (!serpSucceeded && lastSerpError) {
      warnings.push(`SerpApi failed: ${lastSerpError}`);
    }
  }

  return { jobs: results, usedProviders, warnings, providerQueries };
}