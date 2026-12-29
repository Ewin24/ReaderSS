/** Save or restore a full backup. Presentational only; `BackupContainer` reads
 * the file and does the work. Shares the OPML panel's look. */
export type BackupStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | { readonly kind: "done"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

export interface BackupPanelProps {
  readonly status: BackupStatus;
  readonly onExport: () => void;
  readonly onRestoreFile: (file: File) => void;
}

export function BackupPanel({ status, onExport, onRestoreFile }: BackupPanelProps) {
  const working = status.kind === "working";

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // So choosing the same file again still fires a change event.
    input.value = "";
    if (file) onRestoreFile(file);
  }

  return (
    <section class="opml-panel" aria-label="Backup">
      <h3 class="opml-panel__title">Backup</h3>
      <p class="opml-panel__hint">
        Everything lives in this browser only. A backup holds your feeds, notes, articles, read
        state and stars. Restoring one adds to what you have and deletes nothing.
      </p>
      <div class="opml-panel__actions">
        <label class="opml-panel__import">
          <span>Restore backup</span>
          <input
            type="file"
            accept=".json,application/json"
            disabled={working}
            onChange={handleFileChange}
          />
        </label>
        <button type="button" class="btn" disabled={working} onClick={onExport}>
          Save backup
        </button>
      </div>
      <div class="opml-panel__feedback" role="status" aria-live="polite">
        {status.kind === "working" && <p class="opml-panel__status">Working…</p>}
        {status.kind === "done" && <p class="opml-panel__status">{status.message}</p>}
        {status.kind === "error" && (
          <p class="opml-panel__status opml-panel__status--error">{status.message}</p>
        )}
      </div>
    </section>
  );
}
