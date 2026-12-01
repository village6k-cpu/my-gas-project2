import type { ComponentType } from "react";
import { Today, Timeline, Chat, Chart, Archive, Doc } from "@/components/icons";

// 메인 업무 메뉴. 운영판은 데스크톱에서 열고, 사건·주의는 후속조치에 포함한다.
export type NavKey = "today" | "schedule" | "follow" | "operations" | "confirm" | "inventory" | "dojang" | "payments";

export const NAV_ITEMS: { key: NavKey; label: string; href: string; Icon: ComponentType<{ className?: string }>; desktopOnly?: boolean }[] = [
  { key: "today", label: "오늘 일정", href: "/", Icon: Today },
  { key: "schedule", label: "스케줄", href: "/schedule", Icon: Timeline },
  { key: "follow", label: "후속조치", href: "/follow-ups", Icon: Chat },
  { key: "operations", label: "운영판", href: "/operations", Icon: Chart, desktopOnly: true },
  { key: "payments", label: "수납", href: "/payments", Icon: Doc },
  { key: "inventory", label: "재고", href: "/inventory", Icon: Archive },
];
