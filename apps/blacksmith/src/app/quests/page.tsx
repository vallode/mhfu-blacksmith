import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { QuestBoardsShell } from "./[hub]/QuestHubShell";
import QuestListClient from "./[hub]/QuestListClient";

export const metadata: Metadata = pageMetadata({
  title: "Quests",
  description:
    "Every Monster Hunter Freedom Unite quest on the Village and Guild boards, Training School, Treasure Hunting and the downloadable Event and Challenge Quests.",
  path: "/quests/",
});

export default function QuestsPage() {
  return (
    <QuestBoardsShell>
      <QuestListClient boards />
    </QuestBoardsShell>
  );
}
