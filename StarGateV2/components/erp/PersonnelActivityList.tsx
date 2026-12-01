import Link from "next/link";

import type { PersonnelActivity, PersonnelRelatedReport } from "@/lib/personnel-activity";

import { formatDate } from "@/lib/format/date";

import Box from "@/components/ui/Box/Box";
import PanelTitle from "@/components/ui/PanelTitle/PanelTitle";

import styles from "./PersonnelActivityList.module.css";

const PERSONNEL_RECORD_STATUS_LABEL = {
  "reference-only": "참조 전용",
  "pending-review": "인물별 기록 대조 전",
} as const;

export function PersonnelReferenceReports({ reports }: { reports: readonly PersonnelRelatedReport[] }) {
  if (reports.length === 0) return null;
  return (
    <Box>
      <PanelTitle>관련 작전 보고서</PanelTitle>
      <nav aria-label="관련 작전 보고서">
        <PersonnelActivityList
          rows={reports.map((report) => ({ sessionId: report.sessionId, appearances: [], report }))}
          referenceOnly
        />
      </nav>
    </Box>
  );
}

export default function PersonnelActivityList({
  rows,
  referenceOnly = false,
}: {
  rows: readonly PersonnelActivity[];
  referenceOnly?: boolean;
}) {
  return (
    <div className={styles.eventList}>
      {rows.map(({ sessionId, appearances, report }) => {
        const title = appearances.find((appearance) => appearance.sourceLabel)?.sourceLabel
          ?? report?.sessionTitle
          ?? sessionId;
        const fallback = referenceOnly
          ? report?.locationLabel
          : "이 인물의 활동 기록에 등록된 회차입니다.";
        const body = (
          <>
            <div className={styles.eventCard__head}>
              <span className={styles.eventCode}>{sessionId}</span>
              {report?.createdAt ? (
                <span className={styles.eventMeta}>{formatDate(report.createdAt, "numeric")}</span>
              ) : null}
            </div>
            <div className={styles.eventTitle}>{title}</div>
            {referenceOnly && report?.personnelRecordStatus ? (
              <div className={styles.sessionRole}>
                {PERSONNEL_RECORD_STATUS_LABEL[report.personnelRecordStatus]}
              </div>
            ) : null}
            {appearances.map((appearance) => (
              <div key={JSON.stringify([appearance.role, appearance.summary])}>
                {appearance.role ? <div className={styles.sessionRole}>{appearance.role}</div> : null}
                <p className={styles.eventDesc}>{appearance.summary}</p>
              </div>
            ))}
            {appearances.length === 0 && fallback ? (
              <p className={styles.eventDesc}>{fallback}</p>
            ) : null}
          </>
        );
        return report ? (
          <Link
            key={sessionId}
            href={`/erp/sessions/report/${report.id}`}
            className={`${styles.eventCard} ${styles["eventCard--linked"]}`}
          >
            {body}
          </Link>
        ) : (
          <article key={sessionId} className={styles.eventCard}>
            {body}
          </article>
        );
      })}
    </div>
  );
}
