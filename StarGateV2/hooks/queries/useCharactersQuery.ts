import { useQuery } from "@tanstack/react-query";

import { useRealtimeRefetchInterval } from "@/lib/realtime/client-context";
import type {
  AgentCharacter,
  CharacterTier,
} from "@/types/character";
import type {
  AgentCharacterCard,
  CharacterListItem,
} from "@/lib/db/characters";
import type { CharacterSessionActivityDto, PersonnelDetailDto } from "@/lib/personnel-detail";

export type AgentTierFilter = CharacterTier | "ALL";
export type AgentCharacterCardDto = Omit<AgentCharacterCard, "_id"> & {
  _id: string;
};
/** 신원조회 목록 행 — `CharacterListItem` 의 `_id` string 직렬화 형. */
export type CharacterListItemDto = Omit<CharacterListItem, "_id"> & {
  _id: string;
};
const CHARACTER_STALE_TIME_MS = 20 * 60 * 1000;
const PERSONNEL_DETAIL_QUERY_OPTIONS = {
  staleTime: 0,
  gcTime: 0,
  // 보고서 ACL/세션 등급 변경은 실시간 갱신 이벤트가 없어도 재검사한다.
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
  refetchIntervalInBackground: false,
} as const;

/**
 * 캐시 키 매트릭스 (Phase 4)
 *
 *  ["characters"]                      — 호환 root 키. 모든 invalidate 의 prefix.
 *  ["characters", "agent"]             — `/erp/characters` AGENT 카탈로그 root
 *  ["characters", "agent", tier]       — tier 별 AGENT 카탈로그
 *  ["characters", "agent", "id", id]   — 개별 AGENT detail
 *  ["personnel"]                       — `/erp/personnel` 마스킹 카탈로그
 *  ["personnel", id, viewerScope]      — 뷰어별 개별 dossier
 */

export const characterKeys = {
  /** prefix invalidate 용 root — agent / personnel 모두 무효화. */
  all: ["characters"] as const,
  agent: {
    all: ["characters", "agent"] as const,
    byTier: (tier: AgentTierFilter) =>
      ["characters", "agent", tier] as const,
    byId: (id: string) => ["characters", "agent", "id", id] as const,
  },
  /** 호환 — 기존 호출처(byTier) 가 그대로 동작하도록 alias 유지. */
  byTier: (tier: AgentTierFilter) =>
    ["characters", "agent", tier] as const,
} as const;

export const personnelKeys = {
  all: ["personnel"] as const,
  byId: (id: string) => ["personnel", id] as const,
  detail: (id: string, viewerScope: string) =>
    [...personnelKeys.byId(id), viewerScope] as const,
  activity: (id: string, viewerScope: string) =>
    [...personnelKeys.byId(id), "activity", viewerScope] as const,
} as const;

/* ── Fetchers ── */

async function fetchAgentCharacters(
  tier: AgentTierFilter,
): Promise<AgentCharacterCardDto[]> {
  const res = await fetch(`/api/erp/characters?tier=${tier}`);
  if (!res.ok) throw new Error("캐릭터 목록을 불러올 수 없습니다.");
  const data = await res.json();
  return data.characters;
}

async function fetchAgentCharacterById(id: string): Promise<AgentCharacter> {
  const res = await fetch(`/api/erp/characters/${id}`);
  if (!res.ok) throw new Error("캐릭터를 불러올 수 없습니다.");
  const data = await res.json();
  return data.character as AgentCharacter;
}

async function fetchPersonnelCharacters(): Promise<CharacterListItemDto[]> {
  const res = await fetch("/api/erp/personnel");
  if (!res.ok) throw new Error("신원조회 목록을 불러올 수 없습니다.");
  const data = await res.json();
  return data.characters;
}

async function fetchScopedPersonnelData<T extends { viewerScope: string }>(
  url: string,
  viewerScope: string,
  signal: AbortSignal,
): Promise<T | null> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (!res.ok) {
    const actualScope = res.headers.get("X-Personnel-Viewer-Scope");
    if (actualScope !== null && actualScope !== viewerScope) return null;
    throw new Error("신원 기록을 불러올 수 없습니다.");
  }
  const data: T = await res.json();
  return data.viewerScope === viewerScope ? data : null;
}

/* ── Hooks ── */

/** AGENT 캐릭터 카탈로그 — `/erp/characters` 카탈로그에서 사용. */
export function useAgentCharactersQuery(
  tier: AgentTierFilter,
  options?: { initialData?: AgentCharacterCardDto[] },
) {
  return useQuery({
    queryKey: characterKeys.agent.byTier(tier),
    queryFn: () => fetchAgentCharacters(tier),
    staleTime: CHARACTER_STALE_TIME_MS,
    initialData: options?.initialData,
  });
}

/** 개별 AGENT 캐릭터 detail. */
export function useAgentCharacterQuery(
  id: string,
  options?: { initialData?: AgentCharacter; enabled?: boolean },
) {
  const refetchInterval = useRealtimeRefetchInterval(60_000);
  return useQuery({
    queryKey: characterKeys.agent.byId(id),
    queryFn: () => fetchAgentCharacterById(id),
    staleTime: CHARACTER_STALE_TIME_MS,
    refetchInterval,
    refetchIntervalInBackground: false,
    enabled: options?.enabled ?? true,
    initialData: options?.initialData,
  });
}

/** Personnel 카탈로그 — AGENT + NPC, 목록 projection + lore 마스킹 결과. */
export function usePersonnelQuery(options?: {
  initialData?: CharacterListItemDto[];
}) {
  return useQuery({
    queryKey: personnelKeys.all,
    queryFn: fetchPersonnelCharacters,
    staleTime: CHARACTER_STALE_TIME_MS,
    initialData: options?.initialData,
  });
}

/** 개별 Personnel dossier. */
export function usePersonnelByIdQuery(
  id: string,
  initialData: PersonnelDetailDto,
) {
  return useQuery({
    ...PERSONNEL_DETAIL_QUERY_OPTIONS,
    queryKey: personnelKeys.detail(id, initialData.viewerScope),
    queryFn: ({ signal }) => fetchScopedPersonnelData<PersonnelDetailDto>(
      `/api/erp/personnel/${id}`,
      initialData.viewerScope,
      signal,
    ),
    refetchOnMount: initialData.historyUnavailable,
    enabled: Boolean(id),
    initialData,
  });
}

export function useCharacterSessionActivityQuery(
  id: string,
  initialData: CharacterSessionActivityDto,
) {
  return useQuery({
    ...PERSONNEL_DETAIL_QUERY_OPTIONS,
    queryKey: personnelKeys.activity(id, initialData.viewerScope),
    queryFn: ({ signal }) => fetchScopedPersonnelData<CharacterSessionActivityDto>(
      `/api/erp/personnel/${id}/activity`,
      initialData.viewerScope,
      signal,
    ),
    refetchOnMount: initialData.historyUnavailable,
    enabled: Boolean(id),
    initialData,
  });
}
