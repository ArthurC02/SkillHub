import {
  DevLoginBodyUserMaxLength,
  StartGithubLoginReturnToMaxBytes,
} from "@skillhub/api-client-ts/limits";
import { useId, useRef, useState } from "react";
import { API_BASE_URL, ApiError } from "../../core/api/client";
import { useDevLogin, useDevSignIn } from "../../core/session/me.service";

function signInFailureSentence(error: unknown): string {
  if (error instanceof ApiError && error.status === 400)
    return `使用者名稱最多 ${DevLoginBodyUserMaxLength} 個字元。`;
  return "登入沒有成功，可以再試一次。";
}

export function SignInAction() {
  const development = useDevLogin();
  if (!development) {
    return (
      <a
        tabIndex={0}
        href={githubLoginHref()}
        onClick={(event) => (event.currentTarget.href = githubLoginHref())}
        onAuxClick={(event) => (event.currentTarget.href = githubLoginHref())}
      >
        使用 GitHub 登入
      </a>
    );
  }
  return <DevSignIn />;
}

function githubLoginHref() {
  const { pathname, search, hash } = window.location;
  let target = pathname + search + hash;
  if (new TextEncoder().encode(target).length > StartGithubLoginReturnToMaxBytes) target = pathname;
  const query = new URLSearchParams();
  if (new TextEncoder().encode(target).length <= StartGithubLoginReturnToMaxBytes) {
    query.set("return_to", target);
  }
  return `${API_BASE_URL}/auth/github/login?${query}`;
}

function DevSignIn() {
  const [user, setUser] = useState("seed-importer");
  const [missingName, setMissingName] = useState(false);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const signIn = useDevSignIn();
  const errorId = `${inputId}-error`;
  const error = missingName
    ? "請輸入開發登入名稱。"
    : signIn.error
      ? signInFailureSentence(signIn.error)
      : "";

  return (
    <form
      noValidate
      aria-busy={signIn.isPending || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (signIn.isPending) return;
        const name = user.trim();
        if (!name) {
          setMissingName(true);
          input.current?.focus();
          return;
        }
        setMissingName(false);
        signIn.mutate(name);
      }}
    >
      <label htmlFor={inputId}>開發登入名稱</label>{" "}
      <input
        id={inputId}
        ref={input}
        value={user}
        onChange={(e) => {
          setUser(e.target.value);
          setMissingName(false);
          if (signIn.error) signIn.reset();
        }}
        autoComplete="off"
        maxLength={DevLoginBodyUserMaxLength}
        required
        disabled={signIn.isPending}
        aria-invalid={missingName || undefined}
        aria-describedby={error ? errorId : undefined}
      />{" "}
      <button type="submit" disabled={signIn.isPending}>
        {signIn.isPending ? "登入中…" : "登入"}
      </button>
      {error && (
        <span id={errorId} role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
