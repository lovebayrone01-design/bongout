import React, { useEffect } from 'react';
import { BRAND_LOGO_URL, LOGIN_BACKGROUND_URL } from '../../lib/format';
import { recordOfflineBootMetadata } from '../../lib/db-local';

interface SplashScreenProps {
  onComplete: () => void;
  onPreloadTasks: () => Promise<void>;
}

const SPLASH_DURATION_MS = 10_000;

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onComplete,
  onPreloadTasks,
}) => {
  useEffect(() => {
    let active = true;

    // Preload critical images (logo + CHEZ LE BOSS login backdrop)
    const preloadImage = (src: string) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    };
    preloadImage(BRAND_LOGO_URL);
    preloadImage(LOGIN_BACKGROUND_URL);

    // Preload local IndexedDB metadata & session verification silently in parallel
    void recordOfflineBootMetadata();
    void onPreloadTasks().catch(() => {});

    // Hold strictly for exactly 10 seconds before transitioning
    const timer = window.setTimeout(() => {
      if (active) {
        onComplete();
      }
    }, SPLASH_DURATION_MS);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [onComplete, onPreloadTasks]);

  return (
    <main
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#070709]"
      aria-label="RESTAURANT ROUGE"
    >
      {/* Subtle warm gold & deep crimson ambient halo behind the official logo */}
      <div
        aria-hidden="true"
        className="animate-rr-glow pointer-events-none absolute h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(201,162,75,0.20)_0%,rgba(200,30,43,0.12)_42%,transparent_72%)] blur-2xl sm:h-[540px] sm:w-[540px]"
      />

      {/* ONLY the official RESTAURANT ROUGE logo centered on deep black */}
      <img
        src={BRAND_LOGO_URL}
        alt="RESTAURANT ROUGE"
        referrerPolicy="no-referrer"
        className="animate-rr-logo relative z-10 h-auto w-[72vw] max-w-[380px] select-none object-contain drop-shadow-[0_24px_60px_rgba(0,0,0,0.85)] sm:max-w-[440px]"
      />
    </main>
  );
};
