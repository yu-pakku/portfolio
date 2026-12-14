import type { Metadata } from "next";
import { Room } from "@/components/room/room";

export const metadata: Metadata = {
  title: "雨の部屋",
  // 試作中の新コンセプト。検索エンジンには載せない
  robots: { index: false, follow: false },
};

/**
 * 雨の部屋（新コンセプト）。画面全体が部屋で、テレビの中でゲームを遊ぶ。
 * 共通ヘッダーは出さない（SiteHeader の中で /room を除いている）。
 */
export default function RoomPage() {
  return (
    <main>
      <h1 className="sr-only">雨の部屋</h1>
      <Room />
    </main>
  );
}
