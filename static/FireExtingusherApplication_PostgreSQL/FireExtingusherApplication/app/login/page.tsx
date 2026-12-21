"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole, Wrench } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ loginId, password }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Invalid application ID or password");
      setLoading(false);
      return;
    }
    const next = new URLSearchParams(window.location.search).get("next");
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
    router.refresh();
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="login-logo"><Wrench size={28} /> EquipCare</div>
        <div>
          <p className="eyebrow light">Plant maintenance control</p>
          <h1>Every asset.<br />Every service.<br />Always traceable.</h1>
          <p>Authorized staff can configure equipment, complete maintenance, set the next date and generate permanent QR labels.</p>
        </div>
        <small>Public QR profiles remain read-only and never expose internal notes.</small>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <div className="login-icon"><LockKeyhole /></div>
          <p className="eyebrow">Authorized access</p>
          <h2>Sign in to maintenance</h2>
          <p className="muted">Use the application ID and password created by your administrator.</p>
          <label>Application ID or email<input required value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="EMP-1042 or name@company.com" autoComplete="username" /></label>
          <label>Password<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" /></label>
          {error && <div className="error-box">{error}</div>}
          <button className="button primary full" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button>
          <p className="login-help">Contact the maintenance administrator if you need access.</p>
        </form>
      </section>
    </main>
  );
}
