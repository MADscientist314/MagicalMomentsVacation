import { useEffect, useState } from "react";
import { TOOLS } from "../shared/tools";
import { parseRoute } from "./lib/route";
import { SignInAgain } from "./components/SignInAgain";
import { onSignInNeeded } from "./lib/reauth";
import { checkSession, signOut, type SessionCheck } from "./lib/session";
import { dropAllUnsaved } from "./lib/unsavedEdits";
import { ChatPage } from "./pages/ChatPage";
import { Home } from "./pages/Home";
import { ImagesPage } from "./pages/ImagesPage";
import { LoginPage } from "./pages/LoginPage";
import { NewTripPage } from "./pages/NewTripPage";
import { ToolPage } from "./pages/ToolPage";
import { TripPage } from "./pages/TripPage";
import { TripsPage } from "./pages/TripsPage";

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

export default function App() {
  const [session, setSession] = useState<SessionCheck | null>(null);
  // Set while the sign-in box is up over the page; calling it lets the waiting requests go again.
  const [signedBackIn, setSignedBackIn] = useState<(() => void) | null>(null);
  const route = parseRoute(useHash());

  const check = () => {
    setSession(null);
    void checkSession().then(setSession);
  };
  useEffect(check, []);

  // Signed out in the middle of something: ask on top of the page, so nothing she typed goes anywhere.
  useEffect(() => {
    if (session !== "in") return;
    onSignInNeeded(() => new Promise<void>((resolve) => setSignedBackIn(() => resolve)));
    return () => onSignInNeeded(null);
  }, [session]);

  if (session === null) return null;
  if (session === "unreachable") {
    return (
      <main className="page login">
        <div className="card">
          <h2>Couldn't reach the assistant</h2>
          <p>Check the internet connection, then try again. Nothing has been lost.</p>
          <button type="button" className="btn-primary" onClick={check}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (session === "out") return <LoginPage onSignedIn={() => setSession("in")} />;
  return (
    <>
      {page(route, async () => {
        await signOut();
        dropAllUnsaved();
        setSession("out");
      })}
      {signedBackIn && (
        <SignInAgain
          onSignedIn={() => {
            signedBackIn();
            setSignedBackIn(null);
          }}
        />
      )}
    </>
  );
}

function page(route: ReturnType<typeof parseRoute>, onSignOut: () => Promise<void>) {
  switch (route.page) {
    case "trips":
      return <TripsPage tab={route.tab ?? "all"} />;
    case "new-trip":
      return <NewTripPage />;
    case "trip":
      return <TripPage key={route.id} id={route.id} />;
    case "chat":
      return <ChatPage key={route.id ?? "new"} id={route.id} />;
    case "images":
      return <ImagesPage />;
    case "tool":
      return <ToolPage key={route.tool} tool={TOOLS[route.tool]} />;
    default:
      return <Home onSignOut={onSignOut} />;
  }
}
