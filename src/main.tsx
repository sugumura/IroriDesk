import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyInitialTheme } from "./lib/appearance";

// 設定の読み込みまでは OS のテーマに合わせる（shadcn/ui は .dark クラスで切り替える）
applyInitialTheme();

async function start() {
  // `pnpm dev:mock` で起動したときだけ、Tauri の呼び出しを偽物のバックエンドに差し替える（ブラウザでの画面のテスト用）。
  // 本体のビルドでは MODE が "production" なので、この分岐ごと消える
  if (import.meta.env.MODE === "mock") {
    const { installFakeBackend } = await import("./test/fakeBackend");
    installFakeBackend();
  }
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
