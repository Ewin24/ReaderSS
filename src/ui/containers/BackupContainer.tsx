/** Binds `BackupPanel` to the backup services: reads the chosen file, and hands
 * the browser the file to save. */
import { useCallback, useState } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import { describeError } from "../../domain/errors/describeError";
import { exportBackup, restoreBackup } from "../../services/backup";
import { BackupPanel, type BackupStatus } from "../components/BackupPanel";
import { downloadTextFile } from "../downloadTextFile";
import { requestPersistentStorage } from "../requestPersistentStorage";

export interface BackupContainerProps {
  /** Called after a restore, so the parent can reload what it shows. */
  readonly onRestored?: () => void;
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`;
}

export function BackupContainer({ onRestored }: BackupContainerProps) {
  const services = useServices();
  const [status, setStatus] = useState<BackupStatus>({ kind: "idle" });

  const run = useCallback((work: () => Promise<BackupStatus>) => {
    setStatus({ kind: "working" });
    work()
      .catch((error: unknown): BackupStatus => ({ kind: "error", message: describeError(error) }))
      .then(setStatus);
  }, []);

  const handleExport = useCallback(
    () =>
      run(async () => {
        const result = await exportBackup(services);
        if (result.status === "error") {
          return { kind: "error", message: `The backup could not be made. ${result.message}` };
        }
        downloadTextFile({
          filename: `readerss-backup-${result.exportedAt.slice(0, 10)}.json`,
          text: result.text,
          mimeType: "application/json",
        });
        requestPersistentStorage();
        return {
          kind: "done",
          message: `Backup made: ${count(result.feedCount, "feed")}, ${count(result.entryCount, "article")}. Keep the file somewhere other than this device.`,
        };
      }),
    [services, run],
  );

  const handleRestoreFile = useCallback(
    (file: File) =>
      run(async () => {
        const result = await restoreBackup(services, await file.text());
        if (result.status === "error") return { kind: "error", message: result.message };
        onRestored?.();
        const skipped =
          result.skippedCount > 0
            ? ` ${count(result.skippedCount, "damaged record")} left out.`
            : "";
        return {
          kind: "done",
          message: `Restored: ${count(result.feedsAdded, "feed")} and ${count(result.entriesAdded, "article")} added, ${count(result.entriesUpdated, "article")} updated.${skipped}`,
        };
      }),
    [services, run, onRestored],
  );

  return <BackupPanel status={status} onExport={handleExport} onRestoreFile={handleRestoreFile} />;
}
