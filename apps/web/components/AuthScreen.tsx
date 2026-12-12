"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { authCredentialsSchema } from "@virallens/shared";
import type { PublicUser } from "@virallens/shared";
import { BrandMark } from "@/components/BrandMark";
import { Alert, Button, fieldClass } from "@/components/ui";
import { ApiError, login, register } from "@/lib/api";

type Mode = "login" | "register";

export function AuthScreen({ onSuccess }: { onSuccess: (user: PublicUser) => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = authCredentialsSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError("Use a valid email and a password of 12 to 128 characters.");
      return;
    }
    setPending(true);
    try {
      const user = mode === "login" ? await login(parsed.data) : await register(parsed.data);
      setPassword("");
      onSuccess(user);
    } catch (submitError) {
      setError(submitError instanceof ApiError ? submitError.message : "The request failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_28rem]">
      <section className="hidden flex-col justify-between bg-sidebar px-12 py-10 lg:flex">
        <BrandMark />
        <div className="max-w-md">
          <h1 className="font-wordmark text-5xl leading-tight text-ink">Read your documents with a quieter kind of assistant.</h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            Upload a PDF, wait until it is ready, then ask questions that stay tied to the pages they came from.
          </p>
        </div>
        <p className="text-sm text-muted">Your account is protected. You can securely access your documents whenever you sign in.</p>
      </section>
      <section className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <BrandMark />
          </div>
          <h2 className="text-2xl font-semibold tracking-tight text-ink">
            {mode === "login" ? "Sign in" : "Create an account"}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {mode === "login"
              ? "Continue to your document workspace."
              : "A password needs 12 to 128 characters."}
          </p>
          <form className="mt-6 flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={fieldClass}
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
              Password
              <input
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={12}
                maxLength={128}
                className={fieldClass}
                required
              />
            </label>
            {error ? <Alert>{error}</Alert> : null}
            <Button type="submit" disabled={pending}>
              {pending ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
            </Button>
          </form>
          <button
            type="button"
            className="mt-4 text-sm text-muted underline decoration-line underline-offset-4"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
          >
            {mode === "login" ? "Need an account? Register" : "Already registered? Sign in"}
          </button>
        </div>
      </section>
    </div>
  );
}
