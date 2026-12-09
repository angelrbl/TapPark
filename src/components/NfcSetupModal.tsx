'use client';

import { Check, Copy, Nfc, Share2, Smartphone, X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

interface NfcSetupModalProps {
  token: string;
  onClose: () => void;
}

interface WebNdefReader {
  write: (message: { records: Array<{ recordType: string; data: string }> }) => Promise<void>;
}

const subscribeNoop = () => () => {};

export default function NfcSetupModal({ token, onClose }: NfcSetupModalProps) {
  const origin = useSyncExternalStore(
    subscribeNoop,
    () => window.location.origin,
    () => '',
  );
  const supportsWebNfc = useSyncExternalStore(
    subscribeNoop,
    () => 'NDEFReader' in window,
    () => false,
  );
  const [copiedTarget, setCopiedTarget] = useState<'sticker' | 'share' | null>(null);
  const [writeStatus, setWriteStatus] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [isWriting, setIsWriting] = useState(false);

  const encodedToken = encodeURIComponent(token);
  const stickerUrl = origin ? `${origin}/?key=${encodedToken}&action=park` : '';
  const shareUrl = origin ? `${origin}/?key=${encodedToken}` : '';

  async function copyUrl(value: string, target: 'sticker' | 'share') {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      window.setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      setWriteError('Could not copy automatically. Please copy the link manually.');
    }
  }

  async function handleWebNfcWrite() {
    if (!stickerUrl) return;
    setWriteError(null);
    setWriteStatus('Hold your Android phone steady against the NFC sticker...');
    setIsWriting(true);

    try {
      const NdefCtor = (window as unknown as { NDEFReader: new () => WebNdefReader })
        .NDEFReader;
      const ndef = new NdefCtor();
      await ndef.write({
        records: [{ recordType: 'url', data: stickerUrl }],
      });
      setWriteStatus('NFC sticker programmed! Tap it anytime to save your car spot.');
    } catch (err) {
      setWriteStatus(null);
      setWriteError(
        err instanceof Error
          ? err.message
          : 'Could not write NFC tag. Make sure NFC is enabled on Android.',
      );
    } finally {
      setIsWriting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="NFC Sticker Setup and Family Sharing"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-800 bg-slate-900 p-5 pb-8 shadow-2xl sm:rounded-3xl sm:pb-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Nfc className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">NFC Sticker & Sharing</h2>
              <p className="text-xs text-slate-400">
                Works on both iPhone and Android
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Close setup modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                1. Private NFC Sticker Link
              </span>
              <button
                type="button"
                onClick={() => copyUrl(stickerUrl, 'sticker')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
              >
                {copiedTarget === 'sticker' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
            <p className="break-all rounded-xl bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-300">
              {stickerUrl || 'Loading URL...'}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Write this URL once to your car&apos;s NFC sticker. Tapping it opens TapPark,
              saves your current spot, and opens the notes sheet.
            </p>

            {supportsWebNfc && (
              <button
                type="button"
                disabled={isWriting || !stickerUrl}
                onClick={handleWebNfcWrite}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
              >
                <Nfc className="h-4 w-4" />
                {isWriting ? 'Waiting for NFC Sticker...' : 'Write to NFC Sticker Now'}
              </button>
            )}

            {writeStatus && (
              <p className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                {writeStatus}
              </p>
            )}
            {writeError && (
              <p className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {writeError}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Smartphone className="h-4 w-4 text-sky-400" />
              iPhone & NFC Tools Setup
            </div>
            <ol className="list-inside list-decimal space-y-1.5 text-xs leading-relaxed text-slate-300">
              <li>
                Install the free <strong>NFC Tools</strong> app from the App Store (or use
                the Android button above).
              </li>
              <li>
                Open <strong>Write → Add a record → URL / URI</strong> and paste the
                Private NFC Sticker Link.
              </li>
              <li>
                Tap <strong>Write</strong> and hold the top of your iPhone against the NFC
                sticker.
              </li>
              <li>
                Optional: In iPhone <strong>Shortcuts → Automation → NFC</strong>, set the
                tag to <strong>Open URLs</strong> to skip tapping the iOS banner.
              </li>
            </ol>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
                <Share2 className="h-3.5 w-3.5" />
                2. Share With Sister (View Link)
              </span>
              <button
                type="button"
                onClick={() => copyUrl(shareUrl, 'share')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
              >
                {copiedTarget === 'share' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
            <p className="break-all rounded-xl bg-slate-900 px-3 py-2 font-mono text-[11px] text-slate-300">
              {shareUrl || 'Loading URL...'}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Send this view-only bookmark link to your sister so she can check where the
              car is without overwriting your spot. When she taps the NFC sticker in the
              car, her Android will automatically update the shared spot too.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
