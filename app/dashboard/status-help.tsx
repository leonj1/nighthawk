"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { latestCheckTime, relativeCheckTime } from "../lib/check-time";
import { healthSummary, statusLabels, type Platform } from "../lib/status";

export function InfoButton({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        container.current?.querySelector("button")?.focus();
      }
    };
    const closeOnOutside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("pointerdown", closeOnOutside);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("pointerdown", closeOnOutside);
    };
  }, [open]);

  return (
    <div className="status-info" ref={container} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        aria-label={label}
        className="status-info-button"
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        i
      </button>
      {open ? (
        <div className="status-info-popover" id={id} role="region" aria-label={label} tabIndex={0}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

function LastUpdated({ timestamp }: { timestamp?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!timestamp) return <span>Awaiting checks</span>;
  return (
    <time dateTime={timestamp} title={new Date(timestamp).toLocaleString()}>
      Last updated {relativeCheckTime(timestamp, now)}
    </time>
  );
}

export function StatusSummary({ platforms }: { platforms: Platform[] }) {
  const totals = healthSummary(platforms);
  return (
    <div className="status-summary">
      <ul className="status-legend" aria-label="Health of all platforms">
        {(["healthy", "partial", "critical", "unknown"] as const).map((health) => (
          <li key={health}>
            <span aria-hidden="true" className={`status-swatch status-swatch--${health}`} />
            <strong>{totals[health]}</strong> {statusLabels[health]}
          </li>
        ))}
      </ul>
      <div className="status-updated">
        <LastUpdated timestamp={latestCheckTime(platforms)} />
        <InfoButton label="How status works">
          <p><strong>Fully healthy</strong> means every instance is online. Recovered platforms were down within the last three checks and are now fully healthy.</p>
          <p><strong>Partial failure</strong> means at least one instance is online and another is offline. <strong>Down</strong> means every instance is offline.</p>
          <p><strong>Unchecked</strong> means there are too few confirmed results to classify the platform.</p>
          <p>Health checks run every 2 seconds. HTTP 2xx responses are healthy. An instance goes offline after two consecutive failed checks and recovers after one successful check.</p>
          <p>Days count from recovery after a full outage, or from when monitoring began if there was no outage.</p>
          <p>Uptime is the share of checks that succeeded in the last 30 days. Unknown results are not counted. The number beside the percentage counts days in the window with at least one check.</p>
        </InfoButton>
      </div>
    </div>
  );
}
