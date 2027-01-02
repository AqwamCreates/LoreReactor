// src/frontend_src/components/SecurityModal.tsx

import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { localAddress } from '../../configurations';
import { useToast } from '../contexts/ToastContext';
import type { AuthStatus, PairedDevice } from '../types';
import { getAuthStatus, getPairedDevices, getPairingTicket, removePairedDevice } from '../utilities/deviceAuthorization';
import '../main.css';

export function SecurityModal({ onClose }: { onClose: () => void }) {
    const { addToast } = useToast();
    const [status, setStatus] = useState<AuthStatus | null>(null);
    const [devices, setDevices] = useState<PairedDevice[]>([]);
    const [link, setLink] = useState('');
    const [confirmingId, setConfirmingId] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [tab, setTab] = useState<'add' | 'devices'>('add');
    const knownIds = useRef<Set<string> | null>(null);
    // The built desktop app has no web page for a phone to open. Browsers and `tauri dev` do.
    const hasWebServer = window.location.protocol === 'http:' && window.location.port !== '';

    const refresh = useCallback(async () => {
        try {
            const next = await getAuthStatus();
            setStatus(next);
            if (next.isHost) {
                const { token } = await getPairingTicket();
                setLink(`${localAddress}:${window.location.port}${window.location.pathname}#pair=${token}`);
                const list = await getPairedDevices();
                const known = knownIds.current;
                if (known) list.filter(device => !known.has(device.id)).forEach(device => addToast(`${device.name} paired`, 'success'));
                knownIds.current = new Set(list.map(device => device.id));
                setDevices(list);
            }
            setError('');
        } catch (e) {
            console.debug('[SecurityModal] Request failed:', e);
            setError('Cannot reach the server. Check that it is running on the host computer.');
        }
    }, [addToast]);

    // Polling shows a newly paired device, and swaps in a fresh QR code once one is used or expires.
    useEffect(() => {
        void refresh();
        const timer = setInterval(() => void refresh(), 2000);
        return () => clearInterval(timer);
    }, [refresh]);

    const remove = async (id: string) => {
        setConfirmingId(null);
        try {
            await removePairedDevice(id);
        } catch (e) {
            console.debug('[SecurityModal] Could not remove the device:', e);
            addToast('Could not remove the device', 'error');
        }
        await refresh();
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '480px' }}>
                <div className="modal-header">
                    <h2>Device Security</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Close</button>
                    </div>
                </div>

                {status?.isHost && (
                    <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                        <button type="button" onClick={() => setTab('add')} className={`entity-tab-button ${tab === 'add' ? 'entity-tab-button-active' : ''}`}>📱 Add a device</button>
                        <button type="button" onClick={() => setTab('devices')} className={`entity-tab-button ${tab === 'devices' ? 'entity-tab-button-active' : ''}`}>💻 Paired devices</button>
                    </div>
                )}

                {/* The fixed minimum height stops the modal jumping when switching tabs. */}
                <div className="modal-body editor-modal-body" style={status?.isHost ? { minHeight: 380 } : undefined}>
                    {error && <div className="empty-state" role="alert">{error}</div>}
                    {!status && !error && <div className="empty-state">Checking this device…</div>}

                    {status?.isHost && tab === 'add' && (
                        <div className="editor-section">
                            {!hasWebServer ? (
                                <div className="editor-field-hint">The built desktop app serves no web page, so a phone has nothing to open. Start LoreReactor with the website script to add a device.</div>
                            ) : link && (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                                    <QRCodeSVG value={link} size={220} marginSize={3} title="Pairing QR code" style={{ borderRadius: 8 }} />
                                    <div style={{ fontSize: '0.75rem', textAlign: 'center' }}>Scan with your phone’s camera. Each code works once.</div>
                                    <div className="editor-field-hint">No camera? Open this link on the other device:</div>
                                    <input className="editor-input" readOnly value={link} aria-label="Pairing link" onFocus={e => e.target.select()} />
                                </div>
                            )}
                        </div>
                    )}

                    {status?.isHost && tab === 'devices' && (
                        <div className="editor-section">
                            {devices.length === 0 ? (
                                <div className="empty-state">No devices paired yet</div>
                            ) : (
                                <ul className="manager-list">
                                    {devices.map(device => (
                                        <li key={device.id} className="manager-item">
                                            <div className="manager-item-main">
                                                <div className="manager-item-info">
                                                    <div className="manager-item-title">{device.name}</div>
                                                    <div className="manager-item-sub">Added {new Date(device.createdAt).toLocaleDateString()}</div>
                                                </div>
                                            </div>
                                            <div className="manager-item-actions">
                                                {confirmingId === device.id ? (
                                                    <div className="delete-confirm-group">
                                                        <button type="button" className="toolbar-button delete-confirm-button" aria-label="Confirm removal" onClick={() => void remove(device.id)}>✓</button>
                                                        <button type="button" className="toolbar-button delete-cancel-button" aria-label="Cancel" onClick={() => setConfirmingId(null)}>✕</button>
                                                    </div>
                                                ) : (
                                                    <button type="button" className="manager-item-button" title="Remove device" onClick={() => setConfirmingId(device.id)}>🗑️</button>
                                                )}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {status && !status.isHost && (
                        <div className="empty-state">
                            {status.isPaired ? 'This device is paired. Remove it from the computer running LoreReactor.' : (
                                <>
                                    This device is not paired. The QR code shows on the computer running LoreReactor: scan it with your phone, or open its link on this device.
                                    <div className="editor-field-hint">The server sees this device as {status.address}.</div>
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
