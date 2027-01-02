import { DateTime } from 'luxon';

const MESSAGE_TIMESTAMP_FORMAT = 'ccc, LLL d, yyyy, h:mm a';

/** Matches what `formatMessageTimestamp` writes, so a reply that copies it can be caught. */
export const MESSAGE_TIMESTAMP_PATTERN = String.raw`\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}, \d{1,2}:\d{2}\s?[AP]M\]`;

/** "[Fri, Jan 1, 2027, 6:31 PM]", or "" when the message has no usable time. */
export function formatMessageTimestamp(timestamp: number, timeZone: string): string {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
    const time = DateTime.fromMillis(timestamp, { zone: timeZone, locale: 'en-US' });
    return time.isValid ? `[${time.toFormat(MESSAGE_TIMESTAMP_FORMAT)}]` : '';
}

/**
 * Unified duration and elapsed-time formatting utility.
 */
export function formatDuration(ms: number, options?: { verbose?: boolean; includeDays?: boolean }): string {
    const totalSeconds = Math.floor(Math.abs(ms) / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];

    if (options?.includeDays && days > 0) {
        parts.push(options.verbose ? `${days} day${days !== 1 ? 's' : ''}` : `${days}d`);
    }
    if (hours > 0 || (options?.includeDays && days > 0)) {
        parts.push(options?.verbose ? `${hours} hour${hours !== 1 ? 's' : ''}` : `${hours}h`);
    }
    if (minutes > 0 || hours > 0 || (options?.includeDays && days > 0)) {
        parts.push(options?.verbose ? `${minutes} minute${minutes !== 1 ? 's' : ''}` : `${minutes}m`);
    }
    if (seconds > 0 || parts.length === 0) {
        parts.push(options?.verbose ? `${seconds} second${seconds !== 1 ? 's' : ''}` : `${seconds}s`);
    }

    return parts.join(options?.verbose ? ', ' : ' ');
}