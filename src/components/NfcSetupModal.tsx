'use client';

import { Check, Copy, Nfc, Share2, X } from 'lucide-react';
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
      setWriteStatus('NFC sticker programmed. Tap it anytime to save your car spot.');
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
      className="fixed inset-0 z-[2000] flex items-end justify-center bg-[#111315]/45 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="NFC Sticker Setup and Family Sharing"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[#DFDDD6] bg-white p-5 pb-8 shadow-xl sm:rounded-2xl sm:pb-6">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#D8D5CD] sm:hidden" />

        <div className="mb-5 flex items-start justify-between border-b border-[#ECEAE3] pb-3.5">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#111315]">
              NFC Sticker & Sharing
            </h2>
            <p className="mt-0.5 text-xs text-[#6B7078]">
              Works with iPhone and Android
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6B7078] transition hover:bg-[#F4F3EF] hover:text-[#111315]"
            aria-label="Close setup modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3.5">
          <section className="rounded-xl border border-[#E5E3DC] bg-[#F8F7F4] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#111315]">
                1. Private NFC Sticker Link
              </span>
              <button
                type="button"
                onClick={() => copyUrl(stickerUrl, 'sticker')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDDD6] bg-white px-2.5 py-1 text-xs font-semibold text-[#111315] hover:bg-[#F4F3EF]"
              >
                {copiedTarget === 'sticker' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#15803D]" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
            <p className="break-all rounded-lg border border-[#E5E3DC] bg-white px-3 py-2 font-mono text-[11px] text-[#3A3E45]">
              {stickerUrl || 'Loading URL...'}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#5C6066]">
              Write this URL once to your car&apos;s NFC sticker. Tapping it opens TapPark
              and immediately saves your location; you can add floor or pillar notes
              afterward if needed.
            </p>

            {supportsWebNfc && (
              <button
                type="button"
                disabled={isWriting || !stickerUrl}
                onClick={handleWebNfcWrite}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0B5FFF] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#094ED8] disabled:opacity-60"
              >
                <Nfc className="h-4 w-4" />
                {isWriting ? 'Waiting for NFC Sticker...' : 'Write to NFC Sticker Now'}
              </button>
            )}

            {writeStatus && (
              <p className="mt-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#166534]">
                {writeStatus}
              </p>
            )}
            {writeError && (
              <p className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                {writeError}
              </p>
            )}
          </section>

          <section className="rounded-xl border border-[#E5E3DC] bg-white p-4">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#4A4E55]">
              iPhone Setup (NFC Tools)
            </h3>
            <ol className="list-inside list-decimal space-y-1.5 text-xs leading-relaxed text-[#4A4E55]">
              <li>
                Install <strong>NFC Tools</strong> from the App Store (or use the Android
                writer button above).
              </li>
              <li>
                Go to <strong>Write → Add a record → URL / URI</strong> and paste your
                Private NFC Sticker Link.
              </li>
              <li>
                Tap <strong>Write</strong> and hold the top of your iPhone against the NFC
                sticker.
              </li>
              <li>
                Optional: In iPhone <strong>Shortcuts → Automation → NFC</strong>, choose{' '}
                <strong>Open URLs</strong> to launch TapPark directly without tapping the
                banner.
              </li>
            </ol>
          </section>

          <section className="rounded-xl border border-[#E5E3DC] bg-[#F8F7F4] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#111315]">
                <Share2 className="h-3.5 w-3.5 text-[#0B5FFF]" />
                2. Share With Sister (View Link)
              </span>
              <button
                type="button"
                onClick={() => copyUrl(shareUrl, 'share')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDDD6] bg-white px-2.5 py-1 text-xs font-semibold text-[#111315] hover:bg-[#F4F3EF]"
              >
                {copiedTarget === 'share' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#15803D]" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </button>
            </div>
            <p className="break-all rounded-lg border border-[#E5E3DC] bg-white px-3 py-2 font-mono text-[11px] text-[#3A3E45]">
              {shareUrl || 'Loading URL...'}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#5C6066]">
              Send this bookmark link to your sister so she can see where the car is parked
              without overwriting the spot. Tapping the NFC sticker in the car from her
              Android also updates the shared spot.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
