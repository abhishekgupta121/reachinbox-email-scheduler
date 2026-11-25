"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/services/api";

const AUTH_ERRORS: Record<string, string> = {
  google: "Google sign-in could not be completed. Check your OAuth configuration and try again.",
  unverified: "Your Google account email must be verified before signing in.",
  required: "Please sign in before connecting an integration.",
};

export default function HomePage() {
  const router = useRouter();
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("auth_error");
    if (code) {
      setAuthError(AUTH_ERRORS[code] ?? "Authentication failed. Please try again.");
    }
  }, []);

  const submit = useMutation({
    mutationFn: () =>
      mode === "signup"
        ? api.register(email.trim(), password, name.trim() || undefined)
        : api.login(email.trim(), password),
    onSuccess: () => router.push("/dashboard"),
    onError: (error) => setFormError(errorMessage(error)),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (mode === "signup" && password.length < 8) {
      setFormError("Password must be at least 8 characters");
      return;
    }
    submit.mutate();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-4 py-12">
      <div className="w-full max-w-[440px] rounded-2xl border border-slate-200/80 bg-white px-9 py-10 shadow-sm">
        <h1 className="text-center text-2xl font-bold tracking-tight text-slate-900">
          {mode === "login" ? "Login" : "Sign Up"}
        </h1>

        {authError ? (
          <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            {authError}
          </div>
        ) : null}

        <div className="mt-7">
          {providers.data?.google ? (
            <a
              href={`${api.baseURL}/api/auth/google`}
              className="flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-[#E9F8EF] text-sm font-medium text-slate-800 transition hover:bg-[#DCF3E5]"
            >
              <GoogleIcon />
              Login with Google
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="flex h-11 w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-lg bg-[#E9F8EF] text-sm font-medium text-slate-500 opacity-70"
            >
              <GoogleIcon />
              Login with Google
            </button>
          )}
        </div>

        <div className="my-6 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200/80" />
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setFormError(null);
            }}
            className="text-xs text-slate-400 transition hover:text-slate-700"
          >
            {mode === "login" ? "or sign up through email" : "or login through email"}
          </button>
          <div className="h-px flex-1 bg-slate-200/80" />
        </div>

        <form onSubmit={onSubmit} className="space-y-3.5">
          {mode === "signup" ? (
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Full Name"
              className="h-11 w-full rounded-lg bg-[#F4F5F7] px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:ring-2 focus:ring-[#00A83F]/30"
            />
          ) : null}
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email ID"
            className="h-11 w-full rounded-lg bg-[#F4F5F7] px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:ring-2 focus:ring-[#00A83F]/30"
          />
          <input
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={mode === "signup" ? "Password (min 8 characters)" : "Password"}
            className="h-11 w-full rounded-lg bg-[#F4F5F7] px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:ring-2 focus:ring-[#00A83F]/30"
          />
          {formError ? <p className="text-xs text-rose-600">{formError}</p> : null}
          <Button
            type="submit"
            disabled={submit.isPending}
            className="mt-1 h-11 w-full rounded-lg bg-[#00A83F] text-sm font-medium text-white hover:bg-[#009437]"
          >
            {submit.isPending
              ? mode === "signup"
                ? "Creating account..."
                : "Signing in..."
              : mode === "signup"
                ? "Sign Up"
                : "Login"}
          </Button>
        </form>

        <p className="mt-5 text-center text-xs text-slate-500">
          {mode === "login" ? "Don't have an account? " : "Already have an account? "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setFormError(null);
            }}
            className="font-medium text-[#00A83F] hover:underline"
          >
            {mode === "login" ? "Sign up" : "Login"}
          </button>
        </p>
      </div>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}
