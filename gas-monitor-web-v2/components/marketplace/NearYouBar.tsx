'use client';

import { useState } from 'react';
import { LocateFixed, MapPin, X } from 'lucide-react';
import { STATE_NAMES } from '@/lib/nigeria';
import type { useVisitorLocation } from '@/lib/use-location';

type Loc = ReturnType<typeof useVisitorLocation>;

/**
 * Above the marketplace results. A first visit is asked to share a location (or
 * pick a state) so the nearest suppliers come first; afterwards it says what the
 * list is sorted by, with a way to change it.
 */
export function NearYouBar({ loc }: { loc: Loc }) {
  const [changing, setChanging] = useState(false);
  if (!loc.loaded) return null;

  const statePicker = (
    <select
      aria-label="Choose your state"
      defaultValue=""
      onChange={(e) => {
        if (e.target.value) {
          loc.chooseState(e.target.value);
          setChanging(false);
        }
      }}
      className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
    >
      <option value="">Choose your state…</option>
      {STATE_NAMES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );

  const locateButton = (
    <button
      type="button"
      onClick={() => {
        loc.followMyLocation();
        setChanging(false);
      }}
      className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
    >
      <LocateFixed className="h-4 w-4" aria-hidden />
      Use my location
    </button>
  );

  if (loc.shouldAsk || changing) {
    return (
      <div className="relative mb-6 rounded-xl border border-primary/30 bg-primary/5 p-4">
        {loc.shouldAsk && (
          <button
            type="button"
            onClick={loc.dismiss}
            aria-label="Not now"
            className="absolute right-3 top-3 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <p className="pr-6 text-sm font-semibold text-foreground">See the suppliers nearest to you first</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Share your location, or pick your state. Your location only sorts this list and is not saved.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {locateButton}
          {statePicker}
          {changing && (
            <button type="button" onClick={() => setChanging(false)} className="text-sm text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          )}
        </div>
      </div>
    );
  }

  let text: string;
  if (loc.choice?.kind === 'state') text = `Suppliers in ${loc.choice.state} first`;
  else if (loc.status === 'locating') text = 'Finding your location…';
  else if (loc.status === 'granted') text = 'Nearest suppliers first';
  else if (loc.status === 'denied') text = 'Location is blocked in your browser. Pick your state instead.';
  else if (loc.status === 'unavailable') text = 'Could not get your location. Pick your state instead.';
  else text = 'Showing all suppliers';

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <MapPin className="h-4 w-4 text-primary" aria-hidden />
      <span>{text}</span>
      <button type="button" onClick={() => setChanging(true)} className="font-medium text-primary hover:text-primary/80">
        Change
      </button>
    </div>
  );
}
