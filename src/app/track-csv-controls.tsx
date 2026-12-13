"use client";

import { CircleAlert, LoaderCircle, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { trackCsvMaxBytes } from "@/lib/track-csv";
import styles from "./track-csv-controls.module.css";
import { errorText } from "./workflow-http";

const sampleCsv = "\uFEFFtitle,artist,duration_ms\r\nWindow to the Courtyard,Signe Väst,218000\r\nSo Close,Alva Jun,204000\r\n";

function downloadExample() {
  const blob = new Blob([sampleCsv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "musictransfer-example.csv";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TrackCsvImport({ disabled, onImport }: {
  disabled?: boolean;
  onImport: (file: { csv: string; name: string }) => void | Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || disabled || busy) return;
    setError("");
    if (file.size > trackCsvMaxBytes) {
      setError("The CSV file must be 2 MB or smaller.");
      return;
    }

    setBusy(true);
    try {
      const csv = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const name = file.name.replace(/\.(?:csv|tsv)$/iu, "").trim() || "Imported playlist";
      await onImport({ csv, name });
    } catch (error) {
      setError(errorText(error, "The file could not be read. Save it as a UTF-8 CSV and try again."));
    } finally {
      setBusy(false);
    }
  }

  function chooseFile() {
    setError("");
    input.current?.click();
  }

  return (
    <div>
      <input ref={input} hidden type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={load} />
      <div className={styles.actions}>
        <button className="button button-outline" type="button" disabled={disabled || busy} onClick={chooseFile}>
          {busy ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
          {busy ? "Importing…" : "Import CSV"}
        </button>
        <button className="text-button" type="button" onClick={downloadExample}>
          Download sample CSV
        </button>
      </div>
      {error && <p className="notice error-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
    </div>
  );
}
