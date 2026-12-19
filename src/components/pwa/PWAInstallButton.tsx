import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 text-[#E2C275] transition-colors hover:bg-[#C9A24B]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A24B] ${
          compact ? 'px-3 py-2 text-xs font-medium' : 'px-4 py-2.5 text-sm font-medium'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>Installer l’application</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-white/15 bg-white/5 text-[#F5F5F7] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A24B] ${
            compact ? 'px-3 py-2 text-xs font-medium' : 'px-4 py-2.5 text-sm font-medium'
          }`}
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>Installer sur iOS</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Guide d’installation sur iPhone ou iPad"
          >
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0F0F14] p-6 text-[#F5F5F7]">
              <div className="flex items-start justify-between gap-4">
                <h3 className="font-display text-xl font-semibold text-white">
                  Installer RESTAURANT ROUGE
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/5 hover:text-white"
                  aria-label="Fermer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#D4D4D8]">
                <li>1. Appuyez sur le bouton Partager dans la barre de Safari.</li>
                <li>2. Faites défiler vers le bas puis sélectionnez Sur l’écran d’accueil.</li>
                <li>3. Confirmez en appuyant sur Ajouter.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-6 w-full rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#DF2937]"
              >
                Fermer
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
