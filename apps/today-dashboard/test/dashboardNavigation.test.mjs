import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import React from "react";
import jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function loadTsx(path, modules) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(id) {
      if (id === "react/jsx-runtime") return jsxRuntime;
      assert.ok(Object.hasOwn(modules, id), "Unexpected import " + id);
      return modules[id];
    },
  });
  return exports;
}

const icon = () => null;
const config = loadTsx("../components/navConfig.tsx", {
  "@/components/icons": { Today: icon, Timeline: icon, Chat: icon, Chart: icon, Archive: icon, Doc: icon },
});
const { BottomTabBar } = loadTsx("../components/BottomTabBar.tsx", { "@/components/navConfig": config });
const { SideRail } = loadTsx("../components/SideRail.tsx", {
  "@/components/navConfig": config,
  "@/lib/supabase/client": { isSupabase: false },
  "@/components/AuthGate": { signOut() {} },
  "@/components/VillageLogo": { VillageLogo: icon },
});
const props = { view: "follow", onNav() {} };

test("mobile tabs keep daily work and leave Operations off the bar", () => {
  const html = renderToStaticMarkup(React.createElement(BottomTabBar, props));
  for (const button of ["오늘 일정", "스케줄", "후속조치", "수납", "재고"]) assert.match(html, new RegExp(button));
  assert.doesNotMatch(html, /운영판|사건·주의/);
});

test("desktop keeps Operations and opens incidents through Follow-up", () => {
  const html = renderToStaticMarkup(React.createElement(SideRail, props));
  assert.match(html, /운영판/);
  assert.match(html, /후속조치/);
  assert.doesNotMatch(html, /사건·주의/);
});

test("the former Incidents URL still opens the matching Follow-up section", () => {
  const { default: page } = loadTsx("../app/incidents/page.tsx", {
    "next/navigation": { redirect(path) { throw new Error(path); } },
  });
  assert.throws(page, { message: "/follow-ups?section=incidents" });
});
