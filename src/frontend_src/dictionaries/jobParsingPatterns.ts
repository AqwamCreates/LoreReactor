// src/frontend_src/dictionaries/jobParsingPatterns.ts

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
            /(?:^|[^A-Za-z0-9_])ts\/sci(?=$|[^A-Za-z0-9_])/i,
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

export const INTERVIEW_FOCUS_MODES = [
    {
        id: 'overlap',
        icon: '⚡',
        label: 'Top Overlapping Competencies',
        desc: 'Drills you on the strongest overlapping technical, tool, and domain skills between your resume and analyzed jobs.',
    },
    {
        id: 'job_specific',
        icon: '🎯',
        label: 'Selected Job Deep-Dive',
        desc: 'Role-specific technical, architecture, soft-skill, and organization fit questions for the selected job.',
    },
    {
        id: 'gap_defense',
        icon: '🛡️',
        label: 'Missing Competency / Gap Defense',
        desc: 'Practices how to pivot and defend missing job requirements using your transferable projects.',
    },
    {
        id: 'behavioral_star',
        icon: '🌟',
        label: 'Behavioral, Soft Skills & Architecture (STAR)',
        desc: 'Grills your past engineering decisions, leadership, communication, and trade-offs under pressure.',
    },
] as const;

export type InterviewFocusModeId = (typeof INTERVIEW_FOCUS_MODES)[number]['id'];

export const LOCATION_ARRANGEMENT_STRIP_PATTERN =
    /\b(remote|anywhere|work from home|wfh|hybrid|on[- ]?site)\b/gi;

export const WORK_ARRANGEMENT_PATTERNS = {
    hybrid: /\bhybrid\b/i,
    remote: /\b(remote|work from home|wfh|distributed|telecommut(?:e|ing))\b/i,
} as const;

export const JOB_TENURE_CONTRACT_PATTERN =
    /\b(contract|contractor|temp(?:orary)?|freelance|fixed[- ]term|commission|bounty|seasonal)\b/i;

export const JOB_SCHEDULE_PART_TIME_PATTERN =
    /\b(part[- ]time|parttime|flexible hours|fractional|casual)\b/i;

export const JOB_SENIORITY_PATTERNS = {
    senior: /\b(senior|sr\.?|lead|principal|staff|distinguished|architect|head|director|chief|vp|president|fellow|veteran|master|elite)\b/i,
    junior: /\b(junior|jr\.?|entry[- ]level|graduate|intern(?:ship)?|trainee|apprentice|fresher|rookie|novice|associate)\b/i,
} as const;

export const WORK_EXPERIENCE_DURATION_PATTERNS = {
    yearsAndMonths: /\b(\d{1,2})\s*(?:\+|plus)?\s*years?\s*(?:and|,|\s)\s*(\d{1,2})\s*months?\b/i,
    yearsRangeOrPlus:
        /\b(\d{1,2})(?:\s*[-–—to]+\s*\d{1,2})?\s*(?:\+|plus)?\s*years?(?:\s+of)?(?:\s+(?:work|professional|relevant|industry|hands[- ]on|practical))?\s+experience\b/i,
    minimumYears: /\bminimum(?:\s+of)?\s+(\d{1,2})\s*(?:\+|plus)?\s*years?\b/i,
    monthsOnly:
        /\b(\d{1,2})\s*(?:\+|plus)?\s*months?(?:\s+of)?(?:\s+(?:work|professional|relevant|industry|practical))?\s+experience\b/i,
} as const;

export const WORK_METRIC_EXACT_RULES: ReadonlyArray<{ pattern: RegExp; normalized: string }> = [
    { pattern: /^(yr|yrs|year|years|annum|annual|annually)$/i, normalized: 'year' },
    { pattern: /^(mo|mos|month|months|monthly)$/i, normalized: 'month' },
    { pattern: /^(wk|wks|week|weeks|weekly)$/i, normalized: 'week' },
    { pattern: /^(day|days|daily)$/i, normalized: 'day' },
    { pattern: /^(hr|hrs|hour|hours|hourly)$/i, normalized: 'hour' },
];

export const COMPENSATION_PARSING_PATTERNS = {
    unitSplit:
        /^(.+?)\s*(?:\/|\bper\s+|\ba\s+|\ban\s+)(?:(\d+(?:\.\d+)?)\s+)?(year|yr|month|mo|week|wk|day|hour|hr|quest|task|object|person|bounty|commission|contract|mission|project|anomaly|target|unit|shift|session|delivery|operation)s?$/i,
    leadingCurrency:
        /^([A-Za-z]{2,10}|\$|€|£|¥|₩|₹|₽|₺|₫|฿|₴|₦|₱)\s*([0-9][0-9,.\s–—\-KkMmBb+]*)$/,
    trailingCurrency:
        /^([0-9][0-9,.\s–—\-KkMmBb+]*?)\s+([A-Za-z$€£¥₩₹][A-Za-z0-9\s\-']*)$/,
} as const;