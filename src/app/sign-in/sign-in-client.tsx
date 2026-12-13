"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Mail } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

type Mode = "password" | "magic";

const PERKS = [
  ["Private workspace", "Shops, products and credits stay isolated to you"],
  ["Default Shop Profile", "Item numbering starts at #001, rename it any time"],
  ["Free Local CLI Worker ($0)", "Plus usage-based Cloud AI when granted credits"],
];

interface SignInClientProps {
  initialError?: string;
  postSignInPath: string;
  /** Validated same-origin path to return to after sign-in, if any. */
  nextPath?: string | null;
}

/** Auth callback URL; carries `next` so magic-link and OAuth logins return there too. */
function callbackUrl(nextPath: string | null | undefined): string {
  const base = `${window.location.origin}/auth/callback`;
  return nextPath ? `${base}?next=${encodeURIComponent(nextPath)}` : base;
}

export default function SignInClient({
  initialError,
  postSignInPath,
  nextPath,
}: SignInClientProps) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("password");
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [discordBusy, setDiscordBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    initialError === "callback"
      ? "Sign-in could not be completed. Please try again."
      : null
  );
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createSupabaseBrowserClient();
    try {
      if (mode === "magic") {
        const { error: err } = await supabase.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: callbackUrl(nextPath) },
        });
        if (err) throw err;
        setNotice("Check your inbox for the sign-in link.");
        return;
      }
      if (creating) {
        const { data, error: err } = await supabase.auth.signUp({ email, password });
        if (err) throw err;
        if (!data.session) {
          setNotice("Account created. Confirm your email, then sign in.");
          setCreating(false);
          return;
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      }
      router.replace(postSignInPath);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function signInWithDiscord() {
    setDiscordBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createSupabaseBrowserClient();
    try {
      const { error: err } = await supabase.auth.signInWithOAuth({
        provider: "discord",
        options: {
          redirectTo: callbackUrl(nextPath),
          scopes: "identify email",
        },
      });
      if (err) throw err;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setDiscordBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="flex flex-col gap-10 p-6 sm:p-10">
        <div className="flex items-center justify-between gap-3">
          <BrandLogo className="h-10" priority />
          <ThemeToggle />
        </div>
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-[32px] leading-tight">{creating ? "Create your workspace" : "Sign in to your workspace"}</h1>
          <p className="mt-2 text-muted">Your shops, products and credits stay private to your workspace.</p>

          <button
            type="button"
            disabled={busy || discordBusy}
            onClick={signInWithDiscord}
            className="mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-control border-2 border-line bg-card px-4 py-2.5 text-sm font-bold text-ink shadow-hard-sm transition hover:bg-bg-2 disabled:opacity-50"
          >
            <svg aria-hidden="true" className="h-4 w-4 fill-current" viewBox="0 0 24 24">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
            </svg>
            {discordBusy ? "Redirecting to Discord..." : "Continue with Discord"}
          </button>

          <div className="my-5 flex items-center gap-3 text-xs font-bold uppercase tracking-wider text-muted">
            <span className="h-px flex-1 bg-line/30" />
            <span>or</span>
            <span className="h-px flex-1 bg-line/30" />
          </div>

          <div role="tablist" className="grid grid-cols-2 overflow-hidden rounded-control border">
            {(["password", "magic"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                type="button"
                onClick={() => setMode(m)}
                className={`min-h-[44px] text-sm font-bold ${mode === m ? "bg-ink text-bg" : "bg-bg-2 text-ink"}`}
              >
                {m === "password" ? "Password" : "Magic link"}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="email" className="label">Email</label>
              <input id="email" type="email" required autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {mode === "password" && (
              <div>
                <label htmlFor="password" className="label">Password</label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={creating ? "new-password" : "current-password"}
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}
            {error && <p role="alert" className="rounded-control border-chip border-line bg-danger-bg px-3 py-2 text-sm font-semibold text-danger-fg">{error}</p>}
            {notice && <p role="status" className="rounded-control border-chip border-line bg-ok-bg px-3 py-2 text-sm font-semibold text-ok-fg">{notice}</p>}
            <button type="submit" disabled={busy || discordBusy} className="btn-primary w-full">
              {mode === "magic" ? (<><Mail size={16} /> Email me a link</>) : creating ? (<>Create account <ArrowRight size={16} /></>) : (<>Sign in <ArrowRight size={16} /></>)}
            </button>
          </form>

          {mode === "password" && (
            <p className="mt-6 text-sm text-muted">
              {creating ? "Already have a workspace?" : "New here?"}{" "}
              <button type="button" className="font-bold text-accent-text underline" onClick={() => setCreating((c) => !c)}>
                {creating ? "Sign in" : "Create a workspace"}
              </button>
            </p>
          )}
        </div>
      </section>

      <aside className="hidden p-10 lg:block">
        <div className="flex h-full flex-col gap-4 rounded-[24px] border bg-accent p-10 shadow-hard-lg">
          <span className="chip w-fit border bg-card text-ink">FIRST LOGIN</span>
          <h2 className="text-[32px] leading-tight text-accent-on">Your studio sets itself up. Bring in your first product.</h2>
          <ul className="mt-4 space-y-3">
            {PERKS.map(([title, sub]) => (
              <li key={title} className="flex items-center gap-4 rounded-card border bg-card p-4">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-ink text-accent"><Check size={18} /></span>
                <span>
                  <span className="block font-bold">{title}</span>
                  <span className="text-sm text-muted">{sub}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </main>
  );
}
