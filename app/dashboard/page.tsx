"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";

import { dashboardDetails, daysSinceOutage, sortDashboardPlatforms, statusLabels, type DashboardSort, type Platform } from "../lib/status";

import { usePlatforms, savePlatforms } from "../lib/use-platforms";
import { healthUrl } from "../lib/health-url";
import { uptimeCoverageDays, uptimeSummary } from "../lib/uptime";
import { RecentIncidents } from "./recent-incidents";
import { StatusSummary } from "./status-help";

function hostnameFromInput(value: string) {
  const candidate = value.trim();

  if (!candidate || /\s/.test(candidate)) {
    return null;
  }

  try {
    const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
    return url.hostname.includes(".") ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

function instanceUrlFromInput(value: string) {
  const candidate = value.trim();

  if (!candidate || /\s/.test(candidate)) {
    return null;
  }

  try {
    const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
    return url.hostname.includes(".") ? url.href.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

const focusableSelector = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
].join(", ");

function focusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (element) => !element.hidden && element.getAttribute("aria-hidden") !== "true" && element.tabIndex >= 0,
  );
}

function trapFocus(container: HTMLElement, activeElement: Element | null, shiftKey: boolean) {
  const focusable = focusableElements(container);
  if (!focusable.length) {
    container.focus();
    return true;
  }

  const currentIndex = activeElement ? focusable.indexOf(activeElement as HTMLElement) : -1;
  if (shiftKey) {
    if (currentIndex <= 0) {
      focusable[focusable.length - 1].focus();
      return true;
    }
    return false;
  }

  if (currentIndex === -1 || currentIndex === focusable.length - 1) {
    focusable[0].focus();
    return true;
  }
  return false;
}

function PlatformCard({ platform, now }: { platform: Platform; now: number }) {
  const { status, online, unchecked } = dashboardDetails(platform);
  const total = platform.instances.length;
  const availability = [
    total === 0 && "No instances",
    unchecked < total && `${online}/${total} online`,
    unchecked > 0 && `${unchecked} unchecked`,
  ].filter(Boolean).join(" · ");
  const days = daysSinceOutage(platform, now);
  const dayLabel = days === 1 ? "day since outage" : "days since outage";
  const uptime = uptimeSummary(platform.platformUptime, now);
  const uptimeClass = uptime.meetsTarget === null ? "none" : uptime.meetsTarget ? "ok" : "below";
  const description = [
    platform.name, statusLabels[status], availability, `${days} ${dayLabel}`,
    uptime.label, uptime.coverage, uptime.provisional && "provisional",
  ].filter(Boolean).join(", ");

  return (
    <article className="platform-card-container">
      <Link
        aria-label={`View instances for ${description}`}
        className="platform-card"
        href={`/instances/${encodeURIComponent(platform.id)}`}
        title={description}
      >
        <div className={`platform-tile platform-tile--${status}`}>
          {days}
          <span>{dayLabel}</span>
        </div>
        <h2>{platform.name}</h2>
        <p className={`platform-online platform-online--${status}`}>
          {availability}{status === "warning" && " · Recovered"}
        </p>
        <p className={`platform-uptime platform-uptime--${uptimeClass}`}>
          {uptime.label}
          {uptime.coverage && platform.platformUptime && ` · ${uptimeCoverageDays(platform.platformUptime, now)}d`}
          {uptime.provisional && " · provisional"}
        </p>
      </Link>
    </article>
  );
}

export default function Dashboard() {
  const { platforms: createdPlatforms, setPlatforms: setCreatedPlatforms, error } = usePlatforms();
  const [healthPaths, setHealthPaths] = useState([""]);
  const [saving, setSaving] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [platformName, setPlatformName] = useState("");
  const [instances, setInstances] = useState([""]);
  const [formError, setFormError] = useState("");
  const [sort, setSort] = useState<DashboardSort>("status");
  const [platformFilter, setPlatformFilter] = useState("");
  const dialogRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement>(null);

  const openDialog = (opener: HTMLElement) => {
    openerRef.current = opener;
    setIsDialogOpen(true);
  };

  const closeDialog = () => {
    setIsDialogOpen(false);
    setPlatformName("");
    setInstances([""]);
    setHealthPaths([""]);
    setFormError("");
    openerRef.current?.focus();
  };

  useEffect(() => {
    if (!isDialogOpen) {
      return;
    }

    const handleDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeDialog();
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        if (trapFocus(dialogRef.current, document.activeElement, event.shiftKey)) {
          event.preventDefault();
        }
      }
    };

    window.addEventListener("keydown", handleDialogKeyDown);
    return () => window.removeEventListener("keydown", handleDialogKeyDown);
  }, [isDialogOpen]);

  const updateInstance = (index: number, value: string) => {
    setInstances((current) =>
      current.map((instance, instanceIndex) =>
        instanceIndex === index ? value : instance,
      ),
    );
  };

  const removeInstance = (index: number) => {
    setHealthPaths((current) => current.filter((_, instanceIndex) => instanceIndex !== index));
    setInstances((current) => current.filter((_, instanceIndex) => instanceIndex !== index));
  };

  const createPlatform = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const hostname = hostnameFromInput(platformName);
    const normalizedInstances = instances.map(instanceUrlFromInput);

    if (!hostname) {
      setFormError("Enter a valid platform domain, such as example.com.");
      return;
    }

    if (normalizedInstances.some((instance) => !instance)) {
      setFormError("Enter a valid URL or hostname for every instance.");
      return;
    }

    if (new Set(normalizedInstances).size !== normalizedInstances.length) {
      setFormError("Each instance URL must be unique.");
      return;
    }

    if (createdPlatforms.some((platform) => platform.name === hostname)) {
      setFormError("That platform already exists.");
      return;
    }

    let healthUrls: Record<string, string>;
    try {
      healthUrls = Object.fromEntries(normalizedInstances.map((instance, index) => [instance!, healthUrl(instance!, healthPaths[index])]));
    } catch {
      setFormError("Enter an HTTP(S) health-check URL or a path such as /health.");
      return;
    }

    const platform: Platform = {
      id: crypto.randomUUID(),
      name: hostname,
      instances: normalizedInstances as string[],
      healthUrls,
    };
    setSaving(true);
    try {
      setCreatedPlatforms(await savePlatforms([platform]));
      closeDialog();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Unable to save platform.");
    } finally { setSaving(false); }
  };

  const now = Date.now();
  const filter = platformFilter.trim().toLowerCase();
  const platforms = sortDashboardPlatforms(
    createdPlatforms.filter((platform) => platform.name.toLowerCase().includes(filter)),
    sort,
  );

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="dashboard-brand" href="/dashboard" aria-label="Nighthawk dashboard">
          <span className="dashboard-brand-mark" aria-hidden="true">N</span>
          <span>Nighthawk</span>
        </Link>
        <button className="create-platform-button" onClick={(event) => openDialog(event.currentTarget)} type="button">
          <span aria-hidden="true">+</span>
          Create platform
        </button>
      </header>

      <StatusSummary platforms={createdPlatforms} />
      <div className="dashboard-content">
        <section className="platforms" aria-labelledby="platforms-heading">
          <div className="platforms-heading">
            <h1 id="platforms-heading">Platforms</h1>
            <span aria-live="polite">
              {filter ? `${platforms.length} of ${createdPlatforms.length} shown` : `${createdPlatforms.length} total`}
            </span>
          </div>
          <div className="platform-controls">
            <div className="platform-filter">
              <label htmlFor="platform-filter">Filter by platform name</label>
              <div className="platform-filter-controls">
                <input
                  id="platform-filter"
                  type="search"
                  placeholder="Type a platform name…"
                  value={platformFilter}
                  onChange={(event) => setPlatformFilter(event.target.value)}
                />
                {platformFilter ? (
                  <button type="button" onClick={() => setPlatformFilter("")}>Clear</button>
                ) : null}
              </div>
            </div>
            <div className="platform-sort">
              <label htmlFor="platform-sort">Sort by</label>
              <select
                id="platform-sort"
                value={sort}
                onChange={(event) => setSort(event.target.value as DashboardSort)}
              >
                <option value="alphabetical">Alphabetical (A–Z)</option>
                <option value="status">Status (worst first)</option>
                <option value="sla-ascending">SLA (ascending)</option>
                <option value="sla-descending">SLA (descending)</option>
              </select>
            </div>
          </div>
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          {filter && !platforms.length && !error ? (
            <p className="platform-filter-empty" role="status">No platforms match your search.</p>
          ) : null}
          <div className="platform-grid" aria-label="Platform status overview">
            {platforms.map((platform) => (
              <PlatformCard key={platform.id} platform={platform} now={now} />
            ))}
          </div>
        </section>
        <RecentIncidents platforms={createdPlatforms} error={error} />
      </div>

      {isDialogOpen ? (
        <div className="dialog-backdrop" onMouseDown={(event) => {
          if (event.currentTarget === event.target) closeDialog();
        }}>
          <section
            aria-labelledby="create-platform-heading"
            aria-modal="true"
            className="platform-dialog"
            ref={dialogRef}
            role="dialog"
            tabIndex={-1}
          >
            <div className="dialog-heading">
              <div>
                <p className="dialog-eyebrow">New platform</p>
                <h2 id="create-platform-heading">Create a platform</h2>
              </div>
              <button aria-label="Close dialog" className="dialog-close" onClick={closeDialog} type="button">
                ×
              </button>
            </div>
            <p className="dialog-description">
              A platform groups the deployed instances that serve the same site.
            </p>

            <form className="platform-form" onSubmit={createPlatform}>
              <label htmlFor="platform-domain">Platform domain</label>
              <input
                autoFocus
                id="platform-domain"
                onChange={(event) => setPlatformName(event.target.value)}
                placeholder="example.com"
                type="text"
                value={platformName}
              />

              <div className="instance-field-heading">
                <label htmlFor="instance-0">Instances</label>
                <button
                  className="add-instance-button"
                  onClick={() => { setInstances((current) => [...current, ""]); setHealthPaths((current) => [...current, ""]); }}
                  type="button"
                >
                  + Add instance
                </button>
              </div>
              <p className="field-hint">Add each deployment URL and an optional health-check path or full URL. Leave blank to check the deployment URL.</p>

              <div className="instance-fields">
                {instances.map((instance, index) => (
                  <div className="instance-field" key={index}>
                    <input
                      aria-label={`Instance ${index + 1} URL`}
                      id={`instance-${index}`}
                      onChange={(event) => updateInstance(index, event.target.value)}
                      placeholder={`us-east-${index + 1}.example.com`}
                      type="text"
                      value={instance}
                    />
                    <input
                      aria-label={`Instance ${index + 1} health-check URL or path`}
                      onChange={(event) => setHealthPaths((current) => current.map((path, i) => i === index ? event.target.value : path))}
                      placeholder="/health (optional)"
                      type="text"
                      value={healthPaths[index]}
                    />
                    {instances.length > 1 ? (
                      <button
                        aria-label={`Remove instance ${index + 1}`}
                        className="remove-instance-button"
                        onClick={() => removeInstance(index)}
                        type="button"
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>

              {formError ? <p className="form-error" role="alert">{formError}</p> : null}

              <div className="dialog-actions">
                <button className="cancel-button" onClick={closeDialog} type="button">Cancel</button>
                <button className="submit-platform-button" disabled={saving} type="submit">{saving ? "Saving…" : "Create platform"}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </main>
  );
}
