import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { QUEST_HUB_SLUGS, type QuestHubSlug } from "@/lib/quests";
import { getQuestSummaries, getQuestSummary } from "@/lib/quests-data";
import { pageMetadata, questDescription } from "@/lib/seo";
import QuestDetailClient from "./QuestDetailClient";

interface Props {
  params: Promise<{ hub: string; id: string }>;
}

export function generateStaticParams() {
  return getQuestSummaries().map((q) => ({ hub: q.hub, id: String(q.id) }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { hub, id } = await params;
  const quest = getQuestSummary(hub, Number(id));
  if (!quest) return {};
  return pageMetadata({
    title: quest.title,
    description: questDescription(quest),
    path: `/quests/${hub}/${id}/`,
  });
}

export default async function QuestDetailPage({ params }: Props) {
  const { hub, id } = await params;
  if (!QUEST_HUB_SLUGS.includes(hub as QuestHubSlug)) notFound();
  return <QuestDetailClient hub={hub as QuestHubSlug} id={Number(id)} />;
}
