import { useCallback, useEffect, useState } from "react";
import { IconArrowLeft, IconArrowUp, IconCalendarCheck, IconEdit, IconPin, IconPinnedOff, IconSparkles } from "@tabler/icons-react";
import type { ConversationWithHistory } from "../../shared/conversations";
import { CastleAtDusk } from "../art/CastleAtDusk";
import { Composer } from "../components/Composer";
import { ConversationThread } from "../components/ConversationThread";
import { DeliverablesPanel } from "../components/DeliverablesPanel";
import { HomeButton } from "../components/HomeButton";
import { ImageStudio } from "../components/ImageStudio";
import { BookingForm, KeyDatesCard } from "../components/KeyDates";
import { TripDetailsForm } from "../components/TripDetailsForm";
import { TripFiles } from "../components/TripFiles";
import { getConversation, updateConversation } from "../lib/api";
import { fileStem } from "../lib/deliverableFiles";
import { loadThread, planTrip, sendToThread, stopThread, useThread } from "../lib/threadStore";
import { hasDayPlan } from "../../shared/sections";

/** After the planner's first look at the trip, her next step is one click (John, Nov 28: "build it or go day by day?"). */
const NEXT_STEPS = [
  { label: "Compare a few options", text: "Let's compare a few options first." },
  { label: "Build the whole plan", text: "Build the whole day-by-day plan for me." },
  { label: "Go day by day", text: "Let's go day by day, starting with Day 1." },
];

const UPDATE_PLAN = "The trip details just changed (see the note above). Please send the full updated day-by-day plan using the new details.";

export function TripPage({ id }: { id: string }) {
  const [trip, setTrip] = useState<ConversationWithHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [booking, setBooking] = useState(false);
  // Changed details are noted in the conversation, but the plan itself only changes when she asks.
  const [detailsChanged, setDetailsChanged] = useState(false);
  const thread = useThread(id);
  const busy = thread.phase !== "idle";

  const refresh = useCallback(() => {
    getConversation(id)
      .then((t) => {
        setTrip(t);
        setError(null);
        loadThread(id, t.messages);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  useEffect(refresh, [refresh]);

  // A long plan pushes the toolbar out of view; it stays at the top of the window, with a Back to top button (Nov 15 review).
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 400);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const toTop = () => window.scrollTo({ top: 0, behavior: "smooth" });

  if (error && !trip) {
    return (
      <main className="page">
        <p className="message message-error">{error}</p>
        <a href="#/trips">Back to all trips</a>
      </main>
    );
  }
  if (!trip) return null;

  const d = trip.details;
  const planned = thread.turns.length > 0;
  // Only right after the first look: the details went in, one reply came back, and there's no plan yet.
  const choosing =
    !busy && thread.turns.length === 2 && thread.turns[1].role === "assistant" && !hasDayPlan(thread.turns[1].content);
  const subtitle = [d.destination, d.dates, d.party].filter(Boolean).join(" · ");

  const saveDetails = async (details: Record<string, string>) => {
    setSaving(true);
    try {
      await updateConversation(id, { details });
      setEditing(false);
      setError(null);
      if (planned) setDetailsChanged(true);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <header className="hero">
        <CastleAtDusk />
        <HomeButton />
        <div className="banner-text">
          <a className="back" href="#/trips">
            <IconArrowLeft size={16} aria-hidden />
            All trips
          </a>
          <h1>{trip.title}</h1>
          {subtitle && <p className="trip-subtitle">{subtitle}</p>}
        </div>
      </header>
      <main className="page trip-page">
        <div className={`trip-toolbar${scrolled ? " stuck" : ""}`}>
          {scrolled && (
            <strong className="toolbar-title" title={trip.title}>
              {trip.title}
            </strong>
          )}
          <button
            type="button"
            className="btn-quiet"
            title={trip.pinned ? "Unpin" : "Pin to the top"}
            onClick={() =>
              void updateConversation(id, { pinned: !trip.pinned })
                .then(refresh)
                .catch((e: Error) => setError(e.message))
            }
          >
            {trip.pinned ? <IconPinnedOff size={16} aria-hidden /> : <IconPin size={16} aria-hidden />}
            <span className="btn-label">{trip.pinned ? "Unpin" : "Pin to the top"}</span>
          </button>
          <button
            type="button"
            className="btn-quiet"
            title="Edit trip details"
            onClick={() => {
              if (!editing) toTop();
              setEditing((e) => !e);
            }}
          >
            <IconEdit size={16} aria-hidden /> <span className="btn-label">Edit trip details</span>
          </button>
          <button type="button" className={`btn-quiet${trip.booking ? " active" : ""}`}
            aria-expanded={booking}
            title={trip.booking ? "Booked · change dates" : "Mark as booked"}
            onClick={() => {
              if (!booking) toTop();
              setBooking((b) => !b);
            }}
          >
            <IconCalendarCheck size={16} aria-hidden /> <span className="btn-label">{trip.booking ? "Booked · change dates" : "Mark as booked"}</span>
          </button>
          {scrolled && (
            <button type="button" className="btn-quiet to-top" title="Back to top" onClick={toTop}>
              <IconArrowUp size={16} aria-hidden /> <span className="btn-label">Back to top</span>
            </button>
          )}
        </div>
        {booking && (
          <BookingForm
            tripId={id}
            datesText={d.dates ?? ""}
            booking={trip.booking}
            onSaved={(b) => {
              setTrip({ ...trip, booking: b });
              setBooking(false);
            }}
            onCancel={() => setBooking(false)}
          />
        )}

        {error && !editing && <p className="message message-error">{error}</p>}
        {detailsChanged && planned && (
          <div className="message message-info">
            The trip details changed. The current plan still uses the old ones.{" "}
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => {
                const problem = sendToThread(id, UPDATE_PLAN, refresh);
                if (problem) setError(problem);
                else setDetailsChanged(false);
              }}
            >
              <IconSparkles size={16} aria-hidden /> Update the plan
            </button>{" "}
            <button type="button" className="btn-quiet" onClick={() => setDetailsChanged(false)}>
              Not now
            </button>
          </div>
        )}
        {editing && (
          <TripDetailsForm
            initial={d}
            submitLabel="Save details"
            busy={saving}
            error={error}
            onSubmit={(details) => void saveDetails(details)}
            onCancel={() => setEditing(false)}
          />
        )}

        <div className="trip-layout">
          <section className="card trip-main">
            {!planned && !busy ? (
              <div className="empty">
                <p>Ready when you are. I'll take a look at the trip details, then we'll plan it together: compare options, build it all at once, or go day by day.</p>
                <button type="button" className="btn-primary" onClick={() => planTrip(id, refresh)}>
                  <IconSparkles size={18} aria-hidden /> Start planning
                </button>
                {thread.error && <p className="message message-error">{thread.error}</p>}
                {thread.notice && <p className="message message-info">{thread.notice}</p>}
              </div>
            ) : (
              <>
                <ConversationThread state={thread} mode="trip" />
                {choosing && (
                  <div className="next-steps" role="group" aria-label="How would you like to plan it?">
                    {NEXT_STEPS.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="btn-quiet"
                        onClick={() => {
                          const problem = sendToThread(id, s.text, refresh);
                          if (problem) setError(problem);
                        }}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
                <Composer
                  busy={busy}
                  placeholder={choosing ? "Or tell me in your own words… type or tap the mic" : "Ask for changes or questions… type or tap the mic"}
                  restore={thread.restore}
                  error={thread.error}
                  notice={thread.notice}
                  onSend={(text) => sendToThread(id, text, refresh)}
                  onStop={() => stopThread(id, refresh)}
                />
              </>
            )}
          </section>
          <div className="trip-side">
            {trip.booking && (
              <KeyDatesCard
                tripId={id}
                booking={trip.booking}
                onChanged={(b) => setTrip((t) => (t ? { ...t, booking: b } : t))}
                onUnbooked={() => setTrip((t) => (t ? { ...t, booking: null } : t))}
              />
            )}
            <DeliverablesPanel
              tripId={id}
              tripTitle={trip.title}
              deliverables={trip.deliverables}
              planned={planned}
              threadBusy={busy}
              hasMaterial={Boolean(d.material) || trip.messages.some((m) => m.role === "user" && m.content.includes("[Attached: "))}
              onChanged={refresh}
            />
            <TripFiles tripId={id} tripTitle={trip.title} destination={d.destination} deliverables={trip.deliverables} />
            <ImageStudio key={id} owner={{ type: "trip", id }} purpose="card" defaultShape="portrait" fileStem={fileStem(trip.title, "trip")} />
          </div>
        </div>
      </main>
    </>
  );
}
