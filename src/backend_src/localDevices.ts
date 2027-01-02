// LoreReactor/src/backend_src/localDevices.ts
// In-house replacement for the `local-devices` package, which pulled in
// vulnerable versions of `get-ip-range` and `ip`. Reads the OS ARP cache.

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

export interface LocalDevice {
    name: string;
    ip: string;
    mac: string;
}

const runFile = promisify(execFile);

// macOS and Linux `arp -a`: "router.lan (192.168.1.1) at 0:1c:42:0:0:8 on en0"
const UNIX_ROW = /^(\S+) \(((?:\d{1,3}\.){3}\d{1,3})\) at ((?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2})(?:\s|$)/i;
// Windows `arp -a`: "  192.168.1.1     aa-bb-cc-dd-ee-ff     dynamic"
const WINDOWS_ROW = /^\s*((?:\d{1,3}\.){3}\d{1,3})\s+((?:[0-9a-f]{2}-){5}[0-9a-f]{2})(?:\s|$)/i;
// Linux /proc/net/arp: IP, HW type, flags, HW address, ...
const PROC_ROW = /^((?:\d{1,3}\.){3}\d{1,3})\s+0x[0-9a-f]+\s+0x([0-9a-f]+)\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\s/i;

function normalizeMac(mac: string): string {
    return mac.split(/[:-]/).map((octet) => octet.padStart(2, '0').toLowerCase()).join(':');
}

// Skips empty, broadcast and multicast entries, which are not devices.
function isDeviceMac(mac: string): boolean {
    return mac !== '00:00:00:00:00:00' && (Number.parseInt(mac.slice(0, 2), 16) & 1) === 0;
}

function parseRow(line: string): LocalDevice | null {
    const unix = UNIX_ROW.exec(line);
    if (unix) return { name: unix[1], ip: unix[2], mac: normalizeMac(unix[3]) };

    const windows = WINDOWS_ROW.exec(line);
    if (windows) return { name: '?', ip: windows[1], mac: normalizeMac(windows[2]) };

    const proc = PROC_ROW.exec(line);
    // Flag 0x2 marks a completed entry.
    if (proc && (Number.parseInt(proc[2], 16) & 0x2) !== 0) {
        return { name: '?', ip: proc[1], mac: normalizeMac(proc[3]) };
    }

    return null;
}

export function parseArpTable(output: string): LocalDevice[] {
    const devices = new Map<string, LocalDevice>();

    for (const line of output.split(/\r?\n/)) {
        const device = parseRow(line);
        if (device && isDeviceMac(device.mac)) devices.set(device.ip, device);
    }

    return [...devices.values()];
}

export async function findDevices(): Promise<LocalDevice[]> {
    try {
        // Fixed command and arguments, no shell.
        const { stdout } = await runFile('arp', ['-a'], { timeout: 30_000, windowsHide: true });
        return parseArpTable(stdout);
    } catch (error) {
        // Many Linux distributions no longer ship `arp`.
        if (process.platform !== 'linux') throw error;
        return parseArpTable(await readFile('/proc/net/arp', 'utf8'));
    }
}
