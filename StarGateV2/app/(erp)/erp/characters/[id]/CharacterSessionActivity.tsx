"use client";

import Link from "next/link";

import type { InitialCharacterSessionActivity } from "@/lib/personnel-detail";

import { useCharacterSessionActivityQuery } from "@/hooks/queries/useCharactersQuery";

import PersonnelActivityList, { PersonnelReferenceReports } from "@/components/erp/PersonnelActivityList";
import Box from "@/components/ui/Box/Box";
import PanelTitle from "@/components/ui/PanelTitle/PanelTitle";

import styles from "./page.module.css";

const RECENT_ACTIVITY_COUNT = 3;

export default function CharacterSessionActivity({
  characterId,
  initialHistory,
}: {
  characterId: string;
  initialHistory: InitialCharacterSessionActivity;
}) {
  const { data, isError } = useCharacterSessionActivityQuery(characterId, initialHistory.detail);
  if (data === null) return null;
  const detail = data ?? initialHistory.detail;
  const activity = isError ? initialHistory.publicActivity : detail.activity;
  const recentActivity = activity.slice(0, RECENT_ACTIVITY_COUNT);
  const previousActivity = activity.slice(RECENT_ACTIVITY_COUNT);
  const historyUnavailable = isError || detail.historyUnavailable;

  return (
    <>
      {activity.length > 0 || historyUnavailable ? (
        <Box>
          <PanelTitle
            right={
              <Link className={styles.sessionDossierLink} href={`/erp/personnel/${characterId}`}>
                신원조회
              </Link>
            }
          >
            세션별 활동
          </PanelTitle>
          {historyUnavailable ? (
            <p role="status">일부 세션별 활동을 불러오지 못했습니다. 새로고침해 주세요.</p>
          ) : null}
          {recentActivity.length > 0 ? <PersonnelActivityList rows={recentActivity} /> : null}
          {previousActivity.length > 0 ? (
            <details className={styles.previousSessionActivity}>
              <summary>이전 활동 {previousActivity.length}건</summary>
              <PersonnelActivityList rows={previousActivity} />
            </details>
          ) : null}
        </Box>
      ) : null}
      {isError ? null : <PersonnelReferenceReports reports={detail.referenceReports} />}
    </>
  );
}
