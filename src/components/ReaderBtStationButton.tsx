import React from 'react';
import { AlertTriangle, Bluetooth, PowerOff, X } from 'lucide-react';
import type { ReaderBtConnectionStatus } from '../services/sportidentReaderBt';

interface ReaderBtStationButtonProps {
  status: ReaderBtConnectionStatus;
  roleLabel: string;
  onConnect: () => Promise<void>;
  onDisconnect: () => Promise<void>;
}

export function ReaderBtStationButton({
  status,
  roleLabel,
  onConnect,
  onDisconnect,
}: ReaderBtStationButtonProps) {
  if (status.connected) {
    return (
      <button
        type="button"
        onClick={() => void onDisconnect()}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        title="Koppla från Reader BT"
      >
        <Bluetooth className="w-3.5 h-3.5 shrink-0" />
        <span>
          SI BT · {status.readerLabel ?? roleLabel}
        </span>
        <PowerOff className="w-3 h-3 shrink-0" />
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={!status.supported || status.connecting}
      onClick={() => void onConnect()}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium club-accent-btn disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
      title={
        status.supported
          ? 'Anslut SPORTident Reader BT'
          : 'Web Bluetooth stöds inte i denna webbläsare'
      }
    >
      <Bluetooth className="w-3.5 h-3.5 shrink-0" />
      <span>
        {status.connecting
          ? 'Ansluter SI BT...'
          : status.supported
            ? 'Anslut SI BT'
            : 'SI BT stöds inte'}
      </span>
    </button>
  );
}

export function ReaderBtErrorBanner({
  status,
  onClearError,
}: {
  status: ReaderBtConnectionStatus;
  onClearError: () => void;
}) {
  if (!status.error) return null;

  return (
    <div className="px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-lg flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <span className="font-medium">{status.error}</span>
      </div>
      <button
        type="button"
        onClick={onClearError}
        className="p-0.5 text-amber-700 dark:text-amber-300 hover:opacity-80"
        aria-label="Stäng meddelande"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
