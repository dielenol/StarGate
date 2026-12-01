import { redirect, notFound } from "next/navigation";
import { ObjectId } from "mongodb";

import { getActiveSession } from "@/lib/auth/active-session";
import { findCharacterById } from "@/lib/db/characters";
import { loadPersonnelDetail } from "@/lib/personnel-detail";

import DossierClient from "./DossierClient";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PersonnelDetailPage({ params }: PageProps) {
  const session = await getActiveSession();
  if (!session?.user) redirect("/login");

  const { id } = await params;
  if (!ObjectId.isValid(id)) notFound();

  const character = await findCharacterById(id);
  if (!character) notFound();

  // 최초 화면은 연관 조회 장애에도 본문을 보여준다. 조회 API는 오류를 전달한다.
  const detail = await loadPersonnelDetail(character, session.user, { allowPartial: true });
  if (!detail) notFound();

  return <DossierClient initialDetail={JSON.parse(JSON.stringify(detail))} />;
}
