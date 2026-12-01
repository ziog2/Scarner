import { CountryCode } from '../types/domain';

export interface CachedInspectionRecord {
  hash16: string;
  country: CountryCode;
  updatedAt: string;
  noInspectionsFound: boolean;
  entries: {
    date: string;
    result: string;
    km: number;
  }[];
}

export const LOCAL_INSPECTIONS_CACHE_KEY = 'scarner_inspections_cache';
export const PENDING_INSPECTIONS_SYNC_KEY = 'scarner_pending_inspections_sync';
export const ACTIVE_PORTAL_TARGET_KEY = 'scarner_active_portal_target';

export interface ActivePortalTarget {
  plate: string;
  country: CountryCode;
  isMoto: boolean;
  createdAt: number;
}

let remoteCacheMem: { fetchedAt: number; entries: Record<string, CachedInspectionRecord> } | null =
  null;

export async function hashPlateKey16(country: CountryCode, rawPlate: string): Promise<string> {
  const cleanPlate = rawPlate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const payload = `scarner-km-v1:${country}:${cleanPlate}`;
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchRemoteSharedCache(
  githubRepo: string
): Promise<Record<string, CachedInspectionRecord>> {
  if (remoteCacheMem && Date.now() - remoteCacheMem.fetchedAt < 5 * 60 * 1000) {
    return remoteCacheMem.entries;
  }

  const repo = githubRepo.trim() || 'ziog2/Scarner';
  const urls = [
    `https://raw.githubusercontent.com/${repo}/main/telemetry/inspections-cache.json`,
    `https://raw.githubusercontent.com/${repo}/feat/chrome-extension-v1/telemetry/inspections-cache.json`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!res.ok) continue;
      const json = (await res.json()) as { records?: Record<string, CachedInspectionRecord> };
      if (json && typeof json.records === 'object' && json.records !== null) {
        remoteCacheMem = { fetchedAt: Date.now(), entries: json.records };
        return json.records;
      }
    } catch {
      // Offline or repo file not merged yet
    }
  }

  remoteCacheMem = { fetchedAt: Date.now(), entries: {} };
  return {};
}

export async function lookupCachedInspections(
  country: CountryCode,
  plate: string | null,
  githubRepo = 'ziog2/Scarner'
): Promise<{ record: CachedInspectionRecord; origin: 'local_cache' | 'github_community_cache' } | null> {
  if (!plate) return null;
  const hash16 = await hashPlateKey16(country, plate);

  // 1. Check instant local browser cache
  try {
    const stored = await chrome.storage.local.get([LOCAL_INSPECTIONS_CACHE_KEY]);
    const map = (stored[LOCAL_INSPECTIONS_CACHE_KEY] ?? {}) as Record<
      string,
      CachedInspectionRecord
    >;
    if (map[hash16]) {
      return { record: map[hash16], origin: 'local_cache' };
    }
  } catch {
    // Non-extension test environment
  }

  // 2. Check shared privacy-preserving GitHub open cache
  const remoteMap = await fetchRemoteSharedCache(githubRepo);
  if (remoteMap[hash16]) {
    return { record: remoteMap[hash16], origin: 'github_community_cache' };
  }

  return null;
}

export async function saveCapturedInspections(
  country: CountryCode,
  plate: string,
  entries: { date: string; result: string; km: number }[],
  noInspectionsFound = false
): Promise<CachedInspectionRecord> {
  const hash16 = await hashPlateKey16(country, plate);
  const sortedEntries = [...entries].sort((a, b) => a.date.localeCompare(b.date));

  const record: CachedInspectionRecord = {
    hash16,
    country,
    updatedAt: new Date().toISOString().slice(0, 10),
    noInspectionsFound,
    entries: sortedEntries,
  };

  const stored = await chrome.storage.local.get([
    LOCAL_INSPECTIONS_CACHE_KEY,
    PENDING_INSPECTIONS_SYNC_KEY,
  ]);
  const localMap = (stored[LOCAL_INSPECTIONS_CACHE_KEY] ?? {}) as Record<
    string,
    CachedInspectionRecord
  >;
  const pendingList: CachedInspectionRecord[] = Array.isArray(stored[PENDING_INSPECTIONS_SYNC_KEY])
    ? stored[PENDING_INSPECTIONS_SYNC_KEY]
    : [];

  localMap[hash16] = record;

  // Deduplicate pending sync queue by hash16
  const filteredPending = pendingList.filter((item) => item.hash16 !== hash16);
  filteredPending.push(record);

  await chrome.storage.local.set({
    [LOCAL_INSPECTIONS_CACHE_KEY]: localMap,
    [PENDING_INSPECTIONS_SYNC_KEY]: filteredPending.slice(-40),
  });

  return record;
}
