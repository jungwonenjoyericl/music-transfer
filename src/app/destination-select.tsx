"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { directions, type TransferDirection } from "@/lib/direction";
import type { SourcePlaylist } from "@/lib/workflow-types";
import { errorText, requestJson } from "./workflow-http";

export function DestinationSelect({ direction, targetOnly, disabled, value, onChange }: {
  direction: TransferDirection;
  targetOnly?: boolean;
  disabled?: boolean;
  value: string;
  onChange: (id: string) => void;
}) {
  const id = useId();
  const [choices, setChoices] = useState<SourcePlaylist[]>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { targetName } = directions[direction];

  async function loadChoices() {
    setError("");
    setLoading(true);
    const fallback = `Playlists could not be loaded from ${targetName}.`;
    try {
      const params = new URLSearchParams({ direction, ...(targetOnly && { targetOnly: "true" }) });
      const { playlists } = await requestJson<{ playlists: SourcePlaylist[] }>(`/api/playlists/destinations?${params}`, fallback);
      setChoices(playlists);
    } catch (issue) {
      setError(errorText(issue, fallback));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!choices || !value || choices.some((item) => item.id === value)) return;
    onChange("");
  }, [value, choices, onChange]);

  return (
    <div className="destination-choice">
      {choices ? <label htmlFor={id}>Destination playlist on {targetName}</label> : <strong>Destination playlist on {targetName}</strong>}
      {!choices ? (
        <div className="destination-option">
          <span>Create a new playlist</span>
          <button type="button" className="text-button" disabled={disabled || loading} onClick={() => void loadChoices()}>
            {loading ? "Loading playlists…" : "Choose an existing playlist"}
          </button>
        </div>
      ) : (
        <div className="select-shell">
          <select id={id} className="select-control" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="">Create a new playlist</option>
            {choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <ChevronDown size={16} className="select-chevron" aria-hidden="true" />
        </div>
      )}
      {error && <p className="notice" role="alert">{error}</p>}
      {choices?.length === 0 && <p className="summary-caption">This account has no playlists available to update.</p>}
    </div>
  );
}
