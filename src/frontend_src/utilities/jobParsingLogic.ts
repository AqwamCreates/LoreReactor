// src/frontend_src/utilities/jobParsingLogic.ts

import {
    type BackgroundCheckCategory,
    BACKGROUND_CHECK_DEFINITIONS,
    LOCATION_ARRANGEMENT_STRIP_PATTERN,
    WORK_ARRANGEMENT_PATTERNS,
    JOB_TENURE_CONTRACT_PATTERN,
    JOB_SCHEDULE_PART_TIME_PATTERN,
    JOB_SENIORITY_PATTERNS,
    WORK_EXPERIENCE_DURATION_PATTERNS,
    WORK_METRIC_EXACT_RULES,
    COMPENSATION_PARSING_PATTERNS,
} from '../dictionaries/jobParsingPatterns';
import type {
    tristateInteger,
    JobApiSource,
    JobItem,
    JobBackgroundChecks,
    WorkArrangement,
    JobTenureType,
    JobScheduleType,
    JobSeniorityLevel,
} from '../types';
import { createDefaultBackgroundChecks } from '../demo/jobDemoData';

/**
 * Normalizes a candidate search radius value in kilometers (`km`).
 * Returns `null` when unset or invalid, or a non-negative rounded integer in `km`.
 */
export function normalizeRadiusKm(rawRadiusKm?: unknown): number | null {
  if (rawRadiusKm === null || rawRadiusKm === undefined || rawRadiusKm === '') {
    return null;
  }
  const parsed =
    typeof rawRadiusKm === 'number'
      ? rawRadiusKm
      : typeof rawRadiusKm === 'string'
        ? Number.parseFloat(rawRadiusKm.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

/**
 * Formats a kilometer radius badge label (`"0 km"`, `"25 km"`), or `null` when unset.
 */
export function formatRadiusKmBadge(radiusKm?: number | null): string | null {
  const normalized = normalizeRadiusKm(radiusKm);
  if (normalized === null) return null;
  return `${normalized} km`;
}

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
  } catch (error) {
    console.debug('[jobParsingLogic] Using the fallback in sanitizeExternalJobUrl() after an error:', error);
    return undefined;
  }
}

export function formatScoutedJobsApiResultSummary(
  provider: JobApiSource,
  jobs: JobItem[],
  radiusKm?: number | null,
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
  const radiusBadge = formatRadiusKmBadge(radiusKm);
  const radiusHeaderSuffix = radiusBadge ? ` (Radius: ${radiusBadge})` : '';
  return `[${provider} Job Board Results${radiusHeaderSuffix} — ${jobs.length} New Listing(s) Added to ${JOB_CAMPAIGN_STORAGE_PATH}]\n${lines.join('\n')}`;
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
  return 'on-site';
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
  if (/^(?:annual|annually|yearly|yr|yrs|year|years)$/.test(lower)) return 'year';
  if (/^(?:monthly|mo|mos|month|months)$/.test(lower)) return 'month';
  if (/^(?:weekly|wk|wks|week|weeks)$/.test(lower)) return 'week';
  if (/^(?:daily|day|days)$/.test(lower)) return 'day';
  if (/^(?:hourly|hr|hrs|hour|hours)$/.test(lower)) return 'hour';
  if (/^(?:km|kms|kilometer|kilometers|kilometre|kilometres)$/.test(lower)) return 'km';

  for (const rule of WORK_METRIC_EXACT_RULES) {
    if (rule.pattern.test(lower)) return rule.normalized;
  }
  return cleaned
    .replace(/\byrs?\b/gi, 'year')
    .replace(/\bmos?\b/gi, 'month')
    .replace(/\bwks?\b/gi, 'week')
    .replace(/\bhrs?\b/gi, 'hour')
    .replace(/\b(?:kms?|kilomet(?:er|re)s?)\b/gi, 'km');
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

  let compPart = rawSalaryText
    .trim()
    .replace(/\/(?:hr|hrs|hour|hours|yr|yrs|year|years|mo|mos|month|months|wk|wks|week|weeks|day|days)\s*([-–—])/gi, ' $1');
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

export function getJobFingerprint(job: Pick<JobItem, 'title' | 'organization' | 'location'>): string {
  return `${job.title.toLowerCase().trim()}|${job.organization.toLowerCase().trim()}|${job.location.toLowerCase().trim()}`;
}

export const JOB_CAMPAIGN_STORAGE_PATH = 'lorereactor/job_campaign.json';

export const LOCATION_COUNTRY_ISO_RULES: ReadonlyArray<{ pattern: RegExp; iso: string; defaultLocation: string }> = [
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

export function resolveSearchCountryIso(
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
