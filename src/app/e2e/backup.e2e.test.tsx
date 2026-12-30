import { articleSourceStub } from "../../test/doubles/articleSourceStub";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { createIdbLocalStore } from "../../adapters/store/idbLocalStore";
import { openReaderSSDatabase } from "../../adapters/store/schema";
import { ServicesProvider } from "../providers/ServicesContext";
import { createEntry } from "../../domain/models/Entry";
import { createFeed } from "../../domain/models/Feed";
import { opmlCodecStub } from "../../test/doubles/opmlCodecStub";
import { downloadTextFile } from "../../ui/downloadTextFile";
import { BackupContainer } from "../../ui/containers/BackupContainer";

vi.mock("../../ui/downloadTextFile", () => ({ downloadTextFile: vi.fn() }));
afterEach(() => vi.clearAllMocks());

const FEED_ID = "https://a.example/feed.xml";
const at = "2026-08-19T10:00:00.000Z";

async function renderBackup() {
  const db = await openReaderSSDatabase();
  const localStore = createIdbLocalStore(db);
  const onRestored = vi.fn();
  render(
    <ServicesProvider
      services={{
        localStore,
        clock: { now: () => at },
        feedSource: { fetchFeed: vi.fn() },
        feedParser: { parse: vi.fn() },
        opmlCodec: opmlCodecStub,
        articleSource: articleSourceStub,
      }}
    >
      <BackupContainer onRestored={onRestored} />
    </ServicesProvider>,
  );
  return { db, localStore, onRestored };
}

function chooseFile(text: string) {
  fireEvent.change(screen.getByLabelText(/restore backup/i), {
    target: { files: [new File([text], "backup.json")] },
  });
}

describe("BackupContainer, over the real store", () => {
  it("brings the library back, with its stars and notes, after everything was lost", async () => {
    const { db, localStore, onRestored } = await renderBackup();
    await localStore.putFeed(
      createFeed({
        id: FEED_ID,
        url: FEED_ID,
        normalizedUrl: FEED_ID,
        title: "A",
        note: "why",
        addedAt: at,
      }),
    );
    await localStore.putEntry({
      ...createEntry({
        id: "a:1",
        feedId: FEED_ID,
        contentHash: "h",
        title: "Post",
        link: "https://a.example/1",
        publishedAt: at,
        fetchedAt: at,
      }),
      starred: 1,
      starredChangedAt: at,
    });

    fireEvent.click(screen.getByRole("button", { name: /save backup/i }));
    await screen.findByText(/backup made: 1 feed, 1 article\./i);
    const [{ filename, text }] = vi.mocked(downloadTextFile).mock.calls[0];
    expect(filename).toBe("readerss-backup-2026-08-19.json");

    await localStore.deleteFeed(FEED_ID);
    chooseFile(text);

    await screen.findByText(/restored: 1 feed and 1 article added/i);
    expect((await localStore.getFeed(FEED_ID))?.note).toBe("why");
    expect(await localStore.listStarredEntries()).toHaveLength(1);
    expect(onRestored).toHaveBeenCalledTimes(1);
    db.close();
  });

  it("explains a file that is not a backup, and restores nothing", async () => {
    const { db, onRestored } = await renderBackup();

    chooseFile("<opml/>");

    expect(await screen.findByText(/not a readerss backup/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /save backup/i })).toBeEnabled());
    expect(onRestored).not.toHaveBeenCalled();
    db.close();
  });
});
