import { useState } from "react";
import { createPortal } from "react-dom";
import { IconSparkles } from "@tabler/icons-react";
import { rememberPassword, SAVED_AS, signIn } from "../lib/session";

/**
 * Asks for the magic words on top of the page she's on, when the server says she's been signed out.
 * The page underneath stays exactly as it was, and whatever she was doing carries on once she's back in.
 */
export function SignInAgain({ onSignedIn }: { onSignedIn(): void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return createPortal(
    <div className="modal-backdrop signin-again-backdrop">
      <form
        className="card signin-again"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signin-again-title"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!password.trim() || busy) return;
          setBusy(true);
          const message = await signIn(password);
          setBusy(false);
          if (message) return setError(message);
          void rememberPassword(password);
          onSignedIn();
        }}
      >
        <h2 id="signin-again-title">Say the magic words again</h2>
        <p>You've been signed out. Your work is still here, and it carries on as soon as you're back in.</p>
        <input type="text" name="username" autoComplete="username" value={SAVED_AS} readOnly hidden />
        <label className="field" htmlFor="password-again">
          <span className="field-label">Magic words</span>
          <input
            id="password-again"
            name="password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p className="message message-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn-primary" disabled={busy}>
          <IconSparkles size={18} aria-hidden />
          {busy ? "Opening…" : "Carry on"}
        </button>
      </form>
    </div>,
    document.body,
  );
}
