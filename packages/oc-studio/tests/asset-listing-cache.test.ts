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

  it("keeps concurrent loads of different keys cached", async () => {
    const cache = createAssetListingCache(60_000);
    const one = deferred(false);
    const two = deferred(false);
    const first = cache.load("/ws", "one", false, one.scan);
    const second = cache.load("/ws", "two", false, two.scan);
    one.resolve("one");
    two.resolve("two");
    await Promise.all([first, second]);
    expect(cache.get("one")?.assets).toEqual([{ path: "one" }]);
    expect(cache.get("two")?.assets).toEqual([{ path: "two" }]);
  });

  it("scans once for concurrent loads of the same key", async () => {
    const cache = createAssetListingCache(60_000);
    const shared = deferred(false);
    let scans = 0;
    const scan = (signal: AbortSignal): Promise<AssetListing> => {
      scans += 1;
      return shared.scan(signal);
    };
    const first = cache.load("/ws", "key", false, scan);
    const second = cache.load("/ws", "key", false, scan);
    shared.resolve("only");
    const [left, right] = await Promise.all([first, second]);
    expect(scans).toBe(1);
    expect(right).toEqual(left);
    expect(right.assets[0]).not.toBe(left.assets[0]);
  });

  it("does not join or cache a scan that started before clear", async () => {
    const cache = createAssetListingCache(60_000);
    const older = deferred(false);
    const newer = deferred(false);
    let newerScans = 0;
    const first = cache.load("/ws", "key", false, older.scan);
    cache.clear("/ws");
    const second = cache.load("/ws", "key", false, (signal) => {
      newerScans += 1;
      return newer.scan(signal);
    });
    expect(newerScans).toBe(1);
    newer.resolve("new");
    await second;
    older.resolve("old");
    await first;
    expect(cache.get("key")?.assets).toEqual([{ path: "new" }]);
  });

  it("evicts the least recently used entry beyond 64", async () => {
    const cache = createAssetListingCache(60_000);
    const put = (key: string) => cache.load("/ws", key, false, async () => listing(key));
    for (let index = 0; index < 64; index += 1) await put(`key-${index}`);
    expect(cache.get("key-0")).toBeDefined();
    await put("key-64");
    expect(cache.get("key-1")).toBeUndefined();
    expect(cache.get("key-0")).toBeDefined();
    expect(cache.get("key-64")).toBeDefined();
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
