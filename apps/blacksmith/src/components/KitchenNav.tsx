"use client";

import { useT } from "@/context/LanguageContext";
import PageBar, { PageTab, PageTabs } from "./PageBar";

/** The Felyne Kitchen's PageBar: its meals and its kitchen skills. */
export default function KitchenNav({ active }: { active: "meals" | "skills" }) {
  const t = useT();
  const tk = t.kitchen;
  return (
    <PageBar
      title={active === "meals" ? tk.meals : tk.skills}
      tabs={
        <PageTabs label={tk.pages}>
          <PageTab href="/kitchen/" label={tk.meals} icon="meat" active={active === "meals"} />
          <PageTab
            href="/kitchen/skills/"
            label={tk.skills}
            icon="note"
            active={active === "skills"}
          />
        </PageTabs>
      }
    />
  );
}
