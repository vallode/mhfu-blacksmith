"use client";

import { GearAvailability } from "@/components/AvailableFrom";
import { useState } from "react";
import Icon from "@/components/Icon";
import {
  DetailBody,
  DetailCard,
  DetailActions,
  DetailHeader,
  DetailName,
  DetailRule,
  MaterialList,
  RequirementsPage,
  RequirementTabs,
  Requirements,
  SkillPoints,
  Slots,
  Stat,
  StatList,
  StatExtra,
  StatValue,
} from "@/components/DetailPanel";
import type { ArmorSlot, ArmorRank } from "@/lib/constants";
import { useArmorPiece } from "@/lib/client-data";
import ArmorModelViewer from "@/components/ArmorModelViewer";
import ModelPopover, { ModelButton } from "@/components/ModelPopover";
import { useArmorModel, useArmorSetModels } from "@/lib/models";
import { useArmorSet } from "@/lib/armor-set-data";
import Loading from "@/components/Loading";
import WishlistButton from "@/components/WishlistButton";
import { useGameText, useT } from "@/context/LanguageContext";

interface Props {
  slot: ArmorSlot;
  rank: ArmorRank;
  slug: string;
}

export default function ArmorDetailClient({ slot, rank, slug }: Props) {
  const { item: piece, loading } = useArmorPiece(slot, rank, slug);
  const models = useArmorModel(slot, piece?.name, piece?.sex);
  // Open state is tied to the piece, so navigating to another piece closes it.
  const [openModel, setOpenModel] = useState<string | null>(null);
  const modelKey = models ? `${slot}/${piece?.name}` : null;
  const modelOpen = modelKey !== null && openModel === modelKey;
  // The piece's set, worked out once the model opens (it reads every slot's bundle).
  const setModels = useArmorSetModels(useArmorSet(slot, rank, slug, modelOpen));
  const t = useT();
  const game = useGameText();
  const ta = t.equipment.armor;
  const td = t.equipment.detail;

  // The nav and the tree on the left come from the armorsmith layout
  // (ArmorShell), which stays mounted; this is only the detail panel.
  if (loading || !piece) {
    return (
      <DetailCard>
        {loading ? <Loading>{t.common.loading}</Loading> : <p>{td.notFound}</p>}
      </DetailCard>
    );
  }

  const name = game.name("armor", piece.name);

  return (
    <>
      <DetailCard>
        {/* Wider screens: one row that wraps (the first row is contents).
            Phones: the icon, name and buttons on one row, the name wrapping
            beside the buttons, then the sex and hunter type. */}
        <DetailHeader>
          <div className="contents mobile:flex mobile:w-full mobile:items-center">
            <Icon type={slot} size="large" alt={name} />
            <DetailName className="mobile:flex-1">{name}</DetailName>
            <DetailActions>
              {modelKey && (
                <ModelButton
                  open={modelOpen}
                  onClick={() => setOpenModel(modelOpen ? null : modelKey)}
                />
              )}
              <WishlistButton gear={{ kind: "armor", slot, rank, slug }} name={name} />
            </DetailActions>
          </div>
          {(piece.sex || piece.hunter_type) && (
            <div className="ml-[1.6rem] flex flex-wrap gap-x-[1.6rem] mobile:ml-0">
              {piece.sex && <span>{ta.sex[piece.sex] ?? piece.sex}</span>}
              {piece.hunter_type && (
                <span>{ta.hunterType[piece.hunter_type] ?? piece.hunter_type}</span>
              )}
            </div>
          )}
        </DetailHeader>

        <DetailBody>
          <StatList armor>
            <Stat armor label={ta.defence}>
              <StatValue>{piece.defence}</StatValue>
            </Stat>
            {piece.max_defence !== undefined && (
              <Stat armor label={ta.maxDefence}>
                {piece.max_defence_pre_ukanlos !== undefined &&
                piece.max_defence_pre_ukanlos !== piece.max_defence ? (
                  <>
                    <StatValue>{piece.max_defence_pre_ukanlos}</StatValue>
                    <StatExtra>[{piece.max_defence}]</StatExtra>
                  </>
                ) : (
                  <StatValue>{piece.max_defence}</StatValue>
                )}
              </Stat>
            )}
            <Stat armor label={td.slots}>
              <Slots count={piece.slots} />
            </Stat>
            {piece.fire_res !== undefined && (
              <Stat armor label={ta.fireRes}>
                <StatValue>{piece.fire_res}</StatValue>
              </Stat>
            )}
            {piece.water_res !== undefined && (
              <Stat armor label={ta.waterRes}>
                <StatValue>{piece.water_res}</StatValue>
              </Stat>
            )}
            {piece.thunder_res !== undefined && (
              <Stat armor label={ta.thunderRes}>
                <StatValue>{piece.thunder_res}</StatValue>
              </Stat>
            )}
            {piece.ice_res !== undefined && (
              <Stat armor label={ta.iceRes}>
                <StatValue>{piece.ice_res}</StatValue>
              </Stat>
            )}
            {piece.dragon_res !== undefined && (
              <Stat armor label={ta.dragonRes}>
                <StatValue>{piece.dragon_res}</StatValue>
              </Stat>
            )}
          </StatList>

          <DetailRule />

          {/* One tab per page: skills, create cost, alternative recipe */}
          <Requirements>
            <RequirementTabs
              key={slug}
              label={ta.detailsLabel(name)}
              tabs={[
                piece.skills &&
                  piece.skills.length > 0 && {
                    id: "skills",
                    label: ta.tabs.skills,
                    content: (
                      <RequirementsPage>
                        <SkillPoints skills={piece.skills} />
                      </RequirementsPage>
                    ),
                  },
                piece.create_mats &&
                  piece.create_mats.length > 0 && {
                    id: "create",
                    label: ta.tabs.create,
                    content: (
                      <RequirementsPage>
                        <MaterialList
                          label={td.createCost}
                          cost={piece.create_cost}
                          materials={piece.create_mats}
                        />
                      </RequirementsPage>
                    ),
                  },
                piece.availability && {
                  id: "unlock",
                  label: t.equipment.availability.tab,
                  content: (
                    <GearAvailability
                      availability={piece.availability}
                      name={name}
                      keys={piece.smithy_keys}
                    />
                  ),
                },
                piece.alternative_create_mats &&
                  piece.alternative_create_mats.length > 0 && {
                    id: "alt-recipe",
                    label: td.altRecipe,
                    content: (
                      <RequirementsPage>
                        <MaterialList
                          label={td.createCost}
                          cost={piece.create_cost}
                          materials={piece.alternative_create_mats}
                        />
                      </RequirementsPage>
                    ),
                  },
              ]}
            />
          </Requirements>
        </DetailBody>
      </DetailCard>
      {modelOpen && models && (
        <ModelPopover title={name} onClose={() => setOpenModel(null)}>
          <ArmorModelViewer models={models} setModels={setModels} slot={slot} label={name} />
        </ModelPopover>
      )}
    </>
  );
}
