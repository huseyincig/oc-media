import { describe, expect, it } from "vitest";
import { createAssetListingCache, type AssetListing } from "../src/asset-rows.js";

const listing = (tag: string): AssetListing => ({
  workspaceRoot: "/ws",
  assets: [{ path: tag }],
  totalCount: 1,
  truncated: false,
});

function deferred(rejectOnAbort: boolean) {
  let resolve!: (value: AssetListing) => void;
  const scan = (signal: AbortSignal): Promise<AssetListing> =>
    new Promise<AssetListing>((done, fail) => {
      resolve = done;
      if (rejectOnAbort) signal.addEventListener("abort", () => fail(new Error("scan aborted")), { once: true });
    });
  return { scan, resolve: (tag: string) => resolve(listing(tag)) };
}

describe("createAssetListingCache", () => {
  it("does not cache an older result that finishes after a newer refresh", async () => {
    const cache = createAssetListingCache(60_000);
    const older = deferred(false);
    const newer = deferred(false);
    const first = cache.load("/ws", "key", false, older.scan);
    const second = cache.load("/ws", "key", true, newer.scan);
    newer.resolve("new");
    await second;
    older.resolve("old");
    await first;
    expect(cache.get("key")?.assets).toEqual([{ path: "new" }]);
  });

  it("gives a superseded caller the refreshed result", async () => {
    const cache = createAssetListingCache(60_000);
    const newer = deferred(true);
    const first = cache.load("/ws", "key", false, deferred(true).scan);
    const second = cache.load("/ws", "key", true, newer.scan);
    newer.resolve("new");
    await expect(first).resolves.toMatchObject({ assets: [{ path: "new" }] });
    await expect(second).resolves.toMatchObject({ assets: [{ path: "new" }] });
  });

  it("rejects pending scans on disposal and caches nothing", async () => {
    const lifecycle = new AbortController();
    const cache = createAssetListingCache(60_000, lifecycle.signal);
    const first = cache.load("/ws", "key", false, deferred(true).scan);
    const second = cache.load("/ws", "key", true, deferred(true).scan);
    const outcomes = Promise.allSettled([first, second]);
    lifecycle.abort();
    expect((await outcomes).map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect(cache.get("key")).toBeUndefined();
  });
});
