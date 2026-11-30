/**
 * Pure decorative architectural sonar signal field behind the marketing hero.
 * Bleeds cleanly from y = 0 behind the borderless transparent header without
 * obstructing contrast on the centered display headline.
 */
export function MarketingSonarBackdrop() {
  return (
    <div className="gm-mkt-sonar-backdrop" aria-hidden="true">
      <svg
        viewBox="0 0 1440 680"
        fill="none"
        preserveAspectRatio="xMidYMin slice"
        className="gm-mkt-sonar-svg"
      >
        <defs>
          <radialGradient id="gm-sonar-fade" cx="50%" cy="18%" r="58%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
            <stop offset="68%" stopColor="#FFFFFF" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
          <mask id="gm-sonar-mask">
            <rect width="1440" height="680" fill="url(#gm-sonar-fade)" />
          </mask>
        </defs>

        <g mask="url(#gm-sonar-mask)">
          {/* Concentric sonar range arcs radiating from the top horizon */}
          <circle cx="720" cy="40" r="220" stroke="rgba(255,255,255,0.065)" strokeWidth="1" />
          <circle cx="720" cy="40" r="380" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
          <circle cx="720" cy="40" r="560" stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
          <circle cx="720" cy="40" r="760" stroke="rgba(255,255,255,0.03)" strokeWidth="1" />

          {/* Subtle phosphor & cited-teal citation trajectories along the upper arcs */}
          <path
            d="M 358 158 A 380 380 0 0 1 564 -306"
            stroke="rgba(61,224,200,0.34)"
            strokeWidth="1.25"
          />
          <path
            d="M 1054 218 A 380 380 0 0 0 980 -238"
            stroke="rgba(197,240,74,0.32)"
            strokeWidth="1.25"
          />

          {/* Architectural vertical sightlines framing the central stage */}
          <line
            x1="220"
            y1="0"
            x2="220"
            y2="680"
            stroke="rgba(255,255,255,0.035)"
            strokeWidth="1"
          />
          <line x1="720" y1="0" x2="720" y2="112" stroke="rgba(255,255,255,0.05)" strokeWidth="1" />
          <line
            x1="1220"
            y1="0"
            x2="1220"
            y2="680"
            stroke="rgba(255,255,255,0.035)"
            strokeWidth="1"
          />

          {/* Precision calibration ticks at outer arc intersections */}
          <circle cx="358" cy="158" r="3" fill="#3DE0C8" fillOpacity="0.65" />
          <circle cx="1054" cy="218" r="3" fill="#C5F04A" fillOpacity="0.65" />
          <circle cx="220" cy="312" r="2.2" fill="#EEF2F0" fillOpacity="0.28" />
          <circle cx="1220" cy="312" r="2.2" fill="#EEF2F0" fillOpacity="0.28" />
        </g>
      </svg>
    </div>
  );
}
