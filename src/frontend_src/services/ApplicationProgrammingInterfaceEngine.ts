// src/frontend_src/services/ApplicationProgrammingInterfaceEngine.ts

import { v4 as uuidv4 } from 'uuid';
import { localURL } from '../../configurations';
import type {
    ApplicationProgrammingInterface,
    ApplicationProgrammingInterfaceKeyContainer,
    ApplicationProgrammingInterfaceMessage,
    ApplicationProgrammingInterfaceOrganization,
    JobApiSource,
    JobApplyOption,
    JobItem,
    JobScheduleType,
    JobSearchProvider,
    JobSeniorityLevel,
    JobTenureType,
    WorkArrangement,
} from '../types';
import { getApplicationProgrammingInterfaceKeys } from '../utilities/applicationProgrammingInterfaceKeyContainerLogic';
import {
    getJobFingerprint,
    normalizeRadiusKm,
    resolveSearchCountryIso,
    normalizeWorkMetric,
    normalizeJobLocation,
    inferWorkArrangement,
    inferJobTenureType,
    inferJobScheduleType,
    inferJobSeniorityLevel,
    inferWorkExperienceDuration,
    sanitizeExternalJobUrl,
    inferBackgroundChecksFromText,
    formatScoutedJobsApiResultSummary,
    parseCompensationAndWorkDetails,
} from '../utilities/jobParsingLogic';
import { asError } from '../../shared/errorLogic';

const BACKEND_CLOUD_PROXY_URL = `${localURL}/api/cloud/proxy`;
const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000;
const JOB_SEARCH_CACHE_TTL_MS = 2 * 60 * 1000;

const KM_PER_UPSTREAM_UNIT = 1.609344;
const LINKEDIN_UPSTREAM_DISTANCE_BUCKETS = [0, 5, 10, 25, 50, 100] as const;
const INDEED_UPSTREAM_RADIUS_BUCKETS = [0, 5, 10, 15, 25, 35, 50, 100] as const;
const GLASSDOOR_UPSTREAM_RADIUS_BUCKETS = [0, 5, 10, 15, 25, 50, 100] as const;

function snapRadiusKmToUpstreamBucket(
    radiusKm: number,
    allowedBuckets: readonly number[],
): number {
    if (!Number.isFinite(radiusKm) || radiusKm <= 0) {
        return allowedBuckets.includes(0) ? 0 : allowedBuckets[0];
    }
    const converted = radiusKm / KM_PER_UPSTREAM_UNIT;
    const nonZeroBuckets = allowedBuckets.filter(b => b > 0);
    const candidates = nonZeroBuckets.length > 0 ? nonZeroBuckets : allowedBuckets;

    let best = candidates[0];
    let bestDiff = Math.abs(best - converted);
    for (let i = 1; i < candidates.length; i++) {
        const candidate = candidates[i];
        const diff = Math.abs(candidate - converted);
        if (diff < bestDiff || (Math.abs(diff - bestDiff) < 0.25 && candidate > best)) {
            best = candidate;
            bestDiff = diff;
        }
    }
    return best;
}

const WMO_WEATHER_DESCRIPTIONS: Readonly<Record<number, string>> = {
    0: 'clear sky',
    1: 'mainly clear',
    2: 'partly cloudy',
    3: 'overcast',
    45: 'fog',
    48: 'depositing rime fog',
    51: 'light drizzle',
    53: 'moderate drizzle',
    55: 'dense drizzle',
    56: 'light freezing drizzle',
    57: 'dense freezing drizzle',
    61: 'slight rain',
    63: 'moderate rain',
    65: 'heavy rain',
    66: 'light freezing rain',
    67: 'heavy freezing rain',
    71: 'slight snow fall',
    73: 'moderate snow fall',
    75: 'heavy snow fall',
    77: 'snow grains',
    80: 'slight rain showers',
    81: 'moderate rain showers',
    82: 'violent rain showers',
    85: 'slight snow showers',
    86: 'heavy snow showers',
    95: 'thunderstorm',
    96: 'thunderstorm with slight hail',
    99: 'thunderstorm with heavy hail',
};

function degreesToCompass(degrees: number): string {
    const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const index = Math.round(degrees / 45) % 8;
    return directions[index];
}

export interface WeatherForecastParams {
    latitude: number;
    longitude: number;
}

export interface JobSearchParams {
    query: string;
    location?: string;
    countryCode?: string;
    radiusKm?: number | null;
    workArrangementFilter?: 'all' | WorkArrangement;
    tenureFilter?: 'all' | JobTenureType;
    scheduleFilter?: 'all' | JobScheduleType;
    seniorityFilter?: 'all' | JobSeniorityLevel;
    experienceYearsFilter?: number | null;
    experienceMonthsFilter?: number | null;
}

export interface ApplicationProgrammingInterfaceRequest<TParams = unknown> {
    organization: ApplicationProgrammingInterfaceOrganization;
    api: ApplicationProgrammingInterface;
    query?: string;
    params?: TParams;
    signal?: AbortSignal;
    bypassCache?: boolean;
}

export interface ApplicationProgrammingInterfaceResult<TData = unknown> {
    success: boolean;
    organization: ApplicationProgrammingInterfaceOrganization;
    api: ApplicationProgrammingInterface;
    sanitizedQuery: string;
    text: string;
    data?: TData;
    warnings: string[];
    error?: string;
}

export interface MultiProviderJobSearchOptions extends JobSearchParams {
    provider?: JobSearchProvider;
    signal?: AbortSignal;
    bypassCache?: boolean;
}

export interface MultiProviderJobSearchResult {
    jobs: JobItem[];
    usedProviders: JobApiSource[];
    warnings: string[];
    providerQueries: Partial<Record<JobApiSource, string>>;
}

interface CacheEntry<T = unknown> {
    expiresAt: number;
    result: ApplicationProgrammingInterfaceResult<T>;
}

// Declared through a method so a handler with narrower params or data still fits the registry.
type ProviderHandler<TParams = unknown, TData = unknown> = {
    handle(
        req: ApplicationProgrammingInterfaceRequest<TParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<TData>>;
}['handle'];

interface OpenMeteoResponse {
    current?: {
        weather_code?: number;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        wind_direction_10m?: number;
        cloud_cover?: number;
        rain?: number;
        showers?: number;
        snowfall?: number;
    };
}

/** One job from SerpApi or JSearch. The providers overlap, and any field may be missing. */
interface UpstreamJob {
    apply_link?: string;
    company_link?: string;
    company_name?: string;
    date?: string;
    description?: string;
    employer_company_type?: string;
    employer_name?: string;
    employer_website?: string;
    job_apply_link?: string;
    job_city?: string;
    job_country?: string;
    job_description?: string;
    job_employment_type?: string;
    job_google_link?: string;
    job_id?: string;
    job_location?: string;
    job_posted_at?: string;
    job_publisher?: string;
    job_salary_currency?: string;
    job_salary_period?: string;
    job_state?: string;
    job_title?: string;
    link?: string;
    location?: string;
    posted_at?: string;
    posted_date?: string;
    share_link?: string;
    snippet?: string;
    status?: string;
    title?: string;
    via?: string;
    base_salary?: string | number;
    job_apply_is_direct?: boolean;
    job_is_remote?: boolean;
    easy_apply?: boolean;
    job_min_salary?: number | string;
    job_max_salary?: number | string;
    rating?: number | string;
    reviews?: number | string;
    job_employment_types?: string[];
    job_types?: string[];
    benefits?: string[];
    skills?: string[];
    salary?: string | { text?: string; type?: string; period?: string; min?: number | string; max?: number | string; currency?: string };
    detected_extensions?: { schedule_type?: string; work_from_home?: boolean; salary?: string; posted_at?: string };
    apply_options?: Array<{ publisher?: string; title?: string; link?: string; apply_link?: string; is_direct?: boolean } | null>;
    jobs?: UpstreamJob[];
}

interface UpstreamJobResponse {
    status?: string;
    message?: string;
    error?: string | { message?: string };
    data?: UpstreamJob[];
    jobs_results?: UpstreamJob[];
}

type ProviderParams<A extends ApplicationProgrammingInterface> =
    A extends 'Weather Forecast' ? WeatherForecastParams : JobSearchParams;

type ProviderHandlerRegistry = Record<
    ApplicationProgrammingInterfaceOrganization,
    { [A in ApplicationProgrammingInterface]?: ProviderHandler<ProviderParams<A>> }
>;

type ProviderCacheRegistry = Partial<
    Record<
        ApplicationProgrammingInterfaceOrganization,
        Partial<Record<ApplicationProgrammingInterface, Record<string, CacheEntry>>>
    >
>;

function sanitizeQueryParameters(rawQuery: string): string {
    if (!rawQuery) return '';
    try {
        const params = new URLSearchParams(rawQuery);
        params.delete('api_key');
        params.delete('apikey');
        params.delete('key');
        params.delete('token');
        return params.toString();
    } catch (error) {
        console.debug('[ApplicationProgrammingInterfaceEngine] Using the fallback in sanitizeQueryParameters() after an error:', error);
        return rawQuery.replace(/(?:api_key|apikey|key|token)=[^&\s]+/gi, '[REDACTED]');
    }
}

class ApplicationProgrammingInterfaceEngine {
    private keyContainer: ApplicationProgrammingInterfaceKeyContainer | null = null;
    private inFlightControllers = new Set<AbortController>();
    private cache: ProviderCacheRegistry = {};
    private handlers: ProviderHandlerRegistry;

    constructor() {
        this.handlers = {
            'Open-Meteo': {
                'Weather Forecast': (req, keys, signal) =>
                    this.handleWeatherForecast(req, keys, signal),
            },
            'OpenWeb Ninja': {
                JSearch: (req, keys, signal) =>
                    this.handleJSearch(req, keys, signal),
            },
            SerpApi: {
                'Google Jobs': (req, keys, signal) =>
                    this.handleGoogleJobs(req, keys, signal),
                'LinkedIn Jobs': (req, keys, signal) =>
                    this.handleLinkedInJobs(req, keys, signal),
                'Indeed Jobs': (req, keys, signal) =>
                    this.handleIndeedJobs(req, keys, signal),
                'Glassdoor Jobs': (req, keys, signal) =>
                    this.handleGlassdoorJobs(req, keys, signal),
            },
        };
    }

    public setContext(container: ApplicationProgrammingInterfaceKeyContainer | null): void {
        this.keyContainer = container;
    }

    public getContext(): ApplicationProgrammingInterfaceKeyContainer | null {
        return this.keyContainer;
    }

    public clearCache(): void {
        this.cache = {};
    }

    public abortAllInFlight(): void {
        for (const ctrl of this.inFlightControllers) {
            ctrl.abort();
        }
        this.inFlightControllers.clear();
    }

    public getKeys(
        organization: ApplicationProgrammingInterfaceOrganization,
        api: ApplicationProgrammingInterface,
    ): string[] {
        if (!this.keyContainer) return [];
        return getApplicationProgrammingInterfaceKeys(this.keyContainer, organization, api)
            .map(k => k.trim())
            .filter(Boolean);
    }

    private createTrackedSignal(externalSignal?: AbortSignal): {
        controller: AbortController;
        cleanup: () => void;
    } {
        const controller = new AbortController();
        this.inFlightControllers.add(controller);

        const onExternalAbort = () => controller.abort();
        if (externalSignal) {
            if (externalSignal.aborted) {
                controller.abort();
            } else {
                externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }
        }

        const cleanup = () => {
            this.inFlightControllers.delete(controller);
            externalSignal?.removeEventListener('abort', onExternalAbort);
        };

        return { controller, cleanup };
    }

    private getCached<T>(
        organization: ApplicationProgrammingInterfaceOrganization,
        api: ApplicationProgrammingInterface,
        queryKey: string,
    ): ApplicationProgrammingInterfaceResult<T> | null {
        const apiCache = this.cache[organization]?.[api];
        const entry = apiCache?.[queryKey];
        if (!entry) return null;
        if (Date.now() > entry.expiresAt) {
            delete apiCache[queryKey];
            return null;
        }
        return entry.result as ApplicationProgrammingInterfaceResult<T>;
    }

    private setCached<T>(
        organization: ApplicationProgrammingInterfaceOrganization,
        api: ApplicationProgrammingInterface,
        queryKey: string,
        result: ApplicationProgrammingInterfaceResult<T>,
        ttlMs: number,
    ): void {
        if (ttlMs <= 0 || !result.success) return;

        let orgCache = this.cache[organization];
        if (!orgCache) {
            orgCache = {};
            this.cache[organization] = orgCache;
        }

        let apiCache = orgCache[api];
        if (!apiCache) {
            apiCache = {};
            orgCache[api] = apiCache;
        }

        const existingKeys = Object.keys(apiCache);
        if (existingKeys.length >= 100) {
            delete apiCache[existingKeys[0]];
        }

        apiCache[queryKey] = {
            expiresAt: Date.now() + ttlMs,
            result,
        };
    }

    private async fetchJsonViaCloudProxy<T>(
        targetUrl: string,
        headers: Record<string, string>,
        signal: AbortSignal,
    ): Promise<T> {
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
        let data: unknown = null;
        try {
            data = rawText ? JSON.parse(rawText) : null;
        } catch (error) {
            // Non-JSON upstream error body
            console.debug('[ApplicationProgrammingInterfaceEngine] Upstream error body was not JSON:', error);
        }

        if (!resp.ok) {
            const body = data as { error?: { message?: string } | string; message?: string; details?: string } | null;
            const detail =
                (body?.error as { message?: string } | undefined)?.message ||
                body?.error ||
                body?.message ||
                body?.details ||
                `HTTP ${resp.status}`;
            const err = new Error(String(detail)) as Error & { status?: number };
            err.status = resp.status;
            throw err;
        }
        return data as T;
    }

    public async execute<TData = unknown, TParams = unknown>(
        request: ApplicationProgrammingInterfaceRequest<TParams>,
    ): Promise<ApplicationProgrammingInterfaceResult<TData>> {
        // The registry is typed per API; here the API is only known at runtime.
        const handler = this.handlers[request.organization]?.[request.api] as ProviderHandler | undefined;
        if (!handler) {
            const providerLabel = `${request.organization} (${request.api})`;
            return {
                success: false,
                organization: request.organization,
                api: request.api,
                sanitizedQuery: sanitizeQueryParameters(request.query || ''),
                text: '',
                warnings: [`Unsupported API provider: ${providerLabel}`],
                error: `Unsupported API provider: ${providerLabel}`,
            };
        }

        const keys = this.getKeys(request.organization, request.api);
        const { controller, cleanup } = this.createTrackedSignal(request.signal);

        try {
            if (controller.signal.aborted) {
                const abortErr = new Error('Aborted');
                abortErr.name = 'AbortError';
                throw abortErr;
            }
            return (await handler(request, keys, controller.signal)) as ApplicationProgrammingInterfaceResult<TData>;
        } finally {
            cleanup();
        }
    }

    public async resolveMessage(
        message: ApplicationProgrammingInterfaceMessage,
        signal?: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<unknown>> {
        return this.execute({
            organization: message.applicationProgrammingInterfaceOrganization,
            api: message.applicationProgrammingInterface,
            query: message.query,
            signal,
        });
    }

    public async fetchWeatherForecast(
        latitude: number,
        longitude: number,
        options?: { signal?: AbortSignal; bypassCache?: boolean },
    ): Promise<string | null> {
        try {
            const res = await this.execute<string, WeatherForecastParams>({
                organization: 'Open-Meteo',
                api: 'Weather Forecast',
                params: { latitude, longitude },
                signal: options?.signal,
                bypassCache: options?.bypassCache,
            });
            return res.success && res.text ? res.text : null;
        } catch (e) {
            if (!options?.signal?.aborted) {
                console.warn('Failed to fetch weather forecast:', e);
            }
            return null;
        }
    }

    public async searchJobs(
        options: MultiProviderJobSearchOptions,
    ): Promise<MultiProviderJobSearchResult> {
        const provider = options.provider ?? 'auto';

        const providerTargets: ReadonlyArray<{
            organization: ApplicationProgrammingInterfaceOrganization;
            api: JobApiSource;
        }> = [
            { organization: 'OpenWeb Ninja', api: 'JSearch' },
            { organization: 'SerpApi', api: 'Google Jobs' },
            { organization: 'SerpApi', api: 'LinkedIn Jobs' },
            { organization: 'SerpApi', api: 'Indeed Jobs' },
            { organization: 'SerpApi', api: 'Glassdoor Jobs' },
        ];

        const activeTargets = providerTargets.filter(
            target =>
                (provider === 'auto' || provider === target.api) &&
                this.getKeys(target.organization, target.api).length > 0,
        );

        const warnings: string[] = [];
        const usedProviders: JobApiSource[] = [];
        const providerQueries: Partial<Record<JobApiSource, string>> = {};
        const mergedJobs: JobItem[] = [];
        const seenFingerprints = new Set<string>();

        if (activeTargets.length === 0) {
            warnings.push(
                provider === 'auto'
                    ? 'No OpenWeb Ninja (JSearch) or SerpApi (Google Jobs, LinkedIn Jobs, Indeed Jobs, Glassdoor Jobs) key found in the active API Key Container.'
                    : `No API key configured for ${provider} in the active API Key Container.`,
            );
            return { jobs: [], usedProviders, warnings, providerQueries };
        }

        const pushDeduplicated = (items: JobItem[]) => {
            for (const job of items) {
                const fp = getJobFingerprint(job);
                if (seenFingerprints.has(fp)) continue;
                seenFingerprints.add(fp);
                mergedJobs.push(job);
            }
        };

        const searchParams: JobSearchParams = {
            query: options.query,
            location: options.location,
            countryCode: options.countryCode,
            radiusKm: normalizeRadiusKm(options.radiusKm),
            workArrangementFilter: options.workArrangementFilter ?? 'all',
            tenureFilter: options.tenureFilter ?? 'all',
            scheduleFilter: options.scheduleFilter ?? 'all',
            seniorityFilter: options.seniorityFilter ?? 'all',
            experienceYearsFilter: options.experienceYearsFilter ?? null,
            experienceMonthsFilter: options.experienceMonthsFilter ?? null,
        };

        if (!searchParams.query.trim() && !(searchParams.location || '').trim()) {
            warnings.push('Please enter a target role/stack or location to search.');
            return { jobs: [], usedProviders, warnings, providerQueries };
        }

        const results = await Promise.all(
            activeTargets.map(target =>
                this.execute<JobItem[], JobSearchParams>({
                    organization: target.organization,
                    api: target.api,
                    params: searchParams,
                    signal: options.signal,
                    bypassCache: options.bypassCache,
                }),
            ),
        );

        for (let i = 0; i < activeTargets.length; i++) {
            const target = activeTargets[i];
            const res = results[i];
            warnings.push(...res.warnings);
            if (res.success) {
                usedProviders.push(target.api);
                providerQueries[target.api] = res.sanitizedQuery;
                if (res.data) pushDeduplicated(res.data);
            }
        }

        return {
            jobs: mergedJobs,
            usedProviders,
            warnings,
            providerQueries,
        };
    }

    private async handleWeatherForecast(
        req: ApplicationProgrammingInterfaceRequest<WeatherForecastParams>,
        containerKeys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<string>> {
        let latitude = req.params?.latitude;
        let longitude = req.params?.longitude;

        if ((typeof latitude !== 'number' || typeof longitude !== 'number') && req.query) {
            const sp = new URLSearchParams(req.query);
            const qLat = Number(sp.get('latitude'));
            const qLon = Number(sp.get('longitude'));
            if (Number.isFinite(qLat) && Number.isFinite(qLon)) {
                latitude = qLat;
                longitude = qLon;
            }
        }

        if (typeof latitude !== 'number' || typeof longitude !== 'number') {
            return {
                success: false,
                organization: 'Open-Meteo',
                api: 'Weather Forecast',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['Valid latitude and longitude are required for Weather Forecast.'],
                error: 'Missing coordinates',
            };
        }

        const roundedLat = Math.round(latitude * 100) / 100;
        const roundedLon = Math.round(longitude * 100) / 100;
        const coordQueryKey = `${roundedLat},${roundedLon}`;

        if (!req.bypassCache) {
            const cached = this.getCached<string>('Open-Meteo', 'Weather Forecast', coordQueryKey);
            if (cached) return cached;
        }

        const currentParams = [
            'temperature_2m',
            'relative_humidity_2m',
            'apparent_temperature',
            'rain',
            'showers',
            'snowfall',
            'weather_code',
            'cloud_cover',
            'wind_speed_10m',
            'wind_direction_10m',
        ].join(',');

        const baseQuery = `latitude=${encodeURIComponent(latitude)}&longitude=${encodeURIComponent(longitude)}&current=${currentParams}&temperature_unit=celsius&wind_speed_unit=ms&precipitation_unit=mm`;

        const urls = [
            ...containerKeys.map(
                key => `https://customer-api.open-meteo.com/v1/forecast?${baseQuery}&apikey=${encodeURIComponent(key)}`,
            ),
            `https://api.open-meteo.com/v1/forecast?${baseQuery}`,
        ];

        let data: OpenMeteoResponse | null = null;

        for (const url of urls) {
            if (signal.aborted) {
                const abortErr = new Error('Aborted');
                abortErr.name = 'AbortError';
                throw abortErr;
            }
            try {
                const response = await fetch(url, { signal });
                if (!response.ok) continue;
                const json = await response.json() as OpenMeteoResponse;
                if (json?.current) {
                    data = json;
                    break;
                }
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                try {
                    const proxied = await this.fetchJsonViaCloudProxy<OpenMeteoResponse>(
                        url,
                        { Accept: 'application/json' },
                        signal,
                    );
                    if (proxied?.current) {
                        data = proxied;
                        break;
                    }
                } catch (proxyErr) {
                    if (signal.aborted || (proxyErr as Error)?.name === 'AbortError') throw proxyErr;
                }
            }
        }

        if (!data?.current) {
            return {
                success: false,
                organization: 'Open-Meteo',
                api: 'Weather Forecast',
                sanitizedQuery: baseQuery,
                text: '',
                warnings: ['Failed to fetch weather forecast from Open-Meteo.'],
                error: 'No current weather payload returned',
            };
        }

        const current = data.current;
        const weatherCode = typeof current.weather_code === 'number' ? current.weather_code : -1;
        const description = WMO_WEATHER_DESCRIPTIONS[weatherCode] ?? 'unknown';
        const temperature = Math.round(current.temperature_2m ?? 0);
        const feelsLike = Math.round(current.apparent_temperature ?? temperature);
        const humidity = Math.round(current.relative_humidity_2m ?? 0);
        const windSpeed = Math.round((current.wind_speed_10m ?? 0) * 10) / 10;
        const windDirection = degreesToCompass(current.wind_direction_10m ?? 0);
        const clouds = current.cloud_cover ?? 0;

        const rainMm = Math.round(((current.rain ?? 0) + (current.showers ?? 0)) * 10) / 10;
        const snowMm = Math.round(((current.snowfall ?? 0) * 10) * 10) / 10;

        const rainPrecipitation = rainMm > 0 ? `${rainMm}mm/h rain` : null;
        const snowPrecipitation = snowMm > 0 ? `${snowMm}mm/h snow` : null;

        const parts: string[] = [
            `${description}, ${temperature}°C (feels like ${feelsLike}°C)`,
            `Wind ${windSpeed} m/s from the ${windDirection}`,
            `Humidity ${humidity}%`,
        ];

        if (clouds > 0) {
            if (clouds >= 90) parts.push('Overcast skies');
            else if (clouds >= 60) parts.push('Mostly cloudy');
            else if (clouds >= 30) parts.push('Partly cloudy');
            else parts.push('Mostly clear');
        } else {
            parts.push('Clear skies');
        }

        if (rainPrecipitation) parts.push(rainPrecipitation);
        if (snowPrecipitation) parts.push(snowPrecipitation);

        const formattedText = `${parts.join('. ')}.`;
        const result: ApplicationProgrammingInterfaceResult<string> = {
            success: true,
            organization: 'Open-Meteo',
            api: 'Weather Forecast',
            sanitizedQuery: baseQuery,
            text: formattedText,
            data: formattedText,
            warnings: [],
        };

        this.setCached('Open-Meteo', 'Weather Forecast', coordQueryKey, result, WEATHER_CACHE_TTL_MS);
        return result;
    }

    private buildNormalizedJobQueryArgs(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
    ): {
        baseQueryText: string;
        augmentedQuery: string;
        cleanSearchLocation: string;
        resolvedCountryIso: string | undefined;
        radiusKm: number | null;
        workArrangementFilter: 'all' | WorkArrangement;
        tenureFilter: 'all' | JobTenureType;
        scheduleFilter: 'all' | JobScheduleType;
        seniorityFilter: 'all' | JobSeniorityLevel;
        totalFilterMonths: number | null;
        rawQueryOverride?: URLSearchParams;
    } {
        if (!req.params && req.query) {
            const sp = new URLSearchParams(sanitizeQueryParameters(req.query));
            const q = (sp.get('query') || sp.get('q') || req.query).trim();
            const loc = (sp.get('location') || '').trim();
            const country = sp.get('country') || sp.get('gl') || '';

            const explicitKmParam = sp.get('radius_km') ?? sp.get('lrad');
            const parsedRadiusKm =
                explicitKmParam !== null
                    ? normalizeRadiusKm(explicitKmParam)
                    : sp.get('engine') === 'linkedin_jobs' && sp.get('distance') !== null
                      ? normalizeRadiusKm(Number(sp.get('distance')) * KM_PER_UPSTREAM_UNIT)
                      : (sp.get('engine') === 'indeed_jobs' || sp.get('engine') === 'glassdoor_jobs') &&
                          sp.get('radius') !== null
                        ? normalizeRadiusKm(Number(sp.get('radius')) * KM_PER_UPSTREAM_UNIT)
                        : sp.get('radius') !== null
                          ? normalizeRadiusKm(sp.get('radius'))
                          : null;

            const workArrangementFilter: 'all' | WorkArrangement =
                sp.get('work_from_home') === 'true' ||
                sp.get('remote_only') === 'true' ||
                sp.get('workplace') === '2'
                    ? 'remote'
                    : sp.get('workplace') === '3'
                      ? 'hybrid'
                      : sp.get('workplace') === '1'
                        ? 'on-site'
                        : 'all';

            return {
                baseQueryText: q,
                augmentedQuery: q,
                cleanSearchLocation: loc,
                resolvedCountryIso: resolveSearchCountryIso(loc, country),
                radiusKm: parsedRadiusKm,
                workArrangementFilter,
                tenureFilter: 'all',
                scheduleFilter: 'all',
                seniorityFilter: 'all',
                totalFilterMonths: null,
                rawQueryOverride: sp,
            };
        }

        const p = req.params ?? { query: '' };
        const baseQueryText = p.query.trim();
        const workArrangementFilter = p.workArrangementFilter ?? 'all';
        const tenureFilter = p.tenureFilter ?? 'all';
        const scheduleFilter = p.scheduleFilter ?? 'all';
        const seniorityFilter = p.seniorityFilter ?? 'all';
        const radiusKm = normalizeRadiusKm(p.radiusKm);

        const queryModifiers: string[] = [];
        if (seniorityFilter === 'junior') queryModifiers.push('junior');
        else if (seniorityFilter === 'mid') queryModifiers.push('mid-level');
        else if (seniorityFilter === 'senior') queryModifiers.push('senior');
        if (workArrangementFilter === 'hybrid') queryModifiers.push('hybrid');
        else if (workArrangementFilter === 'on-site') queryModifiers.push('on-site');
        if (tenureFilter === 'contract') queryModifiers.push('contract');
        if (scheduleFilter === 'part-time') queryModifiers.push('part-time');

        const augmentedQuery = [baseQueryText, ...queryModifiers].filter(Boolean).join(' ');
        const cleanSearchLocation = (p.location ?? '').trim();
        const resolvedCountryIso = resolveSearchCountryIso(cleanSearchLocation, p.countryCode ?? '');
        const totalFilterMonths =
            (p.experienceYearsFilter !== undefined && p.experienceYearsFilter !== null) ||
            (p.experienceMonthsFilter !== undefined && p.experienceMonthsFilter !== null)
                ? (p.experienceYearsFilter ?? 0) * 12 + (p.experienceMonthsFilter ?? 0)
                : null;

        return {
            baseQueryText,
            augmentedQuery,
            cleanSearchLocation,
            resolvedCountryIso,
            radiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            seniorityFilter,
            totalFilterMonths,
        };
    }

    private async executeSerpApiRequestWithFallback(params: {
        signal: AbortSignal;
        buildAttempt: (useExplicitLocation: boolean, includeRadius: boolean) => {
            fullUrl: string;
            cleanQuery: string;
        };
        hasLocation: boolean;
        hasRadius: boolean;
    }): Promise<{ data: UpstreamJobResponse; activeCleanQuery: string }> {
        const { signal, buildAttempt, hasLocation, hasRadius } = params;
        const attempts: Array<{ loc: boolean; rad: boolean }> = [
            { loc: hasLocation, rad: hasRadius },
        ];
        if (hasLocation && hasRadius) {
            attempts.push({ loc: true, rad: false });
        }
        if (hasLocation) {
            attempts.push({ loc: false, rad: false });
        } else if (hasRadius) {
            attempts.push({ loc: false, rad: false });
        }

        let lastErr: unknown = null;
        for (let idx = 0; idx < attempts.length; idx++) {
            const attempt = buildAttempt(attempts[idx].loc, attempts[idx].rad);
            const isLast = idx === attempts.length - 1;
            try {
                const data = await this.fetchJsonViaCloudProxy<UpstreamJobResponse>(
                    attempt.fullUrl,
                    { Accept: 'application/json' },
                    signal,
                );
                if (
                    !isLast &&
                    data?.error &&
                    /location|distance|radius|lrad|unsupported|country|region/i.test(String(data.error))
                ) {
                    continue;
                }
                return { data, activeCleanQuery: attempt.cleanQuery };
            } catch (err) {
                if (signal.aborted || asError(err).name === 'AbortError') throw err;
                lastErr = err;
                if (
                    !isLast &&
                    (asError(err).status === 400 ||
                        /location|distance|radius|lrad|unsupported|country|region/i.test(
                            String(asError(err).message || ''),
                        ))
                ) {
                    continue;
                }
                throw err;
            }
        }
        throw lastErr || new Error('SerpApi request failed');
    }

    private async handleJSearch(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<JobItem[]>> {
        if (keys.length === 0) {
            return {
                success: false,
                organization: 'OpenWeb Ninja',
                api: 'JSearch',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['No OpenWeb Ninja (JSearch) key found in the active API Key Container.'],
                error: 'Missing JSearch API key',
            };
        }

        const {
            augmentedQuery,
            cleanSearchLocation,
            resolvedCountryIso,
            radiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            totalFilterMonths,
            rawQueryOverride,
        } = this.buildNormalizedJobQueryArgs(req);

        const url = new URL('https://api.openwebninja.com/jsearch/search-v2');
        if (rawQueryOverride && rawQueryOverride.has('query')) {
            for (const [k, v] of rawQueryOverride.entries()) {
                if (k === 'radius_km') continue;
                url.searchParams.set(k, v);
            }
            if (!url.searchParams.has('radius') && radiusKm !== null) {
                url.searchParams.set('radius', String(radiusKm));
            }
            if (!url.searchParams.has('num_pages')) {
                url.searchParams.set('num_pages', '1');
            }
        } else {
            const fullQuery = cleanSearchLocation
                ? `${augmentedQuery || 'Jobs'} in ${cleanSearchLocation}`
                : augmentedQuery || 'Jobs';
            url.searchParams.set('query', fullQuery);
            url.searchParams.set('num_pages', '1');
            if (resolvedCountryIso) url.searchParams.set('country', resolvedCountryIso);
            if (radiusKm !== null) url.searchParams.set('radius', String(radiusKm));
            if (workArrangementFilter === 'remote') url.searchParams.set('work_from_home', 'true');
            const empTypes: string[] = [];
            if (tenureFilter === 'contract') empTypes.push('CONTRACTOR');
            if (scheduleFilter === 'full-time') empTypes.push('FULLTIME');
            else if (scheduleFilter === 'part-time') empTypes.push('PARTTIME');
            if (empTypes.length > 0) url.searchParams.set('employment_types', empTypes.join(','));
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
        }

        const sanitizedQuery = url.searchParams.toString();
        if (!req.bypassCache) {
            const cached = this.getCached<JobItem[]>('OpenWeb Ninja', 'JSearch', sanitizedQuery);
            if (cached) return cached;
        }

        let lastError = '';
        const now = Date.now();

        for (const jsearchKey of keys) {
            try {
                const data = await this.fetchJsonViaCloudProxy<UpstreamJobResponse>(
                    url.toString(),
                    { 'x-api-key': jsearchKey.trim(), Accept: 'application/json' },
                    signal,
                );

                if (data?.status && data.status !== 'OK') {
                    throw new Error((data?.error as { message?: string } | undefined)?.message || data?.message || `Status ${data.status}`);
                }

                const rawList = Array.isArray(data?.data) ? data.data : [];
                const jobs: JobItem[] = [];
                const seenFingerprints = new Set<string>();

                for (const item of rawList) {
                    const salaryMin = item.job_min_salary;
                    const salaryMax = item.job_max_salary;
                    const salaryCurrency = item.job_salary_currency ? String(item.job_salary_currency) : undefined;
                    const salaryPeriod = item.job_salary_period ? String(item.job_salary_period) : undefined;

                    const compensationAmount =
                        salaryMin != null && salaryMax != null
                            ? `${Number(salaryMin).toLocaleString()} – ${Number(salaryMax).toLocaleString()}`
                            : salaryMin != null
                              ? `${Number(salaryMin).toLocaleString()}`
                              : salaryMax != null
                                ? `Up to ${Number(salaryMax).toLocaleString()}`
                                : undefined;

                    const compensationCurrency = compensationAmount ? salaryCurrency || 'USD' : undefined;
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
                        primaryApplyUrl || applyOptions[0]?.url || googleJobsUrl || fallbackSearchUrl;

                    const candidate: JobItem = {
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
                    };

                    const fp = getJobFingerprint(candidate);
                    if (!seenFingerprints.has(fp)) {
                        seenFingerprints.add(fp);
                        jobs.push(candidate);
                    }
                }

                const summaryText =
                    jobs.length > 0
                        ? formatScoutedJobsApiResultSummary('JSearch', jobs, radiusKm)
                        : '[JSearch Job Board Results — 0 Matching Listings]';

                const result: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                    success: true,
                    organization: 'OpenWeb Ninja',
                    api: 'JSearch',
                    sanitizedQuery,
                    text: summaryText,
                    data: jobs,
                    warnings: [],
                };
                this.setCached('OpenWeb Ninja', 'JSearch', sanitizedQuery, result, JOB_SEARCH_CACHE_TTL_MS);
                return result;
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                lastError = (err as Error).message;
            }
        }

        return {
            success: false,
            organization: 'OpenWeb Ninja',
            api: 'JSearch',
            sanitizedQuery,
            text: '',
            warnings: lastError ? [`JSearch failed: ${lastError}`] : [],
            error: lastError || 'JSearch failed',
        };
    }

    private async handleGoogleJobs(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<JobItem[]>> {
        if (keys.length === 0) {
            return {
                success: false,
                organization: 'SerpApi',
                api: 'Google Jobs',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['No SerpApi (Google Jobs) key found in the active API Key Container.'],
                error: 'Missing SerpApi Google Jobs key',
            };
        }

        const {
            augmentedQuery,
            cleanSearchLocation,
            resolvedCountryIso,
            radiusKm,
            workArrangementFilter,
            rawQueryOverride,
        } = this.buildNormalizedJobQueryArgs(req);

        const hasRadius = radiusKm !== null && radiusKm > 0;

        const buildSerpUrlAndCleanQuery = (
            serpApiKey: string,
            useExplicitLocationParam: boolean,
            includeRadius: boolean,
        ): { fullUrl: string; cleanQuery: string } => {
            const url = new URL('https://serpapi.com/search.json');
            if (rawQueryOverride?.has('q')) {
                for (const [k, v] of rawQueryOverride.entries()) {
                    if (k === 'radius_km') continue;
                    if (!useExplicitLocationParam && k === 'location') continue;
                    if (!includeRadius && k === 'lrad') continue;
                    url.searchParams.set(k, v);
                }
                if (!useExplicitLocationParam && cleanSearchLocation) {
                    const existingQ = url.searchParams.get('q') || '';
                    if (!existingQ.toLowerCase().includes(cleanSearchLocation.toLowerCase())) {
                        url.searchParams.set('q', `${existingQ} ${cleanSearchLocation}`.trim());
                    }
                }
                if (includeRadius && !url.searchParams.has('lrad') && radiusKm !== null && radiusKm > 0) {
                    url.searchParams.set('lrad', String(Math.min(300, Math.max(1, radiusKm))));
                }
                url.searchParams.set('engine', 'google_jobs');
            } else {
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
                if (includeRadius && radiusKm !== null && radiusKm > 0) {
                    url.searchParams.set('lrad', String(Math.min(300, Math.max(1, radiusKm))));
                }
                if (resolvedCountryIso) url.searchParams.set('gl', resolvedCountryIso);
                url.searchParams.set('hl', 'en');
            }
            const cleanQuery = url.searchParams.toString();
            url.searchParams.set('api_key', serpApiKey.trim());
            return { fullUrl: url.toString(), cleanQuery };
        };

        const initialCleanQuery = buildSerpUrlAndCleanQuery(
            '',
            Boolean(cleanSearchLocation),
            hasRadius,
        ).cleanQuery;
        if (!req.bypassCache) {
            const cached = this.getCached<JobItem[]>('SerpApi', 'Google Jobs', initialCleanQuery);
            if (cached) return cached;
        }

        let lastError = '';
        let activeCleanQuery = initialCleanQuery;
        const now = Date.now();

        for (const serpApiKey of keys) {
            try {
                const { data, activeCleanQuery: usedCleanQuery } =
                    await this.executeSerpApiRequestWithFallback({
                        signal,
                        buildAttempt: (loc, rad) =>
                            buildSerpUrlAndCleanQuery(serpApiKey, loc, rad),
                        hasLocation: Boolean(cleanSearchLocation),
                        hasRadius,
                    });
                activeCleanQuery = usedCleanQuery;

                if (data?.error && !Array.isArray(data?.jobs_results)) {
                    if (/hasn't returned any results|no results/i.test(String(data.error))) {
                        const emptyResult: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                            success: true,
                            organization: 'SerpApi',
                            api: 'Google Jobs',
                            sanitizedQuery: activeCleanQuery,
                            text: '[Google Jobs Results — 0 Matching Listings]',
                            data: [],
                            warnings: [],
                        };
                        this.setCached('SerpApi', 'Google Jobs', initialCleanQuery, emptyResult, JOB_SEARCH_CACHE_TTL_MS);
                        return emptyResult;
                    }
                    throw new Error(String(data.error));
                }

                const rawJobs = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
                const jobs: JobItem[] = [];
                const seenFingerprints = new Set<string>();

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
                                label: opt?.title
                                    ? String(opt.title).replace(/^Apply on\s+/i, '').trim()
                                    : 'Job Portal',
                                url: optUrl,
                            });
                        }
                    }

                    const fallbackSearchUrl =
                        'https://www.google.com/search?q=' +
                        encodeURIComponent(`${titleStr} ${companyStr} careers`);
                    const resolvedApplyUrl =
                        applyOptions[0]?.url || googleJobsUrl || fallbackSearchUrl;

                    const candidate: JobItem = {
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
                    };

                    const fp = getJobFingerprint(candidate);
                    if (!seenFingerprints.has(fp)) {
                        seenFingerprints.add(fp);
                        jobs.push(candidate);
                    }
                }

                const summaryText =
                    jobs.length > 0
                        ? formatScoutedJobsApiResultSummary('Google Jobs', jobs, radiusKm)
                        : '[Google Jobs Results — 0 Matching Listings]';

                const result: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                    success: true,
                    organization: 'SerpApi',
                    api: 'Google Jobs',
                    sanitizedQuery: activeCleanQuery,
                    text: summaryText,
                    data: jobs,
                    warnings: [],
                };
                this.setCached('SerpApi', 'Google Jobs', initialCleanQuery, result, JOB_SEARCH_CACHE_TTL_MS);
                return result;
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                lastError = (err as Error).message;
            }
        }

        return {
            success: false,
            organization: 'SerpApi',
            api: 'Google Jobs',
            sanitizedQuery: activeCleanQuery,
            text: '',
            warnings: lastError ? [`Google Jobs failed: ${lastError}`] : [],
            error: lastError || 'Google Jobs failed',
        };
    }

    private async handleLinkedInJobs(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<JobItem[]>> {
        if (keys.length === 0) {
            return {
                success: false,
                organization: 'SerpApi',
                api: 'LinkedIn Jobs',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['No SerpApi (LinkedIn Jobs) key found in the active API Key Container.'],
                error: 'Missing SerpApi LinkedIn Jobs key',
            };
        }

        const {
            baseQueryText,
            cleanSearchLocation,
            radiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            seniorityFilter,
            rawQueryOverride,
        } = this.buildNormalizedJobQueryArgs(req);

        const hasRadius = radiusKm !== null && Boolean(cleanSearchLocation);

        const buildAttempt = (
            serpApiKey: string,
            useExplicitLocation: boolean,
            includeRadius: boolean,
        ): { fullUrl: string; cleanQuery: string } => {
            const url = new URL('https://serpapi.com/search.json');
            if (rawQueryOverride && (rawQueryOverride.has('q') || rawQueryOverride.has('location'))) {
                for (const [k, v] of rawQueryOverride.entries()) {
                    if (k === 'radius_km') continue;
                    if (!useExplicitLocation && k === 'location') continue;
                    if (!includeRadius && k === 'distance') continue;
                    url.searchParams.set(k, v);
                }
                if (!useExplicitLocation && cleanSearchLocation) {
                    const existingQ = url.searchParams.get('q') || '';
                    if (!existingQ.toLowerCase().includes(cleanSearchLocation.toLowerCase())) {
                        url.searchParams.set('q', `${existingQ} ${cleanSearchLocation}`.trim());
                    }
                }
                if (
                    includeRadius &&
                    useExplicitLocation &&
                    cleanSearchLocation &&
                    radiusKm !== null &&
                    !url.searchParams.has('distance')
                ) {
                    url.searchParams.set(
                        'distance',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, LINKEDIN_UPSTREAM_DISTANCE_BUCKETS)),
                    );
                }
                url.searchParams.set('engine', 'linkedin_jobs');
            } else {
                url.searchParams.set('engine', 'linkedin_jobs');
                const qParts = [
                    baseQueryText || 'Software Engineer',
                    !useExplicitLocation && cleanSearchLocation ? cleanSearchLocation : '',
                ].filter(Boolean);
                url.searchParams.set('q', qParts.join(' '));

                if (useExplicitLocation && cleanSearchLocation) {
                    url.searchParams.set('location', cleanSearchLocation);
                }
                if (includeRadius && useExplicitLocation && cleanSearchLocation && radiusKm !== null) {
                    url.searchParams.set(
                        'distance',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, LINKEDIN_UPSTREAM_DISTANCE_BUCKETS)),
                    );
                }
                if (workArrangementFilter === 'on-site') url.searchParams.set('workplace', '1');
                else if (workArrangementFilter === 'remote') url.searchParams.set('workplace', '2');
                else if (workArrangementFilter === 'hybrid') url.searchParams.set('workplace', '3');

                if (tenureFilter === 'contract') url.searchParams.set('type', 'C');
                else if (scheduleFilter === 'part-time') url.searchParams.set('type', 'P');
                else if (scheduleFilter === 'full-time') url.searchParams.set('type', 'F');

                if (seniorityFilter === 'junior') url.searchParams.set('exp', '2');
                else if (seniorityFilter === 'mid' || seniorityFilter === 'senior') {
                    url.searchParams.set('exp', '4');
                }
            }
            const cleanQuery = url.searchParams.toString();
            url.searchParams.set('api_key', serpApiKey.trim());
            return { fullUrl: url.toString(), cleanQuery };
        };

        const initialCleanQuery = buildAttempt('', Boolean(cleanSearchLocation), hasRadius).cleanQuery;
        if (!req.bypassCache) {
            const cached = this.getCached<JobItem[]>('SerpApi', 'LinkedIn Jobs', initialCleanQuery);
            if (cached) return cached;
        }

        let lastError = '';
        let activeCleanQuery = initialCleanQuery;
        const now = Date.now();

        for (const serpApiKey of keys) {
            try {
                const { data, activeCleanQuery: usedCleanQuery } =
                    await this.executeSerpApiRequestWithFallback({
                        signal,
                        buildAttempt: (loc, rad) => buildAttempt(serpApiKey, loc, rad),
                        hasLocation: Boolean(cleanSearchLocation),
                        hasRadius,
                    });
                activeCleanQuery = usedCleanQuery;

                if (data?.error && !Array.isArray(data?.jobs_results)) {
                    if (/hasn't returned any results|no results/i.test(String(data.error))) {
                        const emptyResult: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                            success: true,
                            organization: 'SerpApi',
                            api: 'LinkedIn Jobs',
                            sanitizedQuery: activeCleanQuery,
                            text: '[LinkedIn Jobs Results — 0 Matching Listings]',
                            data: [],
                            warnings: [],
                        };
                        this.setCached('SerpApi', 'LinkedIn Jobs', initialCleanQuery, emptyResult, JOB_SEARCH_CACHE_TTL_MS);
                        return emptyResult;
                    }
                    throw new Error(String(data.error));
                }

                const rawJobs = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
                const jobs: JobItem[] = [];
                const seenFingerprints = new Set<string>();

                for (const item of rawJobs) {
                    const titleStr = String(item.title || 'Engineer');
                    const companyStr = String(item.company_name || 'Organization');
                    const rawLocationField = String(item.location || '');
                    const locStr = normalizeJobLocation(rawLocationField, cleanSearchLocation);
                    const descStr = String(
                        item.description ||
                            item.snippet ||
                            `${titleStr} role at ${companyStr} (${locStr}).${item.status ? ` Status: ${item.status}.` : ''}`,
                    );
                    const combinedMeta = `${titleStr} ${rawLocationField} ${descStr}`;

                    const workArrangement = inferWorkArrangement({
                        isRemoteFlag:
                            workArrangementFilter === 'remote' || /\bremote\b/i.test(rawLocationField),
                        title: titleStr,
                        location: rawLocationField,
                        description: descStr,
                    });
                    const tenureType =
                        tenureFilter !== 'all' ? tenureFilter : inferJobTenureType(combinedMeta);
                    const scheduleType =
                        scheduleFilter !== 'all' ? scheduleFilter : inferJobScheduleType(combinedMeta);
                    const seniorityLevel = inferJobSeniorityLevel(`${titleStr} ${descStr}`);
                    const inferredDuration = inferWorkExperienceDuration(descStr);

                    const rawSalaryField = item.base_salary ? String(item.base_salary) : undefined;
                    const {
                        compensationAmount,
                        compensationCurrency,
                        workAmount,
                        workMetric,
                    } = parseCompensationAndWorkDetails(rawSalaryField);

                    const organizationUrl = sanitizeExternalJobUrl(item.company_link);
                    const primaryLink = sanitizeExternalJobUrl(item.link);
                    const applyOptions: JobApplyOption[] = primaryLink
                        ? [{ label: 'LinkedIn Jobs', url: primaryLink, isDirect: true }]
                        : [];

                    const fallbackSearchUrl =
                        'https://www.google.com/search?q=' +
                        encodeURIComponent(`${titleStr} ${companyStr} LinkedIn jobs`);

                    const orgInfoParts = [
                        item.status ? `Hiring Status: ${item.status}` : '',
                        organizationUrl ? `Company Profile: ${organizationUrl}` : '',
                    ].filter(Boolean);

                    const candidate: JobItem = {
                        id: `linkedin-${item.job_id || uuidv4()}`,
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
                        postedAt: String(item.posted_date || 'Recently'),
                        applyUrl: primaryLink || fallbackSearchUrl,
                        ...(applyOptions.length > 0 ? { applyOptions } : {}),
                        ...(organizationUrl ? { organizationUrl } : {}),
                        description: descStr,
                        organizationInfo: orgInfoParts.join(' • ') || undefined,
                        source: 'LinkedIn Jobs',
                        status: 'scouted',
                        backgroundChecks: inferBackgroundChecksFromText(descStr),
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    };

                    const fp = getJobFingerprint(candidate);
                    if (!seenFingerprints.has(fp)) {
                        seenFingerprints.add(fp);
                        jobs.push(candidate);
                    }
                }

                const summaryText =
                    jobs.length > 0
                        ? formatScoutedJobsApiResultSummary('LinkedIn Jobs', jobs, radiusKm)
                        : '[LinkedIn Jobs Results — 0 Matching Listings]';

                const result: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                    success: true,
                    organization: 'SerpApi',
                    api: 'LinkedIn Jobs',
                    sanitizedQuery: activeCleanQuery,
                    text: summaryText,
                    data: jobs,
                    warnings: [],
                };
                this.setCached('SerpApi', 'LinkedIn Jobs', initialCleanQuery, result, JOB_SEARCH_CACHE_TTL_MS);
                return result;
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                lastError = (err as Error).message;
            }
        }

        return {
            success: false,
            organization: 'SerpApi',
            api: 'LinkedIn Jobs',
            sanitizedQuery: activeCleanQuery,
            text: '',
            warnings: lastError ? [`LinkedIn Jobs failed: ${lastError}`] : [],
            error: lastError || 'LinkedIn Jobs failed',
        };
    }

    private async handleIndeedJobs(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<JobItem[]>> {
        if (keys.length === 0) {
            return {
                success: false,
                organization: 'SerpApi',
                api: 'Indeed Jobs',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['No SerpApi (Indeed Jobs) key found in the active API Key Container.'],
                error: 'Missing SerpApi Indeed Jobs key',
            };
        }

        const {
            augmentedQuery,
            cleanSearchLocation,
            radiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            rawQueryOverride,
        } = this.buildNormalizedJobQueryArgs(req);

        const hasRadius = radiusKm !== null && Boolean(cleanSearchLocation);

        const buildAttempt = (
            serpApiKey: string,
            useExplicitLocation: boolean,
            includeRadius: boolean,
        ): { fullUrl: string; cleanQuery: string } => {
            const url = new URL('https://serpapi.com/search.json');
            if (rawQueryOverride && (rawQueryOverride.has('q') || rawQueryOverride.has('location'))) {
                for (const [k, v] of rawQueryOverride.entries()) {
                    if (k === 'radius_km') continue;
                    if (!useExplicitLocation && k === 'location') continue;
                    if (!includeRadius && k === 'radius') continue;
                    url.searchParams.set(k, v);
                }
                if (!useExplicitLocation && cleanSearchLocation) {
                    const existingQ = url.searchParams.get('q') || '';
                    if (!existingQ.toLowerCase().includes(cleanSearchLocation.toLowerCase())) {
                        url.searchParams.set('q', `${existingQ} ${cleanSearchLocation}`.trim());
                    }
                }
                if (
                    includeRadius &&
                    useExplicitLocation &&
                    cleanSearchLocation &&
                    radiusKm !== null &&
                    !url.searchParams.has('radius')
                ) {
                    url.searchParams.set(
                        'radius',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, INDEED_UPSTREAM_RADIUS_BUCKETS)),
                    );
                }
                url.searchParams.set('engine', 'indeed_jobs');
            } else {
                url.searchParams.set('engine', 'indeed_jobs');
                const qParts = [
                    augmentedQuery || 'Jobs',
                    workArrangementFilter === 'remote' ? 'remote' : '',
                    !useExplicitLocation && cleanSearchLocation ? cleanSearchLocation : '',
                ].filter(Boolean);
                url.searchParams.set('q', qParts.join(' '));

                if (useExplicitLocation && cleanSearchLocation) {
                    url.searchParams.set('location', cleanSearchLocation);
                }
                if (includeRadius && useExplicitLocation && cleanSearchLocation && radiusKm !== null) {
                    url.searchParams.set(
                        'radius',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, INDEED_UPSTREAM_RADIUS_BUCKETS)),
                    );
                }
                if (tenureFilter === 'contract') url.searchParams.set('jt', 'contract');
                else if (scheduleFilter === 'part-time') url.searchParams.set('jt', 'parttime');
                else if (scheduleFilter === 'full-time') url.searchParams.set('jt', 'fulltime');
            }
            const cleanQuery = url.searchParams.toString();
            url.searchParams.set('api_key', serpApiKey.trim());
            return { fullUrl: url.toString(), cleanQuery };
        };

        const initialCleanQuery = buildAttempt('', Boolean(cleanSearchLocation), hasRadius).cleanQuery;
        if (!req.bypassCache) {
            const cached = this.getCached<JobItem[]>('SerpApi', 'Indeed Jobs', initialCleanQuery);
            if (cached) return cached;
        }

        let lastError = '';
        let activeCleanQuery = initialCleanQuery;
        const now = Date.now();

        for (const serpApiKey of keys) {
            try {
                const { data, activeCleanQuery: usedCleanQuery } =
                    await this.executeSerpApiRequestWithFallback({
                        signal,
                        buildAttempt: (loc, rad) => buildAttempt(serpApiKey, loc, rad),
                        hasLocation: Boolean(cleanSearchLocation),
                        hasRadius,
                    });
                activeCleanQuery = usedCleanQuery;

                if (data?.error && !Array.isArray(data?.jobs_results)) {
                    if (/hasn't returned any results|no results/i.test(String(data.error))) {
                        const emptyResult: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                            success: true,
                            organization: 'SerpApi',
                            api: 'Indeed Jobs',
                            sanitizedQuery: activeCleanQuery,
                            text: '[Indeed Jobs Results — 0 Matching Listings]',
                            data: [],
                            warnings: [],
                        };
                        this.setCached('SerpApi', 'Indeed Jobs', initialCleanQuery, emptyResult, JOB_SEARCH_CACHE_TTL_MS);
                        return emptyResult;
                    }
                    throw new Error(String(data.error));
                }

                const rawList = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
                const flattenedItems: UpstreamJob[] = [];
                for (const entry of rawList) {
                    if (Array.isArray(entry?.jobs)) flattenedItems.push(...entry.jobs);
                    else if (entry?.title || entry?.job_id) flattenedItems.push(entry);
                }

                const jobs: JobItem[] = [];
                const seenFingerprints = new Set<string>();

                for (const item of flattenedItems) {
                    const titleStr = String(item.title || 'Engineer');
                    const companyStr = String(item.company_name || 'Organization');
                    const rawLocationField = String(item.location || '');
                    const locStr = normalizeJobLocation(rawLocationField, cleanSearchLocation);
                    const rawJobTypes = Array.isArray(item.job_types) ? item.job_types.join(', ') : '';
                    const benefitsLine =
                        Array.isArray(item.benefits) && item.benefits.length > 0
                            ? `Benefits: ${item.benefits.join(', ')}.`
                            : '';
                    const descStr = String(
                        item.description ||
                            item.snippet ||
                            [
                                `${titleStr} at ${companyStr} (${locStr}).`,
                                rawJobTypes ? `Job Type: ${rawJobTypes}.` : '',
                                benefitsLine,
                            ]
                                .filter(Boolean)
                                .join(' '),
                    );
                    const combinedMeta = `${titleStr} ${rawLocationField} ${rawJobTypes} ${descStr}`;

                    const workArrangement = inferWorkArrangement({
                        isRemoteFlag: /\bremote\b/i.test(`${rawLocationField} ${rawJobTypes}`),
                        title: titleStr,
                        location: rawLocationField,
                        description: descStr,
                        scheduleHint: rawJobTypes,
                    });
                    const tenureType = inferJobTenureType(combinedMeta);
                    const scheduleType = inferJobScheduleType(combinedMeta);
                    const seniorityLevel = inferJobSeniorityLevel(`${titleStr} ${descStr}`);
                    const inferredDuration = inferWorkExperienceDuration(descStr);

                    let compensationAmount: string | undefined;
                    let compensationCurrency: string | undefined;
                    let workAmount: string | undefined;
                    let workMetric: string | undefined;

                    if (typeof item.salary === 'string') {
                        ({
                            compensationAmount,
                            compensationCurrency,
                            workAmount,
                            workMetric,
                        } = parseCompensationAndWorkDetails(item.salary));
                    } else if (item.salary && typeof item.salary === 'object') {
                        if (item.salary.text) {
                            ({
                                compensationAmount,
                                compensationCurrency,
                                workAmount,
                                workMetric,
                            } = parseCompensationAndWorkDetails(
                                String(item.salary.text),
                                item.salary.type ? String(item.salary.type) : undefined,
                            ));
                        } else {
                            const sMin = item.salary.min;
                            const sMax = item.salary.max;
                            compensationAmount =
                                sMin != null && sMax != null
                                    ? `${Number(sMin).toLocaleString()} – ${Number(sMax).toLocaleString()}`
                                    : sMin != null
                                      ? `${Number(sMin).toLocaleString()}`
                                      : sMax != null
                                        ? `Up to ${Number(sMax).toLocaleString()}`
                                        : undefined;
                            compensationCurrency = compensationAmount
                                ? item.salary.currency
                                    ? String(item.salary.currency)
                                    : 'USD'
                                : undefined;
                            workMetric = normalizeWorkMetric(
                                item.salary.type ? String(item.salary.type) : undefined,
                            );
                            workAmount = workMetric ? '1' : undefined;
                        }
                    }

                    const organizationUrl = sanitizeExternalJobUrl(item.company_link);
                    const directApplyUrl = sanitizeExternalJobUrl(item.apply_link);
                    const indeedListingUrl = sanitizeExternalJobUrl(item.link);

                    const applyOptions: JobApplyOption[] = [];
                    if (directApplyUrl) {
                        applyOptions.push({ label: 'Direct Apply', url: directApplyUrl, isDirect: true });
                    }
                    if (indeedListingUrl && indeedListingUrl !== directApplyUrl) {
                        applyOptions.push({ label: 'Indeed Jobs', url: indeedListingUrl });
                    }
                    const fallbackSearchUrl =
                        'https://www.google.com/search?q=' +
                        encodeURIComponent(`${titleStr} ${companyStr} Indeed`);

                    const orgMetaParts: string[] = [];
                    if (item.rating != null) {
                        orgMetaParts.push(
                            `Indeed Rating: ${item.rating}/5${item.reviews ? ` (${Number(item.reviews).toLocaleString()} reviews)` : ''}`,
                        );
                    }
                    if (organizationUrl) orgMetaParts.push(`Company Profile: ${organizationUrl}`);

                    const candidate: JobItem = {
                        id: `indeed-${item.job_id || uuidv4()}`,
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
                        postedAt: String(item.posted_at || item.date || 'Recently'),
                        applyUrl: directApplyUrl || indeedListingUrl || fallbackSearchUrl,
                        ...(applyOptions.length > 0 ? { applyOptions } : {}),
                        ...(organizationUrl ? { organizationUrl } : {}),
                        description: descStr,
                        organizationInfo: orgMetaParts.join(' • ') || undefined,
                        source: 'Indeed Jobs',
                        status: 'scouted',
                        backgroundChecks: inferBackgroundChecksFromText(descStr),
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    };

                    const fp = getJobFingerprint(candidate);
                    if (!seenFingerprints.has(fp)) {
                        seenFingerprints.add(fp);
                        jobs.push(candidate);
                    }
                }

                const summaryText =
                    jobs.length > 0
                        ? formatScoutedJobsApiResultSummary('Indeed Jobs', jobs, radiusKm)
                        : '[Indeed Jobs Results — 0 Matching Listings]';

                const result: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                    success: true,
                    organization: 'SerpApi',
                    api: 'Indeed Jobs',
                    sanitizedQuery: activeCleanQuery,
                    text: summaryText,
                    data: jobs,
                    warnings: [],
                };
                this.setCached('SerpApi', 'Indeed Jobs', initialCleanQuery, result, JOB_SEARCH_CACHE_TTL_MS);
                return result;
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                lastError = (err as Error).message;
            }
        }

        return {
            success: false,
            organization: 'SerpApi',
            api: 'Indeed Jobs',
            sanitizedQuery: activeCleanQuery,
            text: '',
            warnings: lastError ? [`Indeed Jobs failed: ${lastError}`] : [],
            error: lastError || 'Indeed Jobs failed',
        };
    }

    private async handleGlassdoorJobs(
        req: ApplicationProgrammingInterfaceRequest<JobSearchParams>,
        keys: string[],
        signal: AbortSignal,
    ): Promise<ApplicationProgrammingInterfaceResult<JobItem[]>> {
        if (keys.length === 0) {
            return {
                success: false,
                organization: 'SerpApi',
                api: 'Glassdoor Jobs',
                sanitizedQuery: sanitizeQueryParameters(req.query || ''),
                text: '',
                warnings: ['No SerpApi (Glassdoor Jobs) key found in the active API Key Container.'],
                error: 'Missing SerpApi Glassdoor Jobs key',
            };
        }

        const {
            baseQueryText,
            cleanSearchLocation,
            radiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            seniorityFilter,
            rawQueryOverride,
        } = this.buildNormalizedJobQueryArgs(req);

        const hasRadius = radiusKm !== null && Boolean(cleanSearchLocation);

        const buildAttempt = (
            serpApiKey: string,
            useExplicitLocation: boolean,
            includeRadius: boolean,
        ): { fullUrl: string; cleanQuery: string } => {
            const url = new URL('https://serpapi.com/search.json');
            if (rawQueryOverride && (rawQueryOverride.has('q') || rawQueryOverride.has('location'))) {
                for (const [k, v] of rawQueryOverride.entries()) {
                    if (k === 'radius_km') continue;
                    if (!useExplicitLocation && k === 'location') continue;
                    if (!includeRadius && k === 'radius') continue;
                    url.searchParams.set(k, v);
                }
                if (!useExplicitLocation && cleanSearchLocation) {
                    const existingQ = url.searchParams.get('q') || '';
                    if (!existingQ.toLowerCase().includes(cleanSearchLocation.toLowerCase())) {
                        url.searchParams.set('q', `${existingQ} ${cleanSearchLocation}`.trim());
                    }
                }
                if (
                    includeRadius &&
                    useExplicitLocation &&
                    cleanSearchLocation &&
                    radiusKm !== null &&
                    !url.searchParams.has('radius')
                ) {
                    url.searchParams.set(
                        'radius',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, GLASSDOOR_UPSTREAM_RADIUS_BUCKETS)),
                    );
                }
                url.searchParams.set('engine', 'glassdoor_jobs');
            } else {
                url.searchParams.set('engine', 'glassdoor_jobs');
                const qParts = [
                    baseQueryText || 'Software Engineer',
                    workArrangementFilter === 'hybrid' ? 'hybrid' : '',
                    !useExplicitLocation && cleanSearchLocation ? cleanSearchLocation : '',
                ].filter(Boolean);
                url.searchParams.set('q', qParts.join(' '));

                if (useExplicitLocation && cleanSearchLocation) {
                    url.searchParams.set('location', cleanSearchLocation);
                }
                if (includeRadius && useExplicitLocation && cleanSearchLocation && radiusKm !== null) {
                    url.searchParams.set(
                        'radius',
                        String(snapRadiusKmToUpstreamBucket(radiusKm, GLASSDOOR_UPSTREAM_RADIUS_BUCKETS)),
                    );
                }
                if (workArrangementFilter === 'remote') {
                    url.searchParams.set('remote_only', 'true');
                }
                if (tenureFilter === 'contract') url.searchParams.set('job_type', 'contract');
                else if (scheduleFilter === 'part-time') url.searchParams.set('job_type', 'parttime');
                else if (scheduleFilter === 'full-time') url.searchParams.set('job_type', 'fulltime');

                if (seniorityFilter === 'junior') url.searchParams.set('seniority', 'entrylevel');
                else if (seniorityFilter === 'mid' || seniorityFilter === 'senior') {
                    url.searchParams.set('seniority', 'midseniorlevel');
                }
            }
            const cleanQuery = url.searchParams.toString();
            url.searchParams.set('api_key', serpApiKey.trim());
            return { fullUrl: url.toString(), cleanQuery };
        };

        const initialCleanQuery = buildAttempt('', Boolean(cleanSearchLocation), hasRadius).cleanQuery;
        if (!req.bypassCache) {
            const cached = this.getCached<JobItem[]>('SerpApi', 'Glassdoor Jobs', initialCleanQuery);
            if (cached) return cached;
        }

        let lastError = '';
        let activeCleanQuery = initialCleanQuery;
        const now = Date.now();

        for (const serpApiKey of keys) {
            try {
                const { data, activeCleanQuery: usedCleanQuery } =
                    await this.executeSerpApiRequestWithFallback({
                        signal,
                        buildAttempt: (loc, rad) => buildAttempt(serpApiKey, loc, rad),
                        hasLocation: Boolean(cleanSearchLocation),
                        hasRadius,
                    });
                activeCleanQuery = usedCleanQuery;

                if (data?.error && !Array.isArray(data?.jobs_results)) {
                    if (/hasn't returned any results|no results/i.test(String(data.error))) {
                        const emptyResult: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                            success: true,
                            organization: 'SerpApi',
                            api: 'Glassdoor Jobs',
                            sanitizedQuery: activeCleanQuery,
                            text: '[Glassdoor Jobs Results — 0 Matching Listings]',
                            data: [],
                            warnings: [],
                        };
                        this.setCached('SerpApi', 'Glassdoor Jobs', initialCleanQuery, emptyResult, JOB_SEARCH_CACHE_TTL_MS);
                        return emptyResult;
                    }
                    throw new Error(String(data.error));
                }

                const rawJobs = Array.isArray(data?.jobs_results) ? data.jobs_results : [];
                const jobs: JobItem[] = [];
                const seenFingerprints = new Set<string>();

                for (const item of rawJobs) {
                    const titleStr = String(item.title || 'Engineer');
                    const companyStr = String(item.company_name || 'Organization');
                    const rawLocationField = String(item.location || '');
                    const locStr = normalizeJobLocation(rawLocationField, cleanSearchLocation);
                    const skillsLine =
                        Array.isArray(item.skills) && item.skills.length > 0
                            ? `Key Skills: ${item.skills.join(', ')}.`
                            : '';
                    const baseDesc = String(
                        item.description ||
                            item.snippet ||
                            `${titleStr} role at ${companyStr} (${locStr}).`,
                    );
                    const descStr = skillsLine && !baseDesc.includes(skillsLine)
                        ? `${baseDesc}\n\n${skillsLine}`
                        : baseDesc;
                    const combinedMeta = `${titleStr} ${rawLocationField} ${descStr}`;

                    const workArrangement = inferWorkArrangement({
                        isRemoteFlag:
                            workArrangementFilter === 'remote' || /\bremote\b/i.test(rawLocationField),
                        title: titleStr,
                        location: rawLocationField,
                        description: descStr,
                    });
                    const tenureType =
                        tenureFilter !== 'all' ? tenureFilter : inferJobTenureType(combinedMeta);
                    const scheduleType =
                        scheduleFilter !== 'all' ? scheduleFilter : inferJobScheduleType(combinedMeta);
                    const seniorityLevel = inferJobSeniorityLevel(`${titleStr} ${descStr}`);
                    const inferredDuration = inferWorkExperienceDuration(descStr);

                    let compensationAmount: string | undefined;
                    let compensationCurrency: string | undefined;
                    let workAmount: string | undefined;
                    let workMetric: string | undefined;

                    if (typeof item.salary === 'string') {
                        ({
                            compensationAmount,
                            compensationCurrency,
                            workAmount,
                            workMetric,
                        } = parseCompensationAndWorkDetails(item.salary));
                    } else if (item.salary && typeof item.salary === 'object') {
                        if (item.salary.text) {
                            ({
                                compensationAmount,
                                compensationCurrency,
                                workAmount,
                                workMetric,
                            } = parseCompensationAndWorkDetails(
                                String(item.salary.text),
                                item.salary.period ? String(item.salary.period) : undefined,
                            ));
                        } else {
                            const sMin = item.salary.min;
                            const sMax = item.salary.max;
                            compensationAmount =
                                sMin != null && sMax != null
                                    ? `${Number(sMin).toLocaleString()} – ${Number(sMax).toLocaleString()}`
                                    : sMin != null
                                      ? `${Number(sMin).toLocaleString()}`
                                      : sMax != null
                                        ? `Up to ${Number(sMax).toLocaleString()}`
                                        : undefined;
                            compensationCurrency = compensationAmount
                                ? item.salary.currency
                                    ? String(item.salary.currency)
                                    : 'USD'
                                : undefined;
                            workMetric = normalizeWorkMetric(
                                item.salary.period ? String(item.salary.period) : undefined,
                            );
                            workAmount = workMetric ? '1' : undefined;
                        }
                    }

                    const organizationUrl = sanitizeExternalJobUrl(item.company_link);
                    const primaryLink = sanitizeExternalJobUrl(item.link);
                    const applyOptions: JobApplyOption[] = primaryLink
                        ? [
                              {
                                  label: item.easy_apply ? 'Glassdoor Easy Apply' : 'Glassdoor Jobs',
                                  url: primaryLink,
                                  isDirect: Boolean(item.easy_apply),
                              },
                          ]
                        : [];

                    const fallbackSearchUrl =
                        'https://www.google.com/search?q=' +
                        encodeURIComponent(`${titleStr} ${companyStr} Glassdoor jobs`);

                    const orgInfoParts: string[] = [];
                    if (item.rating != null) {
                        orgInfoParts.push(`Glassdoor Rating: ${item.rating}/5`);
                    }
                    if (item.easy_apply) {
                        orgInfoParts.push('Easy Apply Enabled');
                    }
                    if (organizationUrl) {
                        orgInfoParts.push(`Company Profile: ${organizationUrl}`);
                    }

                    const candidate: JobItem = {
                        id: `glassdoor-${item.job_id || uuidv4()}`,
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
                        postedAt: String(item.date || item.posted_at || 'Recently'),
                        applyUrl: primaryLink || fallbackSearchUrl,
                        ...(applyOptions.length > 0 ? { applyOptions } : {}),
                        ...(organizationUrl ? { organizationUrl } : {}),
                        description: descStr,
                        organizationInfo: orgInfoParts.join(' • ') || undefined,
                        source: 'Glassdoor Jobs',
                        status: 'scouted',
                        backgroundChecks: inferBackgroundChecksFromText(descStr),
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    };

                    const fp = getJobFingerprint(candidate);
                    if (!seenFingerprints.has(fp)) {
                        seenFingerprints.add(fp);
                        jobs.push(candidate);
                    }
                }

                const summaryText =
                    jobs.length > 0
                        ? formatScoutedJobsApiResultSummary('Glassdoor Jobs', jobs, radiusKm)
                        : '[Glassdoor Jobs Results — 0 Matching Listings]';

                const result: ApplicationProgrammingInterfaceResult<JobItem[]> = {
                    success: true,
                    organization: 'SerpApi',
                    api: 'Glassdoor Jobs',
                    sanitizedQuery: activeCleanQuery,
                    text: summaryText,
                    data: jobs,
                    warnings: [],
                };
                this.setCached('SerpApi', 'Glassdoor Jobs', initialCleanQuery, result, JOB_SEARCH_CACHE_TTL_MS);
                return result;
            } catch (err) {
                if (signal.aborted || (err as Error)?.name === 'AbortError') throw err;
                lastError = (err as Error).message;
            }
        }

        return {
            success: false,
            organization: 'SerpApi',
            api: 'Glassdoor Jobs',
            sanitizedQuery: activeCleanQuery,
            text: '',
            warnings: lastError ? [`Glassdoor Jobs failed: ${lastError}`] : [],
            error: lastError || 'Glassdoor Jobs failed',
        };
    }
}

const applicationProgrammingInterfaceEngine = new ApplicationProgrammingInterfaceEngine();

export function getApplicationProgrammingInterfaceEngine(): ApplicationProgrammingInterfaceEngine {
    return applicationProgrammingInterfaceEngine;
}