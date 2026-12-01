import { NextResponse } from "next/server";

import { getActiveSession } from "@/lib/auth/active-session";
import { findCharacterById } from "@/lib/db/characters";
import { isValidObjectId } from "@/lib/db/utils";
import { getPersonnelViewerScope, loadCharacterSessionActivity } from "@/lib/personnel-detail";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getActiveSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "잘못된 ID 형식입니다." }, { status: 400, headers });
  }

  try {
    const character = await findCharacterById(id);
    const history = character ? await loadCharacterSessionActivity(character, session.user) : null;
    if (!history) {
      return NextResponse.json(
        { error: "캐릭터를 찾을 수 없습니다." },
        { status: 404, headers },
      );
    }
    return NextResponse.json(history.detail, { headers });
  } catch {
    return NextResponse.json(
      { error: "세션별 활동을 불러오지 못했습니다." },
      { status: 500, headers: { ...headers, "X-Personnel-Viewer-Scope": getPersonnelViewerScope(session.user) } },
    );
  }
}
