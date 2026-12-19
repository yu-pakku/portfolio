import type { Metadata, Viewport } from "next";
import { Room } from "@/components/room/room";

export const metadata: Metadata = {
  title: "雨の部屋",
  // 試作中の新コンセプト。検索エンジンには載せない
  robots: { index: false, follow: false },
};

// 画面の端（ノッチ・ホームバーの下）まで部屋を描く。端の余白は safe-area で取る。
// /room だけの設定で、ほかのページの viewport は変えない
export const viewport: Viewport = { viewportFit: "cover" };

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
