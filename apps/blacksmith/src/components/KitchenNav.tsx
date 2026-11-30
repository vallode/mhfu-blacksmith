"use client";

import { useT } from "@/context/LanguageContext";
import PageBar, { PageTab, PageTabs } from "./PageBar";

/** The Felyne pages' PageBar: the Kitchen's meals and skills, and the Comrades. */
export default function KitchenNav({ active }: { active: "meals" | "skills" | "comrades" }) {
  const t = useT();
  const tk = t.kitchen;
  const title = { meals: tk.meals, skills: tk.skills, comrades: t.comrades.pages.overview }[active];
  return (
    <PageBar
      title={title}
      tabs={
        <PageTabs label={tk.pages}>
          <PageTab href="/kitchen/" label={tk.meals} icon="meat" active={active === "meals"} />
          <PageTab
            href="/kitchen/skills/"
            label={tk.skills}
            icon="note"
            active={active === "skills"}
          />
          <PageTab
            href="/kitchen/comrades/"
            label={t.comrades.tab}
            icon="felyne"
            monster
            active={active === "comrades"}
          />
        </PageTabs>
      }
    />
  );
}
