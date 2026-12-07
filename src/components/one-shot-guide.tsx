"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Wand2,
  X,
  Zap,
} from "lucide-react";

export type OneShotMode = "cloud" | "cloud-prompts" | "flow";

export interface OneShotGuideProps {
  surface: "catalog" | "settings";
  defaultMode: OneShotMode;
  scenesEnabled?: boolean;
  cloudCopyEnabled?: boolean;
  onModeChange?: (mode: OneShotMode) => void;
  onDismiss?: () => void;
}

function resolveGuideMode(
  mode: OneShotMode,
  scenesEnabled: boolean,
  cloudCopyEnabled: boolean
): OneShotMode {
  if (mode === "cloud" && !scenesEnabled) return "flow";
  if (mode === "cloud-prompts" && !cloudCopyEnabled) return "flow";
  return mode;
}

interface GuideStep {
  title: string;
  body: React.ReactNode;
}

export function OneShotGuide({
  surface,
  defaultMode,
  scenesEnabled = true,
  cloudCopyEnabled = true,
  onModeChange,
  onDismiss,
}: OneShotGuideProps) {
  const baseId = useId();
  const cloudTabId = `${baseId}-cloud-tab`;
  const cloudPromptsTabId = `${baseId}-cloud-prompts-tab`;
  const flowTabId = `${baseId}-flow-tab`;

  const resolvedDefault = resolveGuideMode(
    defaultMode,
    scenesEnabled,
    cloudCopyEnabled
  );
  const [activeTab, setActiveTab] = useState<OneShotMode>(resolvedDefault);
  const [isOpen, setIsOpen] = useState<boolean>(true);

  const cloudTabRef = useRef<HTMLButtonElement>(null);
  const cloudPromptsTabRef = useRef<HTMLButtonElement>(null);
  const flowTabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setActiveTab(resolveGuideMode(defaultMode, scenesEnabled, cloudCopyEnabled));
  }, [defaultMode, scenesEnabled, cloudCopyEnabled]);

  function selectTab(nextMode: OneShotMode) {
    setActiveTab(nextMode);
    onModeChange?.(nextMode);
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const modes: OneShotMode[] = ["cloud", "cloud-prompts", "flow"];
    const currentIndex = modes.indexOf(activeTab);
    let nextMode: OneShotMode | null = null;
    if (e.key === "ArrowRight") {
      nextMode = modes[(currentIndex + 1) % modes.length];
    } else if (e.key === "ArrowLeft") {
      nextMode = modes[(currentIndex - 1 + modes.length) % modes.length];
    } else if (e.key === "Home") {
      nextMode = modes[0];
    } else if (e.key === "End") {
      nextMode = modes[modes.length - 1];
    }
    if (!nextMode) return;

    e.preventDefault();
    selectTab(nextMode);
    const targetRef =
      nextMode === "cloud"
        ? cloudTabRef.current
        : nextMode === "cloud-prompts"
        ? cloudPromptsTabRef.current
        : flowTabRef.current;
    targetRef?.focus();
    targetRef?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  const workerTutorialHref =
    surface === "catalog" ? "/settings#worker-tutorial" : "#worker-tutorial";

  const cloudSteps: GuideStep[] = [
    {
      title: "Add Products",
      body: (
        <>
          Paste AliExpress URLs (with the Chrome Extension) or drop/paste raw
          photos in{" "}
          <Link href="/harvest" className="font-bold text-accent-text underline">
            Add Products
          </Link>
          .
        </>
      ),
    },
    {
      title: "Click One-Shot in Catalog",
      body: (
        <>
          Select the <strong>Cloud</strong> tab on the dark Catalog toolbar and
          click <strong>One-Shot Unbuilt (Cloud)</strong> (or check specific
          rows for <strong>Auto-Build (Cloud)</strong>).
        </>
      ),
    },
    {
      title: "Review & Approve in Studio",
      body: (
        <>
          Open any item in <strong>Studio</strong> to verify title, 13 tags,
          quotation price, and click <strong>Approve</strong> on your favorite{" "}
          <code>0 EXIF / 0 C2PA</code> scenes.
        </>
      ),
    },
    {
      title: "Sync or Download ZIP",
      body: (
        <>
          Go to{" "}
          <Link href="/sheets" className="font-bold text-accent-text underline">
            Sheets &amp; Export
          </Link>{" "}
          (or the Studio footer) to <strong>Sync to Sheet</strong> or download
          the <strong>Listing Pack (.zip)</strong>.
        </>
      ),
    },
  ];

  const cloudPromptsSteps: GuideStep[] = [
    {
      title: "Add Products",
      body: (
        <>
          Paste AliExpress URLs (with the Chrome Extension) or drop/paste raw
          photos in{" "}
          <Link href="/harvest" className="font-bold text-accent-text underline">
            Add Products
          </Link>
          . No terminal worker needed.
        </>
      ),
    },
    {
      title: "One-Shot Copy + Prompts",
      body: (
        <>
          Pick <strong>Cloud Prompts</strong> on the dark Catalog toolbar and
          click <strong>One-Shot Unbuilt (Cloud Prompts)</strong> (~6 credits
          per item — skips 164-cr AI image rendering).
        </>
      ),
    },
    {
      title: "Flow ZIP → Google Flow",
      body: (
        <>
          Click <strong>Flow ZIP</strong> on the finished rows, render scenes
          for $0 in <strong>Google Flow</strong>, then drop them into{" "}
          <strong>Studio</strong> to auto-scrub metadata.
        </>
      ),
    },
    {
      title: "Approve & Export",
      body: (
        <>
          Set your quotation price, approve clean scenes + draft, and{" "}
          <strong>Sync to Sheet</strong> or download the{" "}
          <strong>Listing Pack (.zip)</strong> in{" "}
          <Link href="/sheets" className="font-bold text-accent-text underline">
            Sheets &amp; Export
          </Link>
          .
        </>
      ),
    },
  ];

  const flowSteps: GuideStep[] = [
    {
      title: "Run Worker Once",
      body: (
        <>
          Start your 1-line <code>node etsy-worker.mjs</code> bridge in
          PowerShell/Terminal (
          <Link
            href={workerTutorialHref}
            className="font-bold text-accent-text underline"
          >
            Local CLI Worker Setup
          </Link>
          ) and leave it running.
        </>
      ),
    },
    {
      title: "One-Shot Copy + Prompts",
      body: (
        <>
          Pick <strong>$0 Flow</strong> on the dark Catalog toolbar and click{" "}
          <strong>One-Shot Unbuilt ($0)</strong> to queue SEO copy + I2I scene
          prompts for every unbuilt item.
        </>
      ),
    },
    {
      title: "Render in Google Flow & Drop Back",
      body: (
        <>
          Select finished rows, click <strong>Flow ZIP</strong> (or open{" "}
          <strong>Studio → Flow ($0)</strong>), render images in Google Flow,
          and drop them into Studio to auto-scrub metadata.
        </>
      ),
    },
    {
      title: "Approve & Export",
      body: (
        <>
          Set your quotation price, approve clean scenes + draft, and{" "}
          <strong>Sync to Sheet</strong> or download the{" "}
          <strong>Listing Pack (.zip)</strong> in{" "}
          <Link href="/sheets" className="font-bold text-accent-text underline">
            Sheets &amp; Export
          </Link>
          .
        </>
      ),
    },
  ];

  return (
    <div
      data-testid="oneshot-guide"
      className="rounded-card border-2 border-line bg-card p-5 sm:p-6 shadow-hard-md space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <BookOpen size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-ink">
              {surface === "catalog"
                ? "How to One-Shot Catalog Products (4-Step Quickstart)"
                : "How to One-Shot Catalog Products (End-to-End Workflow)"}
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-muted">
              Three ways to turn raw supplier items into Etsy SEO copy and
              metadata-clean scene photos in one pass.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {surface === "settings" ? (
            <>
              <Link
                href="/catalog"
                className="btn-primary min-h-[36px] px-3 py-1.5 text-xs"
              >
                Open Catalog <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setIsOpen((prev) => !prev)}
                className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs"
              >
                {isOpen ? (
                  <>
                    <ChevronUp size={14} aria-hidden="true" /> Hide Guide
                  </>
                ) : (
                  <>
                    <ChevronDown size={14} aria-hidden="true" /> Show Guide
                  </>
                )}
              </button>
            </>
          ) : (
            onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs"
              >
                <X size={14} aria-hidden="true" /> Got it, hide
              </button>
            )
          )}
        </div>
      </div>

      {(surface === "catalog" || isOpen) && (
        <div className="space-y-4">
          {/* Accessible 2-Tab Switcher */}
          <div
            role="tablist"
            aria-label="One-shot workflow path"
            onKeyDown={handleTabKeyDown}
            className="inline-flex max-w-full overflow-x-auto rounded-control border-2 border-line bg-bg-2 p-1"
          >
            <button
              ref={cloudTabRef}
              type="button"
              role="tab"
              id={cloudTabId}
              aria-selected={activeTab === "cloud"}
              onClick={() => selectTab("cloud")}
              className={`relative flex-none inline-flex items-center gap-1.5 rounded-[7px] border border-transparent px-3 py-2 font-display text-xs font-bold whitespace-nowrap cursor-pointer transition-colors after:pointer-events-none after:absolute after:inset-x-2.5 after:bottom-1 after:border-b-2 ${
                activeTab === "cloud"
                  ? "bg-accent text-accent-on after:border-current"
                  : "bg-transparent text-ink hover:bg-card after:border-transparent"
              }`}
            >
              <Zap size={14} aria-hidden="true" />
              <span>1-Click Cloud (Credits)</span>
            </button>
            <button
              ref={cloudPromptsTabRef}
              type="button"
              role="tab"
              id={cloudPromptsTabId}
              aria-selected={activeTab === "cloud-prompts"}
              onClick={() => selectTab("cloud-prompts")}
              className={`relative flex-none inline-flex items-center gap-1.5 rounded-[7px] border border-transparent px-3 py-2 font-display text-xs font-bold whitespace-nowrap cursor-pointer transition-colors after:pointer-events-none after:absolute after:inset-x-2.5 after:bottom-1 after:border-b-2 ${
                activeTab === "cloud-prompts"
                  ? "bg-accent text-accent-on after:border-current"
                  : "bg-transparent text-ink hover:bg-card after:border-transparent"
              }`}
            >
              <Wand2 size={14} aria-hidden="true" />
              <span>Cloud Copy + Prompts (No AI Images)</span>
            </button>
            <button
              ref={flowTabRef}
              type="button"
              role="tab"
              id={flowTabId}
              aria-selected={activeTab === "flow"}
              onClick={() => selectTab("flow")}
              className={`relative flex-none inline-flex items-center gap-1.5 rounded-[7px] border border-transparent px-3 py-2 font-display text-xs font-bold whitespace-nowrap cursor-pointer transition-colors after:pointer-events-none after:absolute after:inset-x-2.5 after:bottom-1 after:border-b-2 ${
                activeTab === "flow"
                  ? "bg-accent text-accent-on after:border-current"
                  : "bg-transparent text-ink hover:bg-card after:border-transparent"
              }`}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>$0 Free Flow (Local CLI + Google Flow)</span>
            </button>
          </div>

          {/* Cloud Tab Panel (zero layout/spacing styles on the panel element itself) */}
          <div
            role="tabpanel"
            aria-labelledby={cloudTabId}
            hidden={activeTab !== "cloud"}
          >
            <div className="space-y-3">
              {!scenesEnabled && (
                <div className="rounded-control border-2 border-line bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-fg">
                  Cloud scene rendering is disabled on this server, so{" "}
                  <strong>$0 Free Flow</strong> is active by default.
                </div>
              )}
              <div className="rounded-control border-2 border-line bg-bg-2 p-3 text-xs text-ink">
                <strong>Fastest path</strong> — writes Etsy SEO copy, plans 4
                scene angles, and renders + scrubs clean photos in one pass.
                Keep the browser tab open while Auto-Build runs.
              </div>
              <ol role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {cloudSteps.map((step, idx) => (
                  <li
                    key={step.title}
                    className="flex flex-col gap-2 rounded-control border-2 border-line bg-bg p-3.5 shadow-hard-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
                        {idx + 1}
                      </span>
                      <h3 className="text-sm font-bold text-ink">
                        {step.title}
                      </h3>
                    </div>
                    <p className="text-xs leading-relaxed text-muted">
                      {step.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          {/* Cloud Copy + Prompts Tab Panel (zero layout/spacing styles on the panel element itself) */}
          <div
            role="tabpanel"
            aria-labelledby={cloudPromptsTabId}
            hidden={activeTab !== "cloud-prompts"}
          >
            <div className="space-y-3">
              {!cloudCopyEnabled && (
                <div className="rounded-control border-2 border-line bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-fg">
                  Cloud copy/prompt API keys are not configured on this server,
                  so <strong>$0 Free Flow</strong> is active.
                </div>
              )}
              <div className="rounded-control border-2 border-line bg-bg-2 p-3 text-xs text-ink">
                <strong>Best value (~96% fewer credits, ~6 cr/item)</strong> —
                writes Etsy SEO copy and 4 Google Flow prompts in the cloud
                with <strong>no local CLI worker</strong>, then skips the
                164-credit AI image render so you can render free in Google
                Flow.
              </div>
              <ol role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {cloudPromptsSteps.map((step, idx) => (
                  <li
                    key={step.title}
                    className="flex flex-col gap-2 rounded-control border-2 border-line bg-bg p-3.5 shadow-hard-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
                        {idx + 1}
                      </span>
                      <h3 className="text-sm font-bold text-ink">
                        {step.title}
                      </h3>
                    </div>
                    <p className="text-xs leading-relaxed text-muted">
                      {step.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          {/* $0 Free Flow Tab Panel (zero layout/spacing styles on the panel element itself) */}
          <div
            role="tabpanel"
            aria-labelledby={flowTabId}
            hidden={activeTab !== "flow"}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-bg-2 p-3 text-xs text-ink">
                <p>
                  <strong>100% $0 API cost</strong> — uses your own Antigravity (
                  <code>agy</code>) or Claude CLI subscription for copy + scene
                  prompts, paired with Google Flow for free scene renders.
                </p>
                <Link
                  href={workerTutorialHref}
                  className="font-bold text-accent-text underline whitespace-nowrap"
                >
                  {surface === "settings"
                    ? "Jump to 1-Time Worker Setup ↓"
                    : "Open 1-Time Worker Setup →"}
                </Link>
              </div>
              <ol role="list" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {flowSteps.map((step, idx) => (
                  <li
                    key={step.title}
                    className="flex flex-col gap-2 rounded-control border-2 border-line bg-bg p-3.5 shadow-hard-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line bg-accent font-mono text-xs font-bold text-accent-on">
                        {idx + 1}
                      </span>
                      <h3 className="text-sm font-bold text-ink">
                        {step.title}
                      </h3>
                    </div>
                    <p className="text-xs leading-relaxed text-muted">
                      {step.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
