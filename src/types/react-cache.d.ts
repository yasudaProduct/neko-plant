// React の cache（1回の表示の中で、同じ引数の呼び出しの結果を使い回す）の型。
// 入っている React は 18.3.1 で、その型には cache が無い。App Router のページは Next.js に入っている React 19 で動くので、
// 実行するときには cache がある。テスト（Vitest）は React 18 で動き cache が無いので、使うのはページのファイルだけにする。
// React 19 に上げたら、このファイルは消す（doc/02-development/coding-guidelines.md#ページでのデータの読み取り）
import "react";

declare module "react" {
    export function cache<T extends (...args: never[]) => unknown>(fn: T): T;
}
