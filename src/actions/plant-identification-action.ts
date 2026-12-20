"use server";

import { getPrisma } from "@/lib/prisma";
import { getActor, toActionResult } from "@/lib/core-adapter";
import {
  getAiProviderConfig,
  chatCompletion,
  ChatMessage,
} from "@/lib/ai-provider";
import { checkPlantIdentificationLimit } from "@/core/plant-identification/check-plant-identification-limit";
import {
  AI_IDENTIFY_RATE_LIMIT_PER_DAY,
  AI_IDENTIFY_RATE_LIMIT_PER_MINUTE,
  type PlantIdentificationLimits,
} from "@/core/plant-identification/limits";
import {
  matchIdentifiedPlants,
  type IdentifiedPlant,
} from "@/core/plant-identification/match-identified-plants";
import { recordPlantIdentification } from "@/core/plant-identification/record-plant-identification";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { reportError } from "@/lib/report-error";

/** 画面に渡す候補。中身は core の IdentifiedPlant と同じ */
export type PlantIdentificationCandidate = IdentifiedPlant;

// 現行形式は {"plants":[...]}。旧形式 {"candidates":[...]} と裸配列にも
// フォールバックし、モデルが慣れたキー名で返しても救済できるようにする。
// 要素の形は core の matchIdentifiedPlants() が確かめる（形のおかしい候補は捨てる）
type IdentifyPlantResponse =
  | { plants?: unknown; candidates?: unknown }
  | unknown[];

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);

/**
 * レート制限の上限を解決する。
 * 既定値は本番想定だが、AIをモックするE2E等では環境変数で緩められるようにする。
 */
function resolveRateLimit(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** core に渡す回数の上限。core は環境変数を読まないので、ここで決める */
function resolveRateLimits(): PlantIdentificationLimits {
  return {
    perMinute: resolveRateLimit(
      process.env.AI_IDENTIFY_RATE_LIMIT_PER_MINUTE,
      AI_IDENTIFY_RATE_LIMIT_PER_MINUTE,
    ),
    perDay: resolveRateLimit(
      process.env.AI_IDENTIFY_RATE_LIMIT_PER_DAY,
      AI_IDENTIFY_RATE_LIMIT_PER_DAY,
    ),
  };
}

function tryParseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    // noop
  }

  // 先頭/末尾に余計な文字が混じるケースを救済
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1)) as T;
    } catch {
      // noop
    }
  }

  const firstBracket = text.indexOf("[");
  const lastBracket = text.lastIndexOf("]");
  if (
    firstBracket !== -1 &&
    lastBracket !== -1 &&
    lastBracket > firstBracket
  ) {
    try {
      return JSON.parse(text.slice(firstBracket, lastBracket + 1)) as T;
    } catch {
      // noop
    }
  }

  return undefined;
}

// AIで写真に写っている植物 (複数可) の名前を判定する
export async function identifyPlantFromImage(
  image: File
): Promise<ActionResult<{ candidates: PlantIdentificationCandidate[] }>> {
  const actor = await getActor();
  if (!actor) {
    return {
      success: false,
      code: ActionErrorCode.AUTH_REQUIRED,
      message: "ログインが必要です。",
    };
  }

  const db = getPrisma();

  // 有料APIの濫用を防ぐため、ユーザー単位で直近の実行回数を制限する（数えるのは core）
  const limit = await checkPlantIdentificationLimit(db, actor, { limits: resolveRateLimits() });
  if (!limit.ok) {
    return toActionResult(limit.error);
  }

  if (!image) {
    return {
      success: false,
      code: ActionErrorCode.VALIDATION_ERROR,
      message: "画像を選択してください。",
    };
  }

  if (!SUPPORTED_IMAGE_TYPES.has(image.type)) {
    return {
      success: false,
      code: ActionErrorCode.VALIDATION_ERROR,
      message: "サポートされていないファイル形式です（JPEG/PNGのみ）。",
    };
  }

  if (image.size > MAX_IMAGE_BYTES) {
    return {
      success: false,
      code: ActionErrorCode.VALIDATION_ERROR,
      message: "ファイルサイズは5MB以下にしてください。",
    };
  }

  const aiConfig = getAiProviderConfig();
  if (!aiConfig) {
    return {
      success: true,
      message:
        "AI判定が未設定のため、植物名の候補を表示できません。検索または手入力してください。",
      data: { candidates: [] },
    };
  }

  // API消費の直前に実行を記録する。API失敗も1回として数え、エラー時の連打を抑える
  const recorded = await recordPlantIdentification(db, actor);
  if (!recorded.ok) {
    return toActionResult(recorded.error);
  }

  try {
    const buffer = Buffer.from(await image.arrayBuffer());
    const base64 = buffer.toString("base64");
    const dataUrl = `data:${image.type};base64,${base64}`;

    const systemPrompt = [
      "あなたは写真に写っている植物をすべて見つけて、それぞれの植物名を推定するアシスタントです。",
      "出力は必ずJSONのみ（説明文なし）で返してください。",
      "",
      "要件:",
      '- 形式: {"plants":[{"name":"植物名","confidence":0.0}]}',
      "- 写真に写っている植物を種類ごとに1件ずつ列挙し、最も確からしい名前を付ける",
      "- 同じ植物に別の有力な名前がある場合は、別の1件として追加してよい",
      "- plantsは最大5件",
      "- nameは日本語の一般的な呼称を優先（分からなければ英名でも可）",
      "- confidenceは0〜1の小数（推定で可）",
      "- 植物が写っていない場合はplantsを空配列",
    ].join("\n");

    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "この写真に写っているすべての植物の名前を推定してください。",
          },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ];

    let content: string;
    try {
      content = await chatCompletion(aiConfig, messages, {
        temperature: 0.2,
      });
    } catch (error) {
      reportError(error, { scope: "identifyPlantFromImage.ai", provider: aiConfig.provider });
      return {
        success: false,
        code: ActionErrorCode.INTERNAL_SERVER_ERROR,
        message: "AI判定に失敗しました。時間をおいて再度お試しください。",
      };
    }
    const parsed = tryParseJson<IdentifyPlantResponse>(content);

    const rawCandidates: unknown[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.plants)
        ? parsed.plants
        : Array.isArray(parsed?.candidates)
          ? parsed.candidates
          : [];

    // 名前の正規化・重複の除去（先勝ち）・件数の上限・既存の植物との照合は core で行う
    const candidates: PlantIdentificationCandidate[] = await matchIdentifiedPlants(db, {
      candidates: rawCandidates,
    });

    return {
      success: true,
      message:
        candidates.length === 0
          ? "植物を判定できませんでした。植物が写った写真で再度お試しいただくか、検索または手入力してください。"
          : undefined,
      data: { candidates },
    };
  } catch (error) {
    reportError(error, { scope: "identifyPlantFromImage" });
    return {
      success: false,
      code: ActionErrorCode.INTERNAL_SERVER_ERROR,
      message: "AI判定に失敗しました。時間をおいて再度お試しください。",
    };
  }
}

