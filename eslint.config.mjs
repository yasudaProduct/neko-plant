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
]);
