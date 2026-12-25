'use client';

import { useState } from "react";
import { Send, Smartphone } from "lucide-react";
import { PhoneMockup } from "@/components/mobile/phone-mockup";
import { TiltCard } from "@/components/motion/tilt-card";

const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.fourfirsttechnologies.gasmonitor";

export default function DownloadsPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Failed to subscribe");
        return;
      }

      setSubmitted(true);
      setEmail("");
      setTimeout(() => setSubmitted(false), 3000);
    } catch {
      setError("An error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main>
      {/* Hero Section - live on Google Play, iPhone still to come */}
      <section className="min-h-screen flex items-center justify-center px-6 py-20">
        <div className="mx-auto w-full max-w-7xl">
          <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.28em] text-primary">Now live</p>
              <h1 className="mt-3 text-5xl font-bold tracking-tight sm:text-6xl md:text-7xl">
                Get the 4FG app on Google Play
              </h1>

              <p className="mt-6 max-w-xl text-lg text-muted-foreground">
                Order gas, track your delivery and monitor your cylinder from your Android phone.
              </p>

              <a
                href={PLAY_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-8 inline-flex items-center gap-3 rounded-xl bg-primary px-6 py-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <Smartphone size={22} aria-hidden />
                Download on Google Play
              </a>

              <p className="mt-12 text-base font-medium">iPhone version coming soon</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Leave your email and we will tell you as soon as it is on the App Store.
              </p>

              <form onSubmit={handleEmailSubmit} className="mt-6 flex max-w-sm gap-2">
                <input
                  type="email"
                  placeholder="Email..."
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="flex-1 rounded-lg border border-border/70 bg-card/50 px-4 py-3 text-sm placeholder:text-muted-foreground focus:border-primary focus:bg-card focus:outline-none"
                  required
                  disabled={loading}
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-3 text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  aria-label="Subscribe"
                >
                  <Send size={18} />
                </button>
              </form>

              {submitted && (
                <p className="mt-3 text-sm text-primary">✓ Thanks for subscribing!</p>
              )}
              {error && (
                <p className="mt-3 text-sm text-destructive">{error}</p>
              )}
            </div>

            {/* Homescreen Phone Mockup */}
            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-primary/10 via-accent/5 to-transparent blur-3xl" />
              <TiltCard max={8} glare className="relative z-10">
                <PhoneMockup
                  src="/images/mobile/homescreen-v2.jpeg"
                  alt="4FG mobile app homescreen showing real-time gas level monitoring"
                />
              </TiltCard>
            </div>
          </div>
        </div>
      </section>

    </main>
  );
}
