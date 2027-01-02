// src/frontend_src/components/DownloadModal.tsx

import { useEffect, useState } from 'react';

const REPOSITORY = 'AqwamCreates/LoreReactor';
const RELEASES_URL = `https://github.com/${REPOSITORY}/releases`;

interface ReleaseAsset {
    name: string;
    browser_download_url: string;
    size: number;
}

interface Release {
    tag_name: string;
    assets: ReleaseAsset[];
}

type OsFamily = 'windows' | 'macos' | 'linux';

function detectClientOs(): OsFamily | null {
    if (typeof navigator === 'undefined') return null;
    const ua = navigator.userAgent.toLowerCase();
    if (/android|iphone|ipad|ipod/.test(ua)) return null;
    if (ua.includes('win')) return 'windows';
    if (ua.includes('mac')) return 'macos';
    if (ua.includes('linux')) return 'linux';
    return null;
}

function getAssetMeta(fileName: string): { platform: string; family: OsFamily; order: number } | null {
    if (/\.exe$/i.test(fileName)) return { platform: 'Windows (.exe)', family: 'windows', order: 1 };
    if (/\.msi$/i.test(fileName)) return { platform: 'Windows (.msi)', family: 'windows', order: 2 };
    if (/\.dmg$/i.test(fileName)) {
        const arch = /universal/i.test(fileName)
            ? 'Universal'
            : /(aarch64|arm64)/i.test(fileName)
              ? 'Apple Silicon'
              : 'Intel';
        return { platform: `macOS (${arch})`, family: 'macos', order: arch === 'Intel' ? 4 : 3 };
    }
    if (/\.AppImage$/i.test(fileName)) return { platform: 'Linux (.AppImage)', family: 'linux', order: 5 };
    if (/\.deb$/i.test(fileName)) return { platform: 'Linux (.deb)', family: 'linux', order: 6 };
    if (/\.rpm$/i.test(fileName)) return { platform: 'Linux (.rpm)', family: 'linux', order: 7 };
    return null;
}

export function DownloadModal({ onClose }: { onClose: () => void }) {
    const [release, setRelease] = useState<Release | null>(null);
    const [hasFailed, setHasFailed] = useState(false);
    const [showAllPlatforms, setShowAllPlatforms] = useState(false);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    useEffect(() => {
        const controller = new AbortController();
        (async () => {
            try {
                const res = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
                    signal: controller.signal,
                });
                if (res.status === 404) {
                    const listRes = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=1`, {
                        signal: controller.signal,
                    });
                    if (!listRes.ok) throw new Error(`GitHub responded with ${listRes.status}`);
                    const list: Release[] = await listRes.json();
                    if (!list[0]) throw new Error('No releases found');
                    setRelease(list[0]);
                    return;
                }
                if (!res.ok) throw new Error(`GitHub responded with ${res.status}`);
                setRelease(await res.json());
            } catch {
                if (!controller.signal.aborted) setHasFailed(true);
            }
        })();
        return () => controller.abort();
    }, []);

    const clientOs = detectClientOs();

    const allDownloads = (release?.assets ?? [])
        .flatMap((asset) => {
            const meta = getAssetMeta(asset.name);
            return meta ? [{ ...asset, ...meta }] : [];
        })
        .sort((a, b) => {
            const aMatch = a.family === clientOs ? 0 : 1;
            const bMatch = b.family === clientOs ? 0 : 1;
            return aMatch - bMatch || a.order - b.order;
        });

    const matchingDownloads = clientOs ? allDownloads.filter((d) => d.family === clientOs) : [];
    const hasFilteredSubset = matchingDownloads.length > 0 && matchingDownloads.length < allDownloads.length;
    const visibleDownloads = hasFilteredSubset && !showAllPlatforms ? matchingDownloads : allDownloads;

    const isLoading = !release && !hasFailed;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content"
                role="dialog"
                aria-modal="true"
                aria-label="Download the desktop app"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="modal-header">
                    <h2>
                        Desktop app{' '}
                        {release?.tag_name && (
                            <a
                                href={RELEASES_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ color: 'var(--accent)', textDecoration: 'none' }}
                                title="View release notes on GitHub"
                            >
                                {release.tag_name}
                            </a>
                        )}
                    </h2>
                    <button type="button" className="close-button" onClick={onClose} aria-label="Close">
                        ×
                    </button>
                </div>
                <div className="modal-body">
                    {isLoading && <p className="empty-state">Loading downloads…</p>}
                    {!isLoading && allDownloads.length === 0 && (
                        <p className="empty-state">
                            The downloads couldn’t be listed here. Get them from{' '}
                            <a
                                href={RELEASES_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ color: 'var(--accent)' }}
                            >
                                GitHub
                            </a>
                            .
                        </p>
                    )}
                    {visibleDownloads.length > 0 && (
                        <ul className="manager-list">
                            {visibleDownloads.map((asset) => (
                                <li key={asset.name}>
                                    <a
                                        className="manager-item"
                                        href={asset.browser_download_url}
                                        style={{ textDecoration: 'none', color: 'inherit' }}
                                    >
                                        <span className="manager-item-info">
                                            <span className="manager-item-title">
                                                {asset.platform} {asset.family === clientOs ? '★' : ''}
                                            </span>
                                            <span className="manager-item-sub">
                                                {asset.name} ({Math.round(asset.size / 1048576)} MB)
                                            </span>
                                        </span>
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                    {hasFilteredSubset && (
                        <button
                            type="button"
                            onClick={() => setShowAllPlatforms((prev) => !prev)}
                            style={{
                                marginTop: 10,
                                background: 'none',
                                border: 'none',
                                color: 'var(--accent)',
                                cursor: 'pointer',
                                padding: 0,
                                fontSize: '0.85rem',
                            }}
                        >
                            {showAllPlatforms ? 'Show only my OS' : `Other platforms (${allDownloads.length})`}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}