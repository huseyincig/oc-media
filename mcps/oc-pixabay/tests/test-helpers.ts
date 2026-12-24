import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "vitest";
import type { FetchLike, PixabayImageHit, PixabayVideoHit, ToolResult } from "../src/index";

export const tempDirs: string[] = [];

export function tempDir(prefix = "oc-pixabay-test-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

export interface RecordedCall {
  url: string;
  init?: RequestInit;
}

export function mockFetch(
  handler: (url: URL, init?: RequestInit, index?: number) => Response | Promise<Response>,
): { fetchImpl: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url: href, init });
    return handler(new URL(href), init, calls.length - 1);
  };
  return { fetchImpl, calls };
}

export function imageHit(id: number, overrides: Partial<PixabayImageHit> = {}): PixabayImageHit {
  return {
    id,
    pageURL: `https://pixabay.com/photos/item-${id}/`,
    type: "photo",
    tags: "alpha, beta, gamma, delta, epsilon, zeta, eta, theta, iota, kappa",
    previewURL: `https://cdn.pixabay.com/photo/${id}-preview.jpg`,
    previewWidth: 150,
    previewHeight: 100,
    webformatURL: `https://cdn.pixabay.com/photo/${id}-web.jpg`,
    webformatWidth: 640,
    webformatHeight: 427,
    largeImageURL: `https://cdn.pixabay.com/photo/${id}-large.jpg`,
    imageWidth: 4000,
    imageHeight: 2667,
    imageSize: 1000,
    user: "Tester",
    user_id: 1,
    ...overrides,
  };
}

export function videoHit(id: number, overrides: Partial<PixabayVideoHit> = {}): PixabayVideoHit {
  return {
    id,
    pageURL: `https://pixabay.com/videos/item-${id}/`,
    type: "film",
    tags: "one, two, three, four, five, six, seven, eight, nine, ten",
    duration: 42,
    videos: {
      large: {
        url: `https://cdn.pixabay.com/video/${id}-large.mp4`,
        width: 1920,
        height: 1080,
        size: 5000,
        thumbnail: `https://cdn.pixabay.com/video/${id}-large.jpg`,
      },
      medium: {
        url: `https://cdn.pixabay.com/video/${id}-medium.mp4`,
        width: 1280,
        height: 720,
        size: 2500,
        thumbnail: `https://cdn.pixabay.com/video/${id}-medium.jpg`,
      },
      small: {
        url: `https://cdn.pixabay.com/video/${id}-small.mp4`,
        width: 640,
        height: 360,
        size: 800,
        thumbnail: `https://cdn.pixabay.com/video/${id}-small.jpg`,
      },
      tiny: {
        url: `https://cdn.pixabay.com/video/${id}-tiny.mp4`,
        width: 320,
        height: 180,
        size: 200,
        thumbnail: `https://cdn.pixabay.com/video/${id}-tiny.jpg`,
      },
    },
    user: "Filmer",
    user_id: 2,
    ...overrides,
  };
}

export function toolJson(result: ToolResult): Record<string, any> {
  expect(result.isError).not.toBe(true);
  return JSON.parse(result.content[0].text) as Record<string, any>;
}
