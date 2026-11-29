import { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';

export function BarcodeScanner({
  onDetected,
  onClose,
}: {
  onDetected(code: string): void;
  onClose(): void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;
    let cleanup: (() => void) | undefined;

    async function start() {
      try {
        if ('BarcodeDetector' in window) {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
          video!.srcObject = stream;
          await video!.play();
          const Detector = window.BarcodeDetector!;
          const detector = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
          cleanup = () => stream.getTracks().forEach((track) => track.stop());
          const scan = async () => {
            if (stopped) return;
            const results = await detector.detect(video!);
            const code = results[0]?.rawValue;
            if (code) {
              stopped = true;
              cleanup?.();
              onDetected(code);
              return;
            }
            requestAnimationFrame(scan);
          };
          requestAnimationFrame(scan);
          return;
        }

        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = new BrowserMultiFormatReader();
        let stopReader = () => {};
        const controls = await reader.decodeFromVideoDevice(undefined, video!, (result) => {
          if (!result || stopped) return;
          stopped = true;
          stopReader();
          onDetected(result.getText());
        });
        stopReader = () => controls.stop();
        cleanup = stopReader;
        if (stopped) cleanup();
      } catch (cause) {
        setError(
          cause instanceof Error && cause.name === 'NotAllowedError'
            ? 'Camera permission was not granted. Enter the barcode manually.'
            : 'The camera scanner is unavailable. Enter the barcode manually.',
        );
      }
    }

    void start();
    return () => {
      stopped = true;
      cleanup?.();
    };
  }, [onDetected]);

  return (
    <div className="dialog-backdrop scanner-backdrop" role="presentation">
      <section className="scanner-dialog" role="dialog" aria-modal="true" aria-label="Scan barcode">
        <button className="dialog-close" onClick={onClose} aria-label="Close scanner">
          <X size={20} />
        </button>
        <div className="scanner-title">
          <Camera size={20} />
          <span>Point at the product barcode</span>
        </div>
        <div className="scanner-viewport">
          <video ref={videoRef} muted playsInline />
          <span className="scanner-line" />
        </div>
        {error && <p className="form-error">{error}</p>}
        <button className="secondary-button wide" onClick={onClose}>
          Enter manually
        </button>
      </section>
    </div>
  );
}

declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => {
      detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
    };
  }
}
