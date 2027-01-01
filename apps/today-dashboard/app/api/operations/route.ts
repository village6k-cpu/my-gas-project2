import { NextRequest, NextResponse } from "next/server";
import { isAuthedRequest } from "@/lib/server/authCache";
import { getVillageGasInternalKey } from "@/lib/server/gasInternalKey.mjs";

// 운영판 API — GAS action=operations 프록시 (로그인 게이트).
const GAS_URL =
  process.env.GAS_API_URL ??
  "https://script.google.com/macros/s/AKfycbyRff4-lLXmne-iPIEf87x4-CH_5wb-Uv5dCGymELLrpiKluhg2gDdLdVP4Y0MmxnnT/exec";

// 현장 원장 전체를 읽는 첫 요청만 40초 이상 걸릴 수 있다. 동일 인스턴스에서는 조회를 공유한다.
export const preferredRegion = "icn1";
export const maxDuration = 90;
const TTL = 60_000;
const cache = new Map<string, { at: number; body: string }>();
const pending = new Map<string, Promise<string>>();

async function readOperations(date: string | undefined, nocache: boolean) {
  const response = await fetch(GAS_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: getVillageGasInternalKey(), action: "operations", date, nocache }),
    cache: "no-store",
    signal: AbortSignal.timeout(75_000),
  });
  if (!response.ok) throw new Error("현장 조회 실패");
  const body = await response.text();
  const data = JSON.parse(body);
  if (data?.success !== true || !data.summary) throw new Error("현장 집계 미확인");
  return body;
}

export async function GET(req: NextRequest) {
  if (!(await isAuthedRequest(req))) return NextResponse.json({ error: "인증 필요" }, { status: 401 });
  const qs = req.nextUrl.searchParams;
  const date = qs.get("date") || undefined;
  const nocache = ["1", "true"].includes(qs.get("nocache") || "");
  const key = date ?? new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const job = key + (nocache ? ":refresh" : "");
  try {
    const now = Date.now();
    for (const [day, entry] of cache) if (now - entry.at >= TTL) cache.delete(day);
    const hit = nocache ? undefined : cache.get(key);
    let body = hit?.body;
    if (!body) {
      let task = pending.get(job);
      if (!task) {
        task = readOperations(date, nocache)
          .then((value) => {
            cache.set(key, { at: Date.now(), body: value });
            return value;
          })
          .finally(() => pending.delete(job));
        pending.set(job, task);
      }
      body = await task;
    }
    return new NextResponse(body, {
      headers: {
        "content-type": "application/json",
        "x-cache": hit ? "HIT" : "MISS",
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "예약·재고를 불러오지 못했습니다." }, { status: 502 });
  }
}
