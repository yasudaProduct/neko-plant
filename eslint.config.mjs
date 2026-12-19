import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextCoreWebVitals,
  ...nextTypescript,
  globalIgnores(["src/generated/**"]),
  {
    rules: {
      // Next.js 16 の eslint-config-next（eslint-plugin-react-hooks 7）で増えたルール。
      // 既存の3か所（posts/new の PhotoPlantSection・PostFlow、components/ui/carousel）がエラーになる。
      // Next.js の更新で動きを変えないよう警告にとどめ、直すのは別の PR で行う。
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  {
    // core（業務ロジック）の境界。web の Server Actions と、後で作る API の Worker の両方から使うので、
    // Next.js・React・Supabase のクライアント・環境変数に依存させない（doc/03-architecture/core.md）
    files: ["src/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "next", message: "core から Next.js は使えません。Next.js に依存する処理は呼び出し側（Server Actions）に置きます。" },
            { name: "react", message: "core から React は使えません。" },
            { name: "react-dom", message: "core から React は使えません。" },
          ],
          patterns: [
            { group: ["next/*"], message: "core から Next.js は使えません。Next.js に依存する処理は呼び出し側（Server Actions）に置きます。" },
            { group: ["react/*", "react-dom/*"], message: "core から React は使えません。" },
            { group: ["@supabase/*"], message: "core から Supabase のクライアントは使えません。ログインの確認は呼び出し側で行い、Actor を受け取ります。" },
            { group: ["@/*"], message: "core の中は相対パスで import します。@/ は web の別名で、モノレポにしたあとは使えません。" },
          ],
        },
      ],
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "./src/core",
              from: "./src",
              except: ["./core", "./generated"],
              message: "core から src のほかの場所（lib・types・actions など）は import できません。必要なものは core に移します。",
            },
          ],
        },
      ],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "core で環境変数は読みません。設定値は呼び出し側から引数で受け取ります。" },
      ],
    },
  },
]);
