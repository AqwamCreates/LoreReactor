// src/backend_src/desktopNotification.ts
// Desktop notifications through the tools each OS already has, so no notifier binary is bundled.
import { execFile } from 'node:child_process';

// The text is read from environment variables, so it is never parsed as PowerShell code.
const WINDOWS_SCRIPT = [
    '$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]',
    '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
    "$nodes = $xml.GetElementsByTagName('text')",
    '$null = $nodes.Item(0).AppendChild($xml.CreateTextNode($env:LOREREACTOR_NOTIFY_TITLE))',
    '$null = $nodes.Item(1).AppendChild($xml.CreateTextNode($env:LOREREACTOR_NOTIFY_MESSAGE))',
    "$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
    '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($xml))',
].join('; ');

export function showDesktopNotification(title: string, message: string, done: (error: Error | null) => void): void {
    const options = {
        timeout: 10_000,
        windowsHide: true,
        env: { ...process.env, LOREREACTOR_NOTIFY_TITLE: title, LOREREACTOR_NOTIFY_MESSAGE: message },
    };

    if (process.platform === 'win32') {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], options, done);
    } else if (process.platform === 'darwin') {
        execFile('osascript', [
            '-e', 'on run argv',
            '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "default"',
            '-e', 'end run',
            '--', title, message,
        ], options, done);
    } else {
        execFile('notify-send', ['--app-name=LoreReactor', '--', title, message], options, done);
    }
}
