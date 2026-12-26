import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { useKept } from "../../components/kept";
import { ErrorMessage, Loading } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
import { BarPick, InSubBar, SubBar } from "../../layout/SubBar";
import { useFirstTab } from "../../layout/tabOrder";
import { SectionSearch } from "../search/SearchPage";
import { useLocations } from "../settings/LocationsPage";
import { tyreLocations, zoneOf } from "./hooks";
import { Prices } from "./Prices";
import { Today } from "./Today";
import { TyreSettings } from "./TyreSettings";
import { VisitIntake } from "./VisitIntake";
import { VisitList } from "./VisitList";

type TyreTab = "today" | "visits" | "prices" | "settings";

/** «Tyre fitting» (customer's decision of 26.12.2026): an application of its own, switched on in
 * each location. The posts with the queue; the journal; the prices; the settings. */
export function TyresPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const locations = useLocations();
  const places = tyreLocations(locations.data?.locations);
  const mayView = can("tyres.view");
  const tabs: TyreTab[] = [
    ...(mayView ? (["today", "visits"] as TyreTab[]) : []),
    ...(can("tyres.catalog") || can("tyres.price.view") || can("tyres.price") ? (["prices"] as TyreTab[]) : []),
    ...(can("tyres.catalog") || can("tyres.policy.manage") ? (["settings"] as TyreTab[]) : []),
  ];
  const firstTab = useFirstTab("tyres");
  const tab = tabs.find((key) => key === params.get("tab")) ?? firstTab(tabs);
  const [q, setQ] = useState("");
  // Whoever works in one location of several finds it open the next time too.
  const [kept, keep] = useKept<{ location: string }>(`tyres:${company.public_id}`, { location: "" });
  const place = places.find((l) => l.id === kept.location) ?? places[0];
  const byPlace = tab === "today" || tab === "visits";
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.tyres")}</h1>
      {tabs.length ? (
        <SectionTabs
          section="tyres"
          current={tab ?? "today"}
          tabs={tabs.map((key) => ({ key, text: t(`tyres.tab_${key}`) }))}
          onSelect={(key) => setParams({ tab: key })}
          end={
            <div className="section-end">
              <SectionSearch compact value={q} onSearch={setQ} />
            </div>
          }
        />
      ) : null}
      <SubBar>
        {byPlace && places.length > 1 && place ? (
          <InSubBar>
            <div className="list-bar">
              <BarPick label={t("tyres.location")} value={place.id} onChange={(id) => keep({ location: id })}>
                {places.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </BarPick>
            </div>
          </InSubBar>
        ) : null}
        {byPlace && place ? <Begin locationId={place.id} /> : null}
        {locations.isLoading ? <Loading /> : null}
        <ErrorMessage error={locations.error as never} />
        {locations.data && places.length === 0 ? <p className="muted">{t("tyres.no_locations")}</p> : null}
        {tab === "today" && place ? <Today locationId={place.id} zone={zoneOf(place, company)} q={q} /> : null}
        {tab === "visits" && place ? <VisitList locationId={place.id} zone={zoneOf(place, company)} q={q} /> : null}
        {tab === "prices" ? <Prices places={places} q={q} /> : null}
        {tab === "settings" ? <TyreSettings places={places} q={q} /> : null}
      </SubBar>
    </div>
  );
}

/** The buttons that begin a visit: the vehicle is here, or it is to come at a time. */
function Begin({ locationId }: { locationId: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const [taking, setTaking] = useState<"now" | "timed" | null>(null);
  if (!can("tyres.create")) return null;
  return (
    <>
      <InSubBar end>
        <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
          <button type="button" className="secondary" onClick={() => setTaking("now")}>
            {t("tyres.accept")}
          </button>
          <button type="button" className="secondary" onClick={() => setTaking("timed")}>
            {t("tyres.book")}
          </button>
        </div>
      </InSubBar>
      {taking ? <VisitIntake timed={taking === "timed"} locationId={locationId} onClose={() => setTaking(null)} /> : null}
    </>
  );
}
