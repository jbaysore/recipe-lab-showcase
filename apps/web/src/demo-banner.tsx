import { isDemoBuild } from './demo';

/**
 * Persistent demo marker so the kitchen cannot be mistaken for the live pantry,
 * including when opened outside the Hub iframe.
 */
export function DemoBanner() {
  if (!isDemoBuild()) return null;

  return (
    <>
      <div className="demo-banner-stripe" aria-hidden />
      <div className="demo-banner" role="status" aria-live="polite">
        <span className="demo-banner-label">DEMO</span>
        <span>Sandbox kitchen — not your real recipes</span>
      </div>
    </>
  );
}
