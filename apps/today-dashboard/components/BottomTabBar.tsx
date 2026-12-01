"use client";

import { NAV_ITEMS, type NavKey } from "@/components/navConfig";

const MOBILE_ITEMS = NAV_ITEMS.filter((item) => !item.desktopOnly);
export function BottomTabBar({ view, onNav }: { view: NavKey; onNav: (k: NavKey) => void }) {
  return (
    <nav aria-label="모바일 메뉴" className="safe-bottom fixed bottom-0 left-0 right-0 z-40 border-t border-line/60 bg-paper/95 backdrop-blur lg:hidden">
      <div className="mx-auto flex max-w-md items-stretch">
        {MOBILE_ITEMS.map((n) => {
          const active = view === n.key;
          return (
            <button
              key={n.key}
              onClick={() => onNav(n.key)}
              className={`tap flex flex-1 flex-col items-center gap-0.5 py-2 ${active ? "text-accent-700" : "text-ink-faint"}`}
            >
              <n.Icon className="h-[21px] w-[21px]" />
              <span className="text-[10.5px] font-bold">{n.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
