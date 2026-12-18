import { useEffect, useRef, useState } from 'react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { ScanLine, X } from 'lucide-react';
export default function QRScanner({ onResult, onClose }) {
  const id = useRef(`reader-${Math.random().toString(36).slice(2)}`);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('Camera access needs HTTPS. Open the shared employee link on an HTTPS website (localhost works only on the same device).');
      return;
    }
    const scanner = new Html5QrcodeScanner(id.current, { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 }, false);
    scanner.render(text => { scanner.clear().catch(() => {}); onResult(text); }, err => { if (String(err).includes('NotAllowedError') || String(err).includes('NotAllowed')) setError('Camera permission is blocked. Allow camera access for this site in your browser settings.'); });
    return () => { scanner.clear().catch(() => {}); };
  }, [onResult]);
  return <div className="modal-backdrop" onClick={onClose}><div className="scanner-modal" onClick={e => e.stopPropagation()}><button className="icon-button modal-close" onClick={onClose}><X size={18}/></button><div className="eyebrow"><ScanLine size={14}/> CAMERA SCANNER</div><h2>Scan your invitation</h2><p>Hold the QR code inside the frame.</p><div id={id.current}/>{error && <p className="error-text">{error}</p>}</div></div>;
}
