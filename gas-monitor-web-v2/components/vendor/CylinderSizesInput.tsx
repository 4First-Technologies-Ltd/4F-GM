'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { MAX_SIZE_KG, MAX_SIZES, MIN_SIZE_KG, PRESET_SIZES_KG, inRange, kgFromSize, sizeLabel, tidySizes } from '@/lib/cylinder-sizes';

/**
 * The cylinder sizes a gas vendor fills: tap a common size, or type any weight in kg
 * (0.5 to 1,000). Each chosen size shows as a chip to remove. Value is tidy labels ("12.5 kg").
 */
export function CylinderSizesInput({
  value,
  onChange,
  disabled
}: {
  value: string[];
  onChange: (sizes: string[]) => void;
  disabled?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const has = (kg: number) => value.includes(sizeLabel(kg));

  function add() {
    const kg = kgFromSize(typed);
    if (kg == null || !inRange(kg)) {
      setErr(`Enter a weight between ${MIN_SIZE_KG} and ${MAX_SIZE_KG.toLocaleString()} kg, like 12.5.`);
      return;
    }
    if (value.length >= MAX_SIZES && !has(kg)) {
      setErr(`At most ${MAX_SIZES} sizes.`);
      return;
    }
    onChange(tidySizes([...value, kg]));
    setTyped('');
    setErr(null);
  }

  const togglePreset = (kg: number) => onChange(has(kg) ? value.filter((s) => s !== sizeLabel(kg)) : tidySizes([...value, kg]));

  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-1 block text-sm font-medium text-foreground">Cylinder sizes you fill</legend>
      <p className="text-xs text-muted-foreground">Tap a common size or add your own in kg. Each size is priced at your price per kg.</p>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Common sizes">
        {PRESET_SIZES_KG.map((kg) => (
          <button
            key={kg}
            type="button"
            aria-pressed={has(kg)}
            onClick={() => togglePreset(kg)}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              has(kg) ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-muted text-muted-foreground hover:bg-muted/80'
            }`}
          >
            {sizeLabel(kg)}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <label htmlFor="add-size" className="sr-only">
          Add a size in kg
        </label>
        <input
          id="add-size"
          type="number"
          inputMode="decimal"
          min={MIN_SIZE_KG}
          max={MAX_SIZE_KG}
          step="0.5"
          placeholder="Another size, e.g. 10"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          className="w-44 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
        />
        <span className="text-sm text-muted-foreground">kg</span>
        <button type="button" onClick={add} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted">
          <Plus className="h-4 w-4" /> Add size
        </button>
      </div>
      {err && (
        <p className="text-xs text-destructive" role="alert">
          {err}
        </p>
      )}

      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Sizes you fill">
          {value.map((s) => (
            <li key={s} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">
              {s}
              <button type="button" aria-label={`Remove ${s}`} onClick={() => onChange(value.filter((x) => x !== s))} className="rounded-full p-0.5 hover:bg-primary/20">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
