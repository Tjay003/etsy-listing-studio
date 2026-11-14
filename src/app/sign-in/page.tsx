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
  ["500 monthly credits", "Resets monthly, top-ups never expire"],
];

export default function SignInPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("password");
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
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
      router.replace("/credits");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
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

          <div role="tablist" className="mt-6 grid grid-cols-2 overflow-hidden rounded-control border">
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
            <button type="submit" disabled={busy} className="btn-primary w-full">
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
