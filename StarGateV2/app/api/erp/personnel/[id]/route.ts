import { NextResponse } from "next/server";

import { getActiveSession } from "@/lib/auth/active-session";
import { findCharacterById } from "@/lib/db/characters";
import { isValidObjectId } from "@/lib/db/utils";
import { getPersonnelViewerScope, loadPersonnelDetail } from "@/lib/personnel-detail";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const headers = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, context: RouteContext) {
  const session = await getActiveSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const { id } = await context.params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "잘못된 ID 형식입니다." }, { status: 400, headers });
  }

  try {
    const character = await findCharacterById(id);
    const detail = character ? await loadPersonnelDetail(character, session.user) : null;
    if (!detail) {
      return NextResponse.json(
        { error: "캐릭터를 찾을 수 없습니다." },
        { status: 404, headers },
      );
    }

    return NextResponse.json(detail, { headers });
  } catch {
    return NextResponse.json(
      { error: "신원조회 상세 조회 실패" },
      { status: 500, headers: { ...headers, "X-Personnel-Viewer-Scope": getPersonnelViewerScope(session.user) } },
    );
  }
}
