import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import KitchenSkillsClient from "./KitchenSkillsClient";

export const metadata: Metadata = pageMetadata({
  title: "Kitchen Skills",
  description:
    "The Monster Hunter Freedom Unite Felyne Kitchen's skills, and the chance a chef triggers one by level and meal.",
  path: "/kitchen/skills/",
});

export default function KitchenSkillsPage() {
  return <KitchenSkillsClient />;
}
