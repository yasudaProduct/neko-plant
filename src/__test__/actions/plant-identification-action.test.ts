import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identifyPlantFromImage } from "@/actions/plant-identification-action";
import type { Db } from "@/core/db";
import { checkPlantIdentificationLimit } from "@/core/plant-identification/check-plant-identification-limit";
import { matchIdentifiedPlants } from "@/core/plant-identification/match-identified-plants";
import { recordPlantIdentification } from "@/core/plant-identification/record-plant-identification";
import { ErrorCode, fail, ok } from "@/core/result";
import { chatCompletion, getAiProviderConfig, type ChatMessage } from "@/lib/ai-provider";
import { getActor } from "@/lib/core-adapter";
import { getPrisma } from "@/lib/prisma";
import { reportError } from "@/lib/report-error";
import { ActionErrorCode } from "@/types/common";

// 回数の上限・判定の記録・候補の整形と既存の植物との突き合わせは、core のテスト
// （src/__test__/core/plant-identification/）で確かめる。
// ここでは、web に残した処理（ログインの確認、画像の確認、AI の設定と API の呼び出し、応答の JSON の読み取り、
// 環境変数からの上限の決定、エラーの通知）と、core を呼ぶ順番と渡す値を見る
vi.mock("@/lib/prisma", () => ({
  getPrisma: vi.fn(),
}));

// getActor だけを差し替え、core のエラーを ActionResult に変える toActionResult は本物を使う
vi.mock("@/lib/core-adapter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/core-adapter")>()),
  getActor: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/ai-provider", () => ({
  getAiProviderConfig: vi.fn(),
  chatCompletion: vi.fn(),
}));

vi.mock("@/core/plant-identification/check-plant-identification-limit", () => ({
  checkPlantIdentificationLimit: vi.fn(),
}));

vi.mock("@/core/plant-identification/record-plant-identification", () => ({
  recordPlantIdentification: vi.fn(),
}));

vi.mock("@/core/plant-identification/match-identified-plants", () => ({
  matchIdentifiedPlants: vi.fn(),
}));

vi.mock("@/lib/report-error", () => ({
  reportError: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: "auth-1" };

const aiConfig = {
  provider: "gemini" as const,
  apiKey: "test-key",
  model: "gemini-2.5-flash-lite",
  endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
};

const RATE_LIMITED_MESSAGE = "AI判定の利用回数が上限に達しました。時間をおいて再度お試しください。";
const AI_FAILED_MESSAGE = "AI判定に失敗しました。時間をおいて再度お試しください。";

/** arrayBuffer() が動作する File を生成するヘルパー */
function createTestFile(
  name: string,
  type: string,
  bytes: Uint8Array = new Uint8Array([1, 2, 3])
): File {
  const file = new File([bytes], name, { type });
  // Node.js/Vitest 環境で arrayBuffer() が無い場合に補填
  if (typeof file.arrayBuffer !== "function") {
    (file as unknown as Record<string, () => Promise<ArrayBuffer>>).arrayBuffer = () =>
      Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  }
  return file;
}

const png = () => createTestFile("test.png", "image/png");

describe("identifyPlantFromImage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getPrisma).mockReturnValue(db);
    vi.mocked(getActor).mockResolvedValue(actor);
    vi.mocked(checkPlantIdentificationLimit).mockResolvedValue(ok());
    vi.mocked(recordPlantIdentification).mockResolvedValue(ok());
    vi.mocked(matchIdentifiedPlants).mockResolvedValue([]);
    vi.mocked(getAiProviderConfig).mockReturnValue(aiConfig);
    vi.mocked(chatCompletion).mockResolvedValue('{"plants":[]}');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("未ログインなら AUTH_REQUIRED（core も AI も呼ばない）", async () => {
    vi.mocked(getActor).mockResolvedValue(null);

    const result = await identifyPlantFromImage(png());

    expect(result).toEqual({
      success: false,
      code: ActionErrorCode.AUTH_REQUIRED,
      message: "ログインが必要です。",
    });
    expect(checkPlantIdentificationLimit).not.toHaveBeenCalled();
    expect(recordPlantIdentification).not.toHaveBeenCalled();
    expect(chatCompletion).not.toHaveBeenCalled();
  });

  describe("回数の上限", () => {
    it("core で確かめる。上限は既定で1分10回・24時間50回", async () => {
      await identifyPlantFromImage(png());

      expect(checkPlantIdentificationLimit).toHaveBeenCalledWith(db, actor, {
        limits: { perMinute: 10, perDay: 50 },
      });
    });

    it("同名の環境変数で上限を変えられる（E2E で緩めるため）", async () => {
      vi.stubEnv("AI_IDENTIFY_RATE_LIMIT_PER_MINUTE", "1000");
      vi.stubEnv("AI_IDENTIFY_RATE_LIMIT_PER_DAY", "10000");

      await identifyPlantFromImage(png());

      expect(checkPlantIdentificationLimit).toHaveBeenCalledWith(db, actor, {
        limits: { perMinute: 1000, perDay: 10000 },
      });
    });

    it.each([
      ["0", "0"],
      ["小数", "1.5"],
      ["数でない", "abc"],
      ["空", ""],
    ])("環境変数が%sなら既定値を使う", async (_label, value) => {
      vi.stubEnv("AI_IDENTIFY_RATE_LIMIT_PER_MINUTE", value);
      vi.stubEnv("AI_IDENTIFY_RATE_LIMIT_PER_DAY", value);

      await identifyPlantFromImage(png());

      expect(checkPlantIdentificationLimit).toHaveBeenCalledWith(db, actor, {
        limits: { perMinute: 10, perDay: 50 },
      });
    });

    it("上限に達していれば core のエラーをそのまま返し、記録も API の呼び出しもしない", async () => {
      vi.mocked(checkPlantIdentificationLimit).mockResolvedValue(
        fail(ErrorCode.RATE_LIMITED, RATE_LIMITED_MESSAGE),
      );

      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({
        success: false,
        code: ActionErrorCode.RATE_LIMITED,
        message: RATE_LIMITED_MESSAGE,
      });
      expect(recordPlantIdentification).not.toHaveBeenCalled();
      expect(chatCompletion).not.toHaveBeenCalled();
    });

    it("画像より先に上限を確かめる（今と同じ順番）", async () => {
      vi.mocked(checkPlantIdentificationLimit).mockResolvedValue(
        fail(ErrorCode.RATE_LIMITED, RATE_LIMITED_MESSAGE),
      );

      const result = await identifyPlantFromImage(createTestFile("test.gif", "image/gif"));

      expect(result).toMatchObject({ success: false, code: ActionErrorCode.RATE_LIMITED });
    });

    it("public.users の行が無ければ、core の AUTH_REQUIRED を返す", async () => {
      vi.mocked(checkPlantIdentificationLimit).mockResolvedValue(
        fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。"),
      );

      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({
        success: false,
        code: ActionErrorCode.AUTH_REQUIRED,
        message: "ユーザーが見つかりません。",
      });
      expect(chatCompletion).not.toHaveBeenCalled();
    });
  });

  describe("画像の確認（記録しない＝回数に数えない）", () => {
    it.each([
      ["画像が無い", undefined, "画像を選択してください。"],
      ["JPEG・PNG 以外", createTestFile("test.gif", "image/gif"), "サポートされていないファイル形式です（JPEG/PNGのみ）。"],
      [
        "5MB を超える",
        createTestFile("big.png", "image/png", new Uint8Array(5 * 1024 * 1024 + 1)),
        "ファイルサイズは5MB以下にしてください。",
      ],
    ])("%sなら VALIDATION_ERROR", async (_label, image, message) => {
      const result = await identifyPlantFromImage(image as unknown as File);

      expect(result).toEqual({ success: false, code: ActionErrorCode.VALIDATION_ERROR, message });
      expect(recordPlantIdentification).not.toHaveBeenCalled();
      expect(chatCompletion).not.toHaveBeenCalled();
    });
  });

  it("AI が設定されていなければ、候補0件で成功（記録しない）", async () => {
    vi.mocked(getAiProviderConfig).mockReturnValue(null);

    const result = await identifyPlantFromImage(png());

    expect(result).toEqual({
      success: true,
      message: "AI判定が未設定のため、植物名の候補を表示できません。検索または手入力してください。",
      data: { candidates: [] },
    });
    expect(recordPlantIdentification).not.toHaveBeenCalled();
    expect(matchIdentifiedPlants).not.toHaveBeenCalled();
  });

  describe("判定の記録", () => {
    it("AI の API を呼ぶ直前に記録する", async () => {
      await identifyPlantFromImage(png());

      expect(recordPlantIdentification).toHaveBeenCalledWith(db, actor);
      const recordedAt = vi.mocked(recordPlantIdentification).mock.invocationCallOrder[0];
      const calledAt = vi.mocked(chatCompletion).mock.invocationCallOrder[0];
      expect(recordedAt).toBeLessThan(calledAt);
    });

    it("記録できなければ core のエラーを返し、API を呼ばない", async () => {
      vi.mocked(recordPlantIdentification).mockResolvedValue(
        fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。"),
      );

      const result = await identifyPlantFromImage(png());

      expect(result).toMatchObject({ success: false, code: ActionErrorCode.AUTH_REQUIRED });
      expect(chatCompletion).not.toHaveBeenCalled();
    });
  });

  it("画像を data URL にして AI に渡す", async () => {
    await identifyPlantFromImage(png());

    expect(chatCompletion).toHaveBeenCalledWith(aiConfig, expect.any(Array), { temperature: 0.2 });
    const messages = vi.mocked(chatCompletion).mock.calls[0][1] as ChatMessage[];
    expect(messages[0].role).toBe("system");
    expect(messages[1].content).toContainEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,AQID" },
    });
  });

  describe("AI の応答の読み取り", () => {
    it.each([
      ["plants キー（今の形式）", '{"plants":[{"name":"パキラ","confidence":0.9}]}', [{ name: "パキラ", confidence: 0.9 }]],
      ["candidates キー（前の形式）", '{"candidates":[{"name":"パキラ"}]}', [{ name: "パキラ" }]],
      ["裸の配列", '[{"name":"パキラ"}]', [{ name: "パキラ" }]],
      ["前後に説明文が付いた JSON", 'はい。{"plants":[{"name":"パキラ"}]} 以上です。', [{ name: "パキラ" }]],
      ["JSON でない", "写真に植物が見つかりませんでした", []],
      ["plants が配列でない", '{"plants":"パキラ"}', []],
      ["null", "null", []],
    ])("%s: 取り出した候補をそのまま core に渡す", async (_label, content, candidates) => {
      vi.mocked(chatCompletion).mockResolvedValue(content);

      await identifyPlantFromImage(png());

      expect(matchIdentifiedPlants).toHaveBeenCalledWith(db, { candidates });
    });

    it("core が整えた候補を返す", async () => {
      const candidates = [
        { name: "パキラ", confidence: 0.9, matchedPlant: { id: 10, name: "パキラ" } },
        { name: "テスト新規植物", confidence: 0.5, matchedPlant: undefined },
      ];
      vi.mocked(matchIdentifiedPlants).mockResolvedValue(candidates);

      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({ success: true, message: undefined, data: { candidates } });
    });

    it("候補が0件なら、案内のメッセージを付けて成功", async () => {
      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({
        success: true,
        message: "植物を判定できませんでした。植物が写った写真で再度お試しいただくか、検索または手入力してください。",
        data: { candidates: [] },
      });
    });
  });

  describe("失敗", () => {
    it("AI の API が失敗したら INTERNAL_SERVER_ERROR を返し、通知する（記録は済んでいる）", async () => {
      const error = new Error("AI API request failed [gemini]: 500");
      vi.mocked(chatCompletion).mockRejectedValue(error);

      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({
        success: false,
        code: ActionErrorCode.INTERNAL_SERVER_ERROR,
        message: AI_FAILED_MESSAGE,
      });
      expect(reportError).toHaveBeenCalledWith(error, {
        scope: "identifyPlantFromImage.ai",
        provider: "gemini",
      });
      expect(recordPlantIdentification).toHaveBeenCalled();
      expect(matchIdentifiedPlants).not.toHaveBeenCalled();
    });

    it("既にある植物との突き合わせ（DB）が失敗したら INTERNAL_SERVER_ERROR を返し、通知する", async () => {
      const error = new Error("db down");
      vi.mocked(matchIdentifiedPlants).mockRejectedValue(error);

      const result = await identifyPlantFromImage(png());

      expect(result).toEqual({
        success: false,
        code: ActionErrorCode.INTERNAL_SERVER_ERROR,
        message: AI_FAILED_MESSAGE,
      });
      expect(reportError).toHaveBeenCalledWith(error, { scope: "identifyPlantFromImage" });
    });
  });
});
